import { createHaven } from "@/backend/controller/roomController";
import { requireOwner } from "@/backend/utils/requireAdmin";
import { NextRequest, NextResponse } from "next/server";

// Owner only — called by the Owner portal's haven wizard. It had no guard, and
// a haven created without a partner goes live on the storefront immediately.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  return createHaven(request);
}
