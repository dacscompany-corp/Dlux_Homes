import { NextRequest, NextResponse } from "next/server";
import pool from "@/backend/config/db";
import { requireEmployee } from "@/backend/utils/requireAdmin";

export const runtime = "nodejs";

// "Anything new since <cursor>?" for the staff portals' live alerts
// (RealtimeAlerts). Deliberately a short request the browser repeats, not a
// held-open stream: on the Vercel Hobby plan a long-lived connection keeps a
// function instance — and its provisioned-memory meter — running for as long
// as any staff tab stays open, which would exhaust the monthly allowance and
// pause the whole site.
//
// Each response returns a new cursor. Rows can commit slightly after their
// created_at (an insert inside a longer transaction), so the window reaches
// back LOOKBACK before the cursor and the client de-dupes by id.
const LOOKBACK = "60 seconds";
const CURSOR_FMT = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;
const CURSOR_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export async function GET(req: NextRequest) {
  const guard = await requireEmployee();
  if (!guard.ok) return guard.response;
  const userId = (guard.session.user as { id?: string }).id;
  if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

  const since = new URL(req.url).searchParams.get("since") ?? "";
  try {
    const r = await pool.query(
      `SELECT to_char(NOW() AT TIME ZONE 'UTC', ${CURSOR_FMT}) AS cursor,
              COALESCE((
                SELECT json_agg(x ORDER BY x.created_at) FROM (
                  SELECT notification_id::text AS id, title, message, notification_type AS type, created_at
                    FROM notifications
                   WHERE user_id = $1
                     AND created_at > COALESCE($2::timestamptz, NOW()) - interval '${LOOKBACK}'
                   ORDER BY created_at DESC LIMIT 50
                ) x
              ), '[]'::json) AS items`,
      [userId, CURSOR_RE.test(since) ? since : null],
    );
    const items = (r.rows[0].items as Array<{ id: string; title: string; message: string; type: string }>)
      .map(({ id, title, message, type }) => ({ id, title, message, type }));
    return NextResponse.json(
      { success: true, cursor: r.rows[0].cursor, items },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("GET /api/notifications/live failed:", err);
    return NextResponse.json({ success: false, error: "Failed to check notifications" }, { status: 500 });
  }
}
