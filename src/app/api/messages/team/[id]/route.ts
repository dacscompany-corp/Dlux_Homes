import { NextRequest, NextResponse } from "next/server";
import { requireEmployee } from "@/backend/utils/requireAdmin";
import { staffDisplayName } from "@/backend/controller/staffMessageController";
import { setNeedResolved, TeamChatError } from "@/backend/controller/teamChatController";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH /api/messages/team/[id] — body: { resolved: boolean }
// Marks a "need" post handled (or reopens it). Any cleaner, CSR or Owner can.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  const u = guard.session.user as { id?: string; name?: string | null; email?: string | null };
  if (!u.id) return NextResponse.json({ success: false, error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { resolved?: unknown };
  try {
    const viewer = { id: u.id, role: guard.role, name: await staffDisplayName(u.id, u.name || u.email || guard.role) };
    return NextResponse.json({ success: true, data: await setNeedResolved(viewer, id, body.resolved !== false) });
  } catch (error) {
    if (error instanceof TeamChatError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("❌ Failed to update team request:", error);
    return NextResponse.json({ success: false, error: "Failed to update" }, { status: 500 });
  }
}
