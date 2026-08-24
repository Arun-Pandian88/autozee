import { NextResponse } from "next/server";
import { getCurrentAccount, UnauthorizedError, ForbiddenError } from "@/lib/auth/account";
import Razorpay from "razorpay";

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { plan } = await request.json();

    const planIdMap: Record<string, string | undefined> = {
      basic_monthly: process.env.RAZORPAY_PLAN_BASIC_MONTHLY,
      pro_monthly: process.env.RAZORPAY_PLAN_PRO_MONTHLY,
      premium_monthly: process.env.RAZORPAY_PLAN_PREMIUM_MONTHLY,
      basic_yearly: process.env.RAZORPAY_PLAN_BASIC_YEARLY,
      pro_yearly: process.env.RAZORPAY_PLAN_PRO_YEARLY,
      premium_yearly: process.env.RAZORPAY_PLAN_PREMIUM_YEARLY,
    };

    // ── DEV mock: skip real Razorpay API call ─────────────────────────────
    // Set RAZORPAY_DEV_MOCK=true in .env.local to bypass the network call
    if (process.env.NODE_ENV === "development" && process.env.RAZORPAY_DEV_MOCK === "true") {
      const mockSub = {
        id: `sub_DEV_${Date.now()}`,
        status: "created",
        notes: { account_id: ctx.accountId, plan },
      };
      console.log("[razorpay-subscription] DEV MOCK subscription:", mockSub.id, "plan:", plan);
      return NextResponse.json({ order: mockSub, devMock: true });
    }

    const razorpayPlanId = planIdMap[plan];
    if (!razorpayPlanId || razorpayPlanId.includes("dummy")) {
      return NextResponse.json({ error: "Billing plans are not fully configured on this server." }, { status: 400 });
    }

    const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    const isConfigured =
      keyId &&
      keySecret &&
      !keyId.includes("dummy") && !keySecret.includes("dummy") &&
      keyId.startsWith("rzp_");

    if (!isConfigured) {
      console.error("Missing or placeholder Razorpay keys in environment.");
      return NextResponse.json({ error: "Billing is not configured on this server." }, { status: 503 });
    }



    // ── Real Razorpay API call ─────────────────────────────────────────────
    const razorpay = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });

    const subscription = await razorpay.subscriptions.create({
      plan_id: razorpayPlanId,
      total_count: 120, // Set to a high number for "indefinite" until cancelled
      customer_notify: 1,
      notes: {
        account_id: ctx.accountId,
        plan: plan,
      },
    });

    // Return the subscription object (keyed as 'order' to minimize frontend variable changes)
    return NextResponse.json({ order: subscription });
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const e = err as any;
    console.error("[razorpay-subscription] error:", {
      statusCode: e?.statusCode,
      error: e?.error,
      message: e?.message,
      description: e?.error?.description,
    });
    const description = e?.error?.description || e?.message || "Failed to create subscription";
    return NextResponse.json({ error: description }, { status: 500 });
  }
}
