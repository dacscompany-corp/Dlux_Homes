import { NextRequest } from "next/server";
import { getAllPartners, createPartner } from "@/backend/controller/partnersController";
import { requireOwner } from "@/backend/utils/requireAdmin";

// Same handlers as /api/admin/partners, and guarded the same way: Owner only.
// This copy used to have no guard, so anyone could list every partner's email,
// phone and address, or create partner accounts.
export async function GET(req: NextRequest) {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  return getAllPartners(req);
}

export async function POST(req: NextRequest) {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  return createPartner(req);
}
