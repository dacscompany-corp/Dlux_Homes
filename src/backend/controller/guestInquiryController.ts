import pool from "@/backend/config/db";
import { createNotificationsForRoles } from "@/backend/utils/notificationHelper";

export type InquiryKind = "question" | "problem";
export type InquiryStatus = "new" | "in-progress" | "resolved";
export type InquirySource = "website" | "messenger";

export interface GuestInquiry {
  id: string;
  source: InquirySource;
  kind: InquiryKind;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  booking_ref: string | null;
  message: string;
  status: InquiryStatus;
  handled_by: string | null;
  handled_by_name: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export const INQUIRY_NOTIFICATION_TYPE = "GuestInquiry";

const KINDS: InquiryKind[] = ["question", "problem"];
const STATUSES: InquiryStatus[] = ["new", "in-progress", "resolved"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// A Messenger guest usually sends several short messages in a row; within this
// window they are folded into one inquiry instead of alerting staff each time.
const MESSENGER_MERGE_MINUTES = 30;

function clean(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function snippet(text: string, max = 120): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

async function notifyStaff(inquiry: { kind: InquiryKind; source: InquirySource; guest_name: string | null; booking_ref: string | null; message: string }) {
  const who = inquiry.guest_name || (inquiry.source === "messenger" ? "A Messenger guest" : "A guest");
  const via = inquiry.source === "messenger" && inquiry.guest_name ? " on Messenger" : "";
  const booking = inquiry.booking_ref ? ` (Booking: ${inquiry.booking_ref})` : "";
  await createNotificationsForRoles(["Owner", "CSR"], {
    title: inquiry.kind === "problem" ? "Guest reported a problem" : "Guest has a question",
    message: `${who}${via}${booking}: ${snippet(inquiry.message)}`,
    notificationType: INQUIRY_NOTIFICATION_TYPE,
  });
}

export type CreateInquiryResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export async function createWebsiteInquiry(body: Record<string, unknown>): Promise<CreateInquiryResult> {
  const kind = body.kind as InquiryKind;
  const name = clean(body.name, 120);
  const email = clean(body.email, 255).toLowerCase();
  const phone = clean(body.phone, 40);
  const bookingRef = clean(body.booking_ref, 40).toUpperCase();
  const message = clean(body.message, 2000);

  if (!KINDS.includes(kind)) return { ok: false, error: "Please choose a question or a problem." };
  if (!name) return { ok: false, error: "Please enter your name." };
  if (!email && !phone) return { ok: false, error: "Please leave an email or phone number so we can get back to you." };
  if (email && !EMAIL_RE.test(email)) return { ok: false, error: "That email address doesn't look right." };
  if (message.length < 5) return { ok: false, error: "Please tell us a bit more." };

  const r = await pool.query(
    `INSERT INTO guest_inquiries (source, kind, guest_name, guest_email, guest_phone, booking_ref, message)
     VALUES ('website', $1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [kind, name, email || null, phone || null, bookingRef || null, message],
  );

  // The inquiry is saved either way; a failed alert must not make the guest resend.
  try {
    await notifyStaff({ kind, source: "website", guest_name: name, booking_ref: bookingRef || null, message });
  } catch (err) {
    console.error("guest inquiry: staff notification failed:", err);
  }
  return { ok: true, id: r.rows[0].id };
}

// "Thanks!" / "ok po" after the bot answered needs no human — don't page staff for it.
const ACK_ONLY = /^(ok(ay)?|k+|noted|got it|alright|sige|opo|thanks?|thank (you|u)|ty|tnx|salamat|maraming salamat)( po| you| so much)*[\s.!?👍🙏❤️😊]*$/iu;

export function isAcknowledgementOnly(text: string): boolean {
  const t = text.trim();
  return t === "" || ACK_ONLY.test(t) || /^[\s👍🙏❤️😊]+$/u.test(t);
}

// Best-effort: the guest's name from their Messenger profile, so staff can find
// the conversation in the Page inbox. Never blocks the webhook for long.
async function messengerName(psid: string): Promise<string | null> {
  const token = process.env.MESSENGER_PAGE_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch(
      `https://graph.facebook.com/v19.0/${encodeURIComponent(psid)}?fields=first_name,last_name&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(2500) },
    );
    if (!res.ok) return null;
    const p = (await res.json()) as { first_name?: string; last_name?: string };
    return `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim().slice(0, 120) || null;
  } catch {
    return null;
  }
}

/** A Messenger message the bot could not answer — hand it to the CSR. */
export async function recordMessengerInquiry(psid: string, text: string): Promise<void> {
  const message = text.trim().slice(0, 2000);
  if (isAcknowledgementOnly(message)) return;

  const merged = await pool.query(
    `UPDATE guest_inquiries
        SET message = message || E'\n' || $2, updated_at = NOW()
      WHERE id = (
        SELECT id FROM guest_inquiries
         WHERE messenger_psid = $1 AND status <> 'resolved'
           AND updated_at > NOW() - make_interval(mins => $3)
         ORDER BY updated_at DESC LIMIT 1)
      RETURNING id`,
    [psid, message, MESSENGER_MERGE_MINUTES],
  );
  if (merged.rowCount) return;

  const bookingRef = /\b(?:DL-)?BK\d{6,}\b/i.exec(message)?.[0].toUpperCase() ?? null;
  const name = await messengerName(psid);
  await pool.query(
    `INSERT INTO guest_inquiries (source, kind, guest_name, booking_ref, message, messenger_psid)
     VALUES ('messenger', 'question', $1, $2, $3, $4)`,
    [name, bookingRef, message, psid],
  );
  await notifyStaff({ kind: "question", source: "messenger", guest_name: name, booking_ref: bookingRef, message });
}

export async function listInquiries(filter: string): Promise<GuestInquiry[]> {
  const where =
    filter === "resolved" ? `WHERE gi.status = 'resolved'`
    : filter === "all" ? ""
    : `WHERE gi.status <> 'resolved'`;
  const r = await pool.query(
    `SELECT gi.id, gi.source, gi.kind, gi.guest_name, gi.guest_email, gi.guest_phone, gi.booking_ref,
            gi.message, gi.status, gi.handled_by::text AS handled_by,
            NULLIF(TRIM(CONCAT(e.first_name, ' ', e.last_name)), '') AS handled_by_name,
            gi.created_at, gi.updated_at, gi.resolved_at
       FROM guest_inquiries gi
       LEFT JOIN employees e ON e.id = gi.handled_by
       ${where}
      ORDER BY (gi.status = 'new') DESC, gi.updated_at DESC
      LIMIT 200`,
  );
  return r.rows;
}

export async function updateInquiryStatus(id: string, status: unknown, actorId: string | null): Promise<GuestInquiry | null | "invalid"> {
  if (!STATUSES.includes(status as InquiryStatus)) return "invalid";
  const r = await pool.query(
    `UPDATE guest_inquiries
        SET status = $2::text,
            handled_by = CASE WHEN $2::text = 'new' THEN NULL ELSE COALESCE($3::uuid, handled_by) END,
            resolved_at = CASE WHEN $2::text = 'resolved' THEN NOW() ELSE NULL END,
            updated_at = NOW()
      WHERE id = $1::uuid
      RETURNING id`,
    [id, status, actorId],
  );
  if (!r.rowCount) return null;
  const rows = await pool.query(
    `SELECT gi.*, gi.handled_by::text AS handled_by,
            NULLIF(TRIM(CONCAT(e.first_name, ' ', e.last_name)), '') AS handled_by_name
       FROM guest_inquiries gi LEFT JOIN employees e ON e.id = gi.handled_by
      WHERE gi.id = $1::uuid`,
    [id],
  );
  return rows.rows[0] ?? null;
}
