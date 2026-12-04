import { NextRequest } from "next/server";
import {
  getAllActivityLogs,
  createActivityLog,
  deleteActivityLog,
} from "@/backend/controller/activityLogController";
import { requireAdmin, requireEmployee, requireOwner } from "@/backend/utils/requireAdmin";

// GET — Owner sees everyone's activity, a CSR only their own. DELETE — Owner only.
// POST — any authenticated employee (Cleaner included) records their own
// activity from profile/booking/payment pages.

export async function GET(request: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  // The Owner reviews everyone's actions; a CSR sees only their own.
  if (guard.role !== "Owner") {
    const url = new URL(request.url);
    url.searchParams.set("employee_id", String((guard.session.user as { id?: string }).id ?? ""));
    return getAllActivityLogs(new NextRequest(url, { headers: request.headers }));
  }
  return getAllActivityLogs(request);
}

export async function POST(request: NextRequest) {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  return createActivityLog(request);
}

export async function DELETE(request: NextRequest) {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  return deleteActivityLog(request);
}
