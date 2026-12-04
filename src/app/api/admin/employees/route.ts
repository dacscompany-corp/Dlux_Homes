import { NextRequest, NextResponse } from 'next/server';
import { createEmployee, getAllEmployees } from '@/backend/controller/employeeController';
import { requireAdmin, requireOwner } from '@/backend/utils/requireAdmin';
import pool from '@/backend/config/db';

// GET /api/admin/employees
//   ?role=CSR   → PUBLIC. Used by the chat widget (Components/MessageButton.tsx)
//                 to list CSR contacts for guest support. Returns ONLY a minimal
//                 public projection (id, first_name, last_name, profile_image_url).
//   no role     → ADMIN ONLY. Returns the full record via the existing controller.
//   ?role=...other → ADMIN ONLY. Same as above.
//
// The public role=CSR carve-out exists because the chat widget renders on the
// public marketplace and needs to show staff contacts to guests. It deliberately
// projects away PII (email, phone, salary, address, hashed password).
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const role = searchParams.get('role');

  if (role === 'CSR') {
    try {
      const result = await pool.query(
        `SELECT id::text, first_name, last_name, profile_image_url, role
           FROM employees
          WHERE role = 'CSR'
          ORDER BY first_name, last_name`
      );
      return NextResponse.json({
        success: true,
        data: result.rows,
        count: result.rows.length,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load CSR list';
      return NextResponse.json({ success: false, error: msg }, { status: 500 });
    }
  }

  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  // A CSR only needs names to assign cleaning work — not salaries, addresses
  // or emergency contacts, which stay with the Owner's Staff Management.
  if (guard.role !== 'Owner') {
    try {
      const result = await pool.query(
        `SELECT id::text, first_name, last_name, role::text, status, profile_image_url
           FROM employees
          WHERE ($1::text IS NULL OR role::text = $1)
          ORDER BY first_name, last_name`,
        [role || null],
      );
      return NextResponse.json({ success: true, data: result.rows, count: result.rows.length });
    } catch (err: unknown) {
      console.error('GET /api/admin/employees (CSR view) failed:', err);
      return NextResponse.json({ success: false, error: 'Failed to load staff list' }, { status: 500 });
    }
  }
  return getAllEmployees(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  // The caller's role decides what they may create (only an Owner makes an Owner).
  return createEmployee(request, { callerRole: guard.role });
}
