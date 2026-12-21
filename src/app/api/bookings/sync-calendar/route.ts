import { NextRequest, NextResponse } from "next/server";
import { syncCalendarBookings } from "@/backend/controller/bookingController";
import { requireAdmin } from "@/backend/utils/requireAdmin";

// POST /api/bookings/sync-calendar
// Finds all bookings without a google_event_id and creates calendar events for them.
// Staff only (Owner/CSR): it writes to the business Google Calendar and walks
// every booking, so it was a free way for anyone to hammer both.
export async function POST(req: NextRequest): Promise<NextResponse> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return syncCalendarBookings(req);
}
