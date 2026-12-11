import { NextRequest, NextResponse } from "next/server";
import { requireEmployee } from "@/backend/utils/requireAdmin";
import { staffDisplayName } from "@/backend/controller/staffMessageController";
import {
  getTeamChat,
  getTeamChatSummary,
  postTeamMessage,
  TeamChatError,
  type TeamViewer,
} from "@/backend/controller/teamChatController";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function viewerFrom(guard: { session: { user: unknown }; role: string }): Promise<TeamViewer | null> {
  const u = guard.session.user as { id?: string; name?: string | null; email?: string | null };
  if (!u.id) return null;
  return { id: u.id, role: guard.role, name: await staffDisplayName(u.id, u.name || u.email || guard.role) };
}

function fail(error: unknown, fallback: string) {
  if (error instanceof TeamChatError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  console.error(`❌ ${fallback}:`, error);
  return NextResponse.json({ success: false, error: fallback }, { status: 500 });
}

// GET /api/messages/team            — latest messages + counts
// GET /api/messages/team?read=1     — same, and marks the channel read for the viewer
// GET /api/messages/team?summary=1  — counts only (for nav badges)
export async function GET(req: NextRequest) {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  const viewer = await viewerFrom(guard);
  if (!viewer) return NextResponse.json({ success: false, error: "Not signed in" }, { status: 401 });
  try {
    const sp = req.nextUrl.searchParams;
    if (sp.get("summary") === "1") {
      return NextResponse.json({ success: true, data: await getTeamChatSummary(viewer) });
    }
    return NextResponse.json({ success: true, data: await getTeamChat(viewer, sp.get("read") === "1") });
  } catch (error) {
    return fail(error, "Failed to load team chat");
  }
}

// POST /api/messages/team — body: { message_text: string, tag?: "general" | "need" | "stock" }
export async function POST(req: NextRequest) {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  const viewer = await viewerFrom(guard);
  if (!viewer) return NextResponse.json({ success: false, error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { message_text?: unknown; tag?: unknown };
  try {
    return NextResponse.json({ success: true, data: await postTeamMessage(viewer, body.message_text, body.tag) });
  } catch (error) {
    return fail(error, "Failed to send message");
  }
}
