import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getAuthContext } from "@/lib/auth/organization";
import { OnboardingJourneyStepper } from "@/components/onboarding/onboarding-journey-stepper";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Setup journey - Relay",
  description: "Track and finish the canonical setup steps for your role and profiles.",
};

export default async function OnboardingJourneyPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");

  return <OnboardingJourneyStepper />;
}
