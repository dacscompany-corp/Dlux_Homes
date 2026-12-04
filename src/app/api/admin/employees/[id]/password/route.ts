import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import pool from "@/backend/config/db";
import { requireOwner } from "@/backend/utils/requireAdmin";
import { logActivity } from "@/backend/utils/activityLogger";
import { sendStaffPasswordResetEmail } from "@/backend/utils/mailer";
import { checkPasswordReset } from "@/lib/staff-accounts";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// PUT /api/admin/employees/[id]/password  { password, sendEmail? }
//
// Team → Staff Management → Reset password, for a staff member who forgot
// theirs. The Owner sets a temporary password; it also clears the failed-attempt
// lockout so they can sign in straight away. Rules in checkPasswordReset.
export async function PUT(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const callerId = String((guard.session.user as { id?: string }).id ?? "");
  const body = (await request.json().catch(() => ({}))) as { password?: unknown; sendEmail?: unknown };

  try {
    const found = await pool.query(
      `SELECT id::text AS id, role::text AS role, email, first_name, last_name FROM employees WHERE id::text = $1 LIMIT 1`,
      [id],
    );
    const target = found.rows[0];
    if (!target) {
      return NextResponse.json({ success: false, error: "Staff member not found." }, { status: 404 });
    }

    const check = checkPasswordReset({ id: callerId, role: guard.role }, { id: target.id, role: target.role }, body.password);
    if (!check.ok) {
      return NextResponse.json({ success: false, error: check.error }, { status: check.status });
    }

    const password = body.password as string;
    const hash = await bcrypt.hash(password, 10);
    await pool.query(
      `UPDATE employees SET password = $1, login_attempts = 0, updated_at = NOW() WHERE id::text = $2`,
      [hash, id],
    );

    const name = `${target.first_name ?? ""} ${target.last_name ?? ""}`.trim() || "staff member";
    await logActivity({
      employeeId: callerId,
      activityType: "RESET_STAFF_PASSWORD",
      description: `Reset the password of ${target.role} account: ${name}`,
      entityType: "employee",
      entityId: target.id,
      request,
    });

    let emailed = false;
    if (body.sendEmail === true && target.email) {
      const base = process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || new URL(request.url).origin;
      emailed = await sendStaffPasswordResetEmail(target.email, name, password, `${base.replace(/\/$/, "")}/admin/login`);
    }

    return NextResponse.json({ success: true, emailed });
  } catch (error) {
    console.error("❌ Error resetting staff password:", error);
    return NextResponse.json({ success: false, error: "Couldn't reset this password. Try again." }, { status: 500 });
  }
}
