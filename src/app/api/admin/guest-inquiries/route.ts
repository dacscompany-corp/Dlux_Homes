import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/backend/utils/requireAdmin";
import { listInquiries } from "@/backend/controller/guestInquiryController";

export const runtime = "nodejs";

// Owner/CSR inbox of guest questions and problem reports. ?status=open|resolved|all
export async function GET(req: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  try {
    const status = new URL(req.url).searchParams.get("status") ?? "open";
    return NextResponse.json({ success: true, data: await listInquiries(status) });
  } catch (err) {
    console.error("GET /api/admin/guest-inquiries failed:", err);
    return NextResponse.json({ success: false, error: "Failed to load guest inquiries" }, { status: 500 });
  }
}
