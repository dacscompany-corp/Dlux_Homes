import { NextRequest, NextResponse } from "next/server";
import { getEmployeeById, updateEmployee, deleteEmployee } from "@/backend/controller/employeeController";
import { requireEmployee, requireOwner } from "@/backend/utils/requireAdmin";

interface RouteContext {
  params: Promise<{
    id: string
  }>
}

// GET / PUT — the Owner for any account; anyone else only for their own
// record (salary, address and role are Owner business). Self-service profile
// screens use /api/admin/me.
// DELETE — Owner only.

function ownRecordOnly(role: string, sessionId: string | undefined, id: string): NextResponse | null {
  if (role === "Owner" || (sessionId && String(sessionId) === String(id))) return null;
  return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
}

export async function GET(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const denied = ownRecordOnly(guard.role, (guard.session.user as { id?: string }).id, id);
  if (denied) return denied;
  return getEmployeeById(request);
}

export async function PUT(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const denied = ownRecordOnly(guard.role, (guard.session.user as { id?: string }).id, id);
  if (denied) return denied;
  return updateEmployee(request, {
    callerRole: guard.role,
    callerId: (guard.session.user as { id?: string }).id,
  });
}

export async function DELETE(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  await params;
  return deleteEmployee(request);
}
