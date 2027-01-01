import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";

const ADMIN_URL =
  process.env.NEXT_PUBLIC_ADMIN_DASHBOARD_URL || "http://localhost:3001";

export default function SignInPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0b101d]">
      <Suspense>
        <SignIn
          fallbackRedirectUrl={`${ADMIN_URL}/client/dashboard`}
          signUpUrl="/sign-up"
        />
      </Suspense>
    </div>
  );
}
