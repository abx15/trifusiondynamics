import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";
import AuthShell from "@/components/auth/AuthShell";

export default function SignInPage() {
  return (
    <AuthShell>
      <Suspense>
        <SignIn
          fallbackRedirectUrl="/portal"
          signUpUrl="/sign-up"
        />
      </Suspense>
    </AuthShell>
  );
}
