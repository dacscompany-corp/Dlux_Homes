import { NextRequest, NextResponse } from "next/server";
import { getAllPartners, createPartner } from "@/backend/controller/partnersController";
import { requireOwner } from "@/backend/utils/requireAdmin";

export async function GET(req: NextRequest) {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  return await getAllPartners(req);
}

export async function POST(req: NextRequest) {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  return await createPartner(req);
}
