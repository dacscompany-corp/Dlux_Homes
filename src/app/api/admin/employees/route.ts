import { NextRequest, NextResponse } from 'next/server';
import { createEmployee, getAllEmployees } from '@/backend/controller/employeeController';
import { requireAdmin, requireOwner } from '@/backend/utils/requireAdmin';
import pool from '@/backend/config/db';

// GET /api/admin/employees — ADMIN ONLY (Owner: full records; CSR: names only).
//
// There used to be a PUBLIC ?role=CSR branch for the guest chat widget
// (Components/MessageButton.tsx). The widget is gone, and the branch handed CSR
// ids to anyone — the first step into the old, unauthenticated guest-chat
// routes. Removed 2026-12-21.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const role = searchParams.get('role');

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
