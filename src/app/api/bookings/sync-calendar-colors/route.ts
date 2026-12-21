import { NextRequest, NextResponse } from "next/server";
import { syncCalendarBookings } from "@/backend/controller/bookingController";
import { requireAdmin } from "@/backend/utils/requireAdmin";

// POST /api/bookings/sync-calendar-colors
// Updates the colorId of all existing Google Calendar events to match current booking status.
// Staff only (Owner/CSR), same as /api/bookings/sync-calendar.
export async function POST(req: NextRequest): Promise<NextResponse> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return syncCalendarBookings(req);
}
