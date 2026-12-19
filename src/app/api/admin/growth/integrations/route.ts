import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { verifyIntegrations } from "@/lib/analytics/integrations";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/** Connection verification for every marketing integration. */
export async function GET() {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    if (error instanceof GrowthAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const integrations = await verifyIntegrations();
  return NextResponse.json({ integrations });
}
