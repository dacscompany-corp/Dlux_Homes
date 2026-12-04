import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/backend/utils/requireAdmin";
import { updateInquiryStatus } from "@/backend/controller/guestInquiryController";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Owner/CSR: move an inquiry new → in-progress → resolved (or reopen). Body: { status }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ success: false, error: "Inquiry not found" }, { status: 404 });

  try {
    const body = await req.json().catch(() => ({}));
    const actorId = (guard.session.user as { id?: string }).id ?? null;
    const updated = await updateInquiryStatus(id, body?.status, actorId);
    if (updated === "invalid") return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
    if (!updated) return NextResponse.json({ success: false, error: "Inquiry not found" }, { status: 404 });
    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    console.error("PATCH /api/admin/guest-inquiries/[id] failed:", err);
    return NextResponse.json({ success: false, error: "Failed to update inquiry" }, { status: 500 });
  }
}
