# Authentication Flow Documentation

## Cross-Domain Authentication Strategy

### Deployment Context
The AgencyOS platform uses separate Vercel project domains for different applications:
- `https://trifusiondynamicsauth.vercel.app` - Auth Gateway
- `https://trifusiondynamicsadmin.vercel.app` - Admin Dashboard
- `https://trifusiondynamicsclient.vercel.app` - Client Portal (future)
- `https://trifusiondynamicsweb.vercel.app` - Public Website (future)

Since these are separate `.vercel.app` domains (not subdomains of a shared custom domain), httpOnly cookies cannot be shared between them. We use an **Exchange Code Pattern** for secure cross-domain authentication.

### Exchange Code Flow

#### 1. User Login
```
User → Auth Gateway (trifusiondynamicsauth.vercel.app)
      ↓
      POST /auth/login
      ↓
      Returns: accessToken, user, refreshToken
```

#### 2. Exchange Code Generation
```
Auth Gateway → Backend (Render)
            ↓
            POST /auth/generate-exchange-code
            ↓
            Returns: { code, redirectUrl }
```

The backend:
- Generates a short-lived (60 second) JWT exchange code
- Stores it in Redis with key `exchange_code:{code}` containing `{ userId, organizationId }`
- Returns the code and redirect URL

#### 3. Cross-Domain Redirect
```
Auth Gateway → Redirect to destination
            ↓
            https://trifusiondynamicsadmin.vercel.app/auth/callback?code={exchangeCode}
```

#### 4. Code Exchange
```
Destination App → Backend (Render)
                ↓
                POST /auth/exchange
                ↓
                Body: { code }
```

The backend:
- Validates the code exists in Redis and hasn't been used
- Deletes the code (single-use)
- Issues real access token + refresh token
- Returns tokens and user data

#### 5. Session Establishment
```
Destination App → Stores tokens
                ↓
                - accessToken in sessionStorage
                - refreshToken as httpOnly cookie (host-only)
                ↓
                Redirects to dashboard
```

### Security Benefits

1. **No Sensitive Data in URLs**: The exchange code is a short-lived, single-use token, not the actual access/refresh tokens
2. **60-Second Expiry**: Even if intercepted, the code becomes useless quickly
3. **Single-Use**: Code is deleted immediately after use
4. **Redis Storage**: Prevents replay attacks and allows revocation
5. **Host-Only Cookies**: Each app manages its own session independently

### Cookie Configuration

For production with separate `.vercel.app` domains:
- **No explicit Domain attribute** (host-only cookies)
- **Secure**: true (HTTPS only)
- **SameSite**: lax
- **HttpOnly**: true for refresh tokens

### Future Custom Domain Support

If custom subdomains are later configured (e.g., `admin.trifusiondynamics.com`, `auth.trifusiondynamics.com`):
1. Set `COOKIE_DOMAIN=.trifusiondynamics.com`
2. Remove exchange-code pattern
3. Use shared httpOnly cookies across subdomains
4. Simpler flow with direct redirects

### Environment Variables

Required for each frontend app:
```bash
NEXT_PUBLIC_API_URL=https://your-backend.onrender.com/api
NEXT_PUBLIC_AUTH_GATEWAY_URL=https://trifusiondynamicsauth.vercel.app
NEXT_PUBLIC_ADMIN_DASHBOARD_URL=https://trifusiondynamicsadmin.vercel.app
NEXT_PUBLIC_CLIENT_PORTAL_URL=https://trifusiondynamicsclient.vercel.app
```

Required for backend:
```bash
CORS_ALLOWED_ORIGINS=https://trifusiondynamicsauth.vercel.app,https://trifusiondynamicsadmin.vercel.app,https://trifusiondynamicsclient.vercel.app
COOKIE_DOMAIN=  # Empty for host-only cookies
REDIS_URL=your-redis-connection-string
```

### Implementation Files

**Backend:**
- `services/auth/src/modules/auth/auth.service.ts` - `generateExchangeCode()`, `exchangeCode()`
- `services/auth/src/modules/auth/auth.controller.ts` - `/auth/generate-exchange-code`, `/auth/exchange`
- `services/auth/src/modules/auth/dto/exchange-code.dto.ts` - DTOs

**Frontend:**
- `apps/auth-gateway/components/LoginForm.tsx` - Modified to use exchange code
- `apps/admin-dashboard/app/auth/callback/page.tsx` - Exchange code handler
- `apps/client-portal/app/auth/callback/page.tsx` - (future)

### Testing Locally

To test cross-domain behavior locally:
1. Run auth-gateway on port 3003
2. Run admin-dashboard on port 3001
3. Set environment variables to use localhost URLs
4. Test login flow - should redirect with exchange code
5. Verify code exchange works and session is established

### Error Handling

Common error scenarios:
1. **Code expired**: Show "Login link expired, please try again"
2. **Code already used**: Show "Session already used, please login again"
3. **Invalid code**: Show "Invalid authentication, please login again"
4. **Backend unavailable**: Fallback to traditional redirect (if implemented)

### Migration Notes

- Legacy cookie-based flow still works for same-domain deployments
- Exchange code pattern only activates when cross-domain redirect is needed
- No breaking changes to existing auth endpoints
- Gradual migration path available

## Clerk Migration (in progress)

Clerk is being introduced as the primary auth provider alongside the legacy
NestJS JWT flow (flagged cutover — both are accepted during transition).

### Clerk application

- Clerk app: `app_3OGl1TZeJ9GTmcf5xX0nPfBi4en` ("Trifusion Dynamics"), linked in
  both `apps/admin-dashboard` and `apps/agency-web` via `@clerk/nextjs`.
- Organizations enabled (development instance). Custom org roles created:
  `org:super_admin`, `org:sales_agent`, `org:support_agent`, `org:hr_agent`,
  `org:agent`, `org:employee`, `org:client` (plus default `org:admin`/`org:member`).

### Token resolution (backend)

`services/auth/src/common/auth/auth-token.service.ts` resolves inbound tokens:

- **Clerk session tokens** (issuer contains `clerk`) are verified with
  `@clerk/backend` `verifyToken` + `CLERK_SECRET_KEY`. `sub` is the Clerk user
  id; it is mapped to `auth.User.clerkUserId`, and a canonical `JwtPayload`
  (DB user id as `sub`, DB roles/permissions) is rebuilt — downstream guards
  are unchanged.
- **Legacy JWTs** verify with `JWT_ACCESS_SECRET` + Redis blocklist as before.

`JwtAuthGuard`, `UserThrottlerGuard`, and `TicketEventsGateway` all accept both
token types. `AuthTokenService` is `@Optional()` in guards so unit tests that
instantiate them without DI keep working (legacy path only).

### Schema

- `auth.User.clerkUserId String? @unique`
- `auth.Organization.clerkOrgId String? @unique`
- Migrations: `20270101000000_add_clerk_user_id`, `20270101000001_add_clerk_org_id`

### Frontend (admin-dashboard)

- `proxy.ts` = `clerkMiddleware` + role routing. Clerk sessions route by
  `orgRole` claim; requests without a Clerk session fall back to the legacy
  `access_token` cookie logic.
- `/login` redirects to `/sign-in` (Clerk `<SignIn>`); legacy form preserved at
  `/login-legacy`.
- `ClerkAuthBridge` (mounted in `Providers`) registers `getToken()` into
  `auth-store` and loads the DB profile via `GET /auth/me` on sign-in.
- `apiClient` attaches fresh Clerk session tokens; on 401 it retries once with
  a new token instead of the legacy `/auth/refresh` flow.
- WebSocket auth (`useWebSocket`, `lib/websocket.ts`) sends a Clerk token when
  present.

### Data migration

`packages/database/migrate-to-clerk.ts` (run with `--apply`):

- Creates Clerk Organizations from `auth.Organization` (stores `clerkOrgId`).
- Creates Clerk users from `auth.User` (`external_id` = user id, no password —
  users set one via "Forgot password"), stores `clerkUserId`.
- Creates org memberships with the mapped Clerk org role.

Requires `DATABASE_URL`/`DIRECT_URL` + `CLERK_SECRET_KEY`.

### Clerk webhook (user provisioning)

`POST /api/webhooks/clerk` (`ClerkWebhookController`) verifies deliveries via
`verifyWebhook` (`CLERK_WEBHOOK_SIGNING_SECRET`) and handles `user.created`:

- `external_id` match → links the migrated DB user (`clerkUserId`).
- Existing email → links `clerkUserId`.
- Brand-new sign-up → creates a pending `client` account in the default
  organization (mirrors legacy `/auth/register`; admin activates).

Local testing: `clerk webhooks listen --token "$(clerk webhooks token)"
--forward-to http://localhost:8000/api/webhooks/clerk`, add the printed relay
URL (`https://webhooks.clerk.com/in/c_.../`) as a webhook endpoint in the
Clerk Dashboard, subscribe to `user.created`, and set that endpoint's
`whsec_...` as `CLERK_WEBHOOK_SIGNING_SECRET` in `services/auth/.env`.

### Known gaps / follow-ups

- `organizationMembership.created` is not handled yet — org role changes made
  in Clerk don't sync back to DB `UserRole` rows.
- `user.deleted` is logged but not deprovisioned.
- `mustChangePassword`/`change-password` still uses the legacy endpoint;
  password changes should move to Clerk (`<UserProfile />` / reset flow).
- Production instance not yet configured — run `clerk deploy` when ready.
- agency-web is a public marketing site; its "Login" link targets the
  admin-dashboard. Clerk sign-in/up routes exist there but sessions are
  per-domain.
