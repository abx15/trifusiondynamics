import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

/**
 * Post-signup landing. New public registrations always get the CLIENT role;
 * the Clerk webhook provisions the DB user asynchronously, then we send them
 * to the client portal on this site.
 */
export default async function OnboardingPage() {
  const { userId } = await auth();
  if (!userId) {
    redirect("/sign-in");
  }
  redirect("/portal");
}
