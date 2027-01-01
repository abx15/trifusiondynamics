import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";
import AuthShell from "@/components/auth/AuthShell";

export default function SignUpPage() {
  return (
    <AuthShell>
      <Suspense>
        <SignUp
          fallbackRedirectUrl="/onboarding"
          signInUrl="/sign-in"
        />
      </Suspense>
    </AuthShell>
  );
}
