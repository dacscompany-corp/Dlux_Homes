import { NextRequest, NextResponse } from "next/server";
import { getConversations, createConversation } from "@/backend/controller/messageController";
import { requireAdmin } from "@/backend/utils/requireAdmin";

// Old guest-chat inbox (ported from the multi-property app). No screen uses it
// any more, and it had no login check: anyone could list a CSR's conversations,
// read them and post as anyone. Owner/CSR only now (2026-12-21).

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return getConversations(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return createConversation(request);
}
