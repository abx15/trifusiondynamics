import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";

const ADMIN_URL =
  process.env.NEXT_PUBLIC_ADMIN_DASHBOARD_URL || "http://localhost:3001";

export default function SignUpPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0b101d]">
      <Suspense>
        <SignUp
          fallbackRedirectUrl={`${ADMIN_URL}/client/dashboard`}
          signInUrl="/sign-in"
        />
      </Suspense>
    </div>
  );
}
