import { NextRequest, NextResponse } from "next/server";
import { createWebsiteInquiry } from "@/backend/controller/guestInquiryController";
import { rateLimit, clientIp, tooManyRequests } from "@/backend/utils/rateLimit";

export const runtime = "nodejs";

// PUBLIC — the guest Chat widget's "Ask a question / Report a problem" form.
// Staff read and manage these under /api/admin/guest-inquiries.
export async function POST(req: NextRequest): Promise<NextResponse | Response> {
  const limit = rateLimit(`inquiry:ip:${clientIp(req)}`, 5, 10 * 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSec);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });
  }

  // Honeypot: a hidden field real guests never fill. Pretend success so bots move on.
  if (typeof body.website === "string" && body.website.trim()) {
    return NextResponse.json({ success: true });
  }

  try {
    const result = await createWebsiteInquiry(body);
    if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    return NextResponse.json({ success: true, id: result.id });
  } catch (err) {
    console.error("POST /api/guest-inquiries failed:", err);
    return NextResponse.json({ success: false, error: "Could not send your message. Please try again." }, { status: 500 });
  }
}
