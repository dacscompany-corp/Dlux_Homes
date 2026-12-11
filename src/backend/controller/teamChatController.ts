// Team Chat: one channel shared by every cleaner and the office (Owner/CSR).
//
// The private cleaner ↔ office threads (staffMessageController) stay as they
// are; this is the group room where cleaners can reach each other about what's
// needed and what's in stock. Tables: team_messages, team_message_reads
// (migrations/2026-12-11-team-chat.sql).
//
// Identity always comes from the session — sender id, name and role are never
// read from the request body.

import pool from "@/backend/config/db";

export type TeamViewer = { id: string; role: string; name: string };
export type TeamTag = "general" | "need" | "stock";

export const TEAM_TAGS: readonly TeamTag[] = ["general", "need", "stock"];
const MAX_MESSAGE_LENGTH = 2000;
const HISTORY_LIMIT = 200;
// A burst of chat shouldn't become a burst of notifications: plain messages
// notify only when the channel has been quiet this long. "Need" posts always
// notify — that's the point of tagging them.
const NOTIFY_QUIET_MS = 10 * 60 * 1000;

export type TeamMessage = {
  id: string;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  message_text: string;
  tag: TeamTag;
  resolved_at: string | null;
  resolved_by_name: string | null;
  created_at: string;
};

export type TeamChatSnapshot = {
  messages: TeamMessage[];
  /** Messages from other people since the viewer last opened the channel. */
  unread_count: number;
  /** "Need" posts nobody has marked handled yet. */
  open_needs: number;
};

export class TeamChatError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

function toMessage(r: Record<string, unknown>): TeamMessage {
  return {
    id: String(r.id),
    sender_id: String(r.sender_id),
    sender_name: String(r.sender_name ?? "Staff"),
    sender_role: String(r.sender_role ?? ""),
    message_text: String(r.message_text ?? ""),
    tag: (TEAM_TAGS as readonly string[]).includes(String(r.tag)) ? (r.tag as TeamTag) : "general",
    resolved_at: iso(r.resolved_at),
    resolved_by_name: (r.resolved_by_name as string | null) ?? null,
    created_at: iso(r.created_at) ?? new Date().toISOString(),
  };
}

const COLUMNS = `id::text AS id, sender_id::text AS sender_id, sender_name, sender_role,
  message_text, tag, resolved_at, resolved_by_name, created_at`;

async function counts(viewerId: string): Promise<{ unread_count: number; open_needs: number }> {
  const res = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM team_messages m
          WHERE m.sender_id <> $1::uuid
            AND m.created_at > COALESCE((SELECT last_read_at FROM team_message_reads WHERE employee_id = $1::uuid), 'epoch'::timestamptz)
       ) AS unread_count,
       (SELECT COUNT(*)::int FROM team_messages WHERE tag = 'need' AND resolved_at IS NULL) AS open_needs`,
    [viewerId],
  );
  return {
    unread_count: Number(res.rows[0]?.unread_count ?? 0),
    open_needs: Number(res.rows[0]?.open_needs ?? 0),
  };
}

/** Unread + open-need counts only — cheap enough to poll for nav badges. */
export async function getTeamChatSummary(viewer: TeamViewer) {
  return counts(viewer.id);
}

/**
 * The latest messages, oldest first. With `markRead`, opening the channel
 * counts as reading everything in it (for this viewer only).
 */
export async function getTeamChat(viewer: TeamViewer, markRead: boolean): Promise<TeamChatSnapshot> {
  if (markRead) {
    await pool.query(
      `INSERT INTO team_message_reads (employee_id, last_read_at) VALUES ($1::uuid, clock_timestamp())
       ON CONFLICT (employee_id) DO UPDATE SET last_read_at = clock_timestamp()`,
      [viewer.id],
    );
  }
  const res = await pool.query(
    `SELECT * FROM (
       SELECT ${COLUMNS} FROM team_messages ORDER BY created_at DESC LIMIT ${HISTORY_LIMIT}
     ) latest ORDER BY created_at ASC`,
  );
  return { messages: res.rows.map(toMessage), ...(await counts(viewer.id)) };
}

/** Posts a message as the signed-in employee. */
export async function postTeamMessage(viewer: TeamViewer, rawText: unknown, rawTag: unknown): Promise<TeamMessage> {
  const text = typeof rawText === "string" ? rawText.trim() : "";
  if (!text) throw new TeamChatError(400, "Write a message first.");
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new TeamChatError(400, `Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
  }
  const tag: TeamTag = (TEAM_TAGS as readonly string[]).includes(String(rawTag)) ? (rawTag as TeamTag) : "general";

  const previous = await pool.query(`SELECT MAX(created_at) AS at FROM team_messages`);
  const lastAt = previous.rows[0]?.at ? new Date(previous.rows[0].at).getTime() : 0;

  const inserted = await pool.query(
    // clock_timestamp(), not the NOW() default: NOW() is frozen per transaction,
    // so a message and a read marker written at "the same" NOW() would compare
    // equal and the message would never count as unread.
    `INSERT INTO team_messages (sender_id, sender_name, sender_role, message_text, tag, created_at)
     VALUES ($1::uuid, $2, $3, $4, $5, clock_timestamp())
     RETURNING ${COLUMNS}`,
    [viewer.id, viewer.name, viewer.role, text, tag],
  );
  // Your own message is read by definition.
  await pool.query(
    `INSERT INTO team_message_reads (employee_id, last_read_at) VALUES ($1::uuid, clock_timestamp())
     ON CONFLICT (employee_id) DO UPDATE SET last_read_at = clock_timestamp()`,
    [viewer.id],
  );

  if (tag === "need" || Date.now() - lastAt > NOTIFY_QUIET_MS) {
    const preview = text.length > 120 ? `${text.slice(0, 117)}…` : text;
    await notifyTeam(viewer.id, {
      title: tag === "need" ? `${viewer.name} needs something` : `Team chat · ${viewer.name}`,
      message: preview,
    }).catch((err: unknown) => console.error("⚠️ Team chat notification failed:", err));
  }

  return toMessage(inserted.rows[0]);
}

/** Marks a "need" post handled (or reopens it). Anyone on the team can. */
export async function setNeedResolved(viewer: TeamViewer, messageId: string, resolved: boolean): Promise<TeamMessage> {
  const res = await pool.query(
    `UPDATE team_messages
        SET resolved_at      = CASE WHEN $2::boolean THEN clock_timestamp() ELSE NULL END,
            resolved_by      = CASE WHEN $2::boolean THEN $3::uuid ELSE NULL END,
            resolved_by_name = CASE WHEN $2::boolean THEN $4 ELSE NULL END
      WHERE id = $1::uuid AND tag = 'need'
      RETURNING ${COLUMNS}`,
    [messageId, resolved, viewer.id, viewer.name],
  ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
  if (!res.rows[0]) throw new TeamChatError(404, "That request no longer exists.");
  return toMessage(res.rows[0]);
}

/** One notification per active cleaner, Owner and CSR — except the sender. */
async function notifyTeam(senderId: string, n: { title: string; message: string }) {
  await pool.query(
    `INSERT INTO notifications (user_id, title, message, notification_type, is_read)
     SELECT e.id, $2, $3, 'team_message', false
       FROM employees e
      WHERE e.role IN ('Cleaner', 'Owner', 'CSR')
        AND COALESCE(e.status, 'active') = 'active'
        AND e.id <> $1::uuid`,
    [senderId, n.title, n.message],
  );
}
