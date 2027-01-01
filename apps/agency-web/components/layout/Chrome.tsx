"use client";

import { usePathname } from "next/navigation";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import StickyMobileCTA from "@/components/sections/StickyMobileCTA";

/** Routes that render without the marketing header/footer chrome. */
const BARE_PREFIXES = ["/portal", "/sign-in", "/sign-up", "/onboarding", "/unauthorized"];

export default function Chrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const bare = BARE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (bare) {
    return <main className="flex flex-1 flex-col">{children}</main>;
  }

  return (
    <>
      <Header />
      <main className="flex flex-1 flex-col pt-16 sm:pt-20">{children}</main>
      <Footer />
      <StickyMobileCTA />
    </>
  );
}
