// Guest questions/problems reaching the CSR — end to end against PGlite with the
// repo's own schema (including the guest_inquiries migration). Nothing here
// touches the real database.

import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { NextRequest } from "next/server";

type Session = { user: { id: string; role: string } } | null;

const h = vi.hoisted(() => ({
  db: null as unknown as import("@electric-sql/pglite").PGlite,
  session: null as Session,
}));

vi.mock("@/backend/config/db", () => {
  let tail: Promise<void> = Promise.resolve();
  const acquire = async (): Promise<() => void> => {
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const before = tail;
    tail = before.then(() => mine);
    await before;
    return release;
  };
  const run = async (sql: string, params?: unknown[]) => {
    const res = await h.db.query(sql, params as unknown[]);
    const rowCount = res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0);
    return { rows: res.rows as Record<string, unknown>[], rowCount };
  };
  const pool = {
    async query(sql: string, params?: unknown[]) {
      const release = await acquire();
      try { return await run(sql, params); } finally { release(); }
    },
    async connect() {
      const release = await acquire();
      let released = false;
      return { query: run, release: () => { if (!released) { released = true; release(); } } };
    },
  };
  return { default: pool };
});
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => h.session) }));
// PGlite doesn't serialize JS arrays the way node-pg does (role = ANY($1)), so
// the helper is replaced with one that writes the same rows.
vi.mock("@/backend/utils/notificationHelper", () => ({
  createNotificationsForRoles: vi.fn(async (roles: string[], d: { title: string; message: string; notificationType: string }) => {
    const staff = await h.db.query<{ id: string; role: string }>(`SELECT id::text AS id, role::text AS role FROM employees`);
    for (const e of staff.rows.filter((r) => roles.includes(r.role))) {
      await h.db.query(
        `INSERT INTO notifications (user_id, title, message, notification_type) VALUES ($1::uuid, $2, $3, $4)`,
        [e.id, d.title, d.message, d.notificationType],
      );
    }
  }),
  createNotificationForUser: vi.fn(async () => {}),
}));

import { POST as submitInquiry } from "@/app/api/guest-inquiries/route";
import { GET as listRoute } from "@/app/api/admin/guest-inquiries/route";
import { PATCH as patchRoute } from "@/app/api/admin/guest-inquiries/[id]/route";
import { GET as liveRoute } from "@/app/api/notifications/live/route";
import { recordMessengerInquiry } from "@/backend/controller/guestInquiryController";

const ROOT = path.resolve(__dirname, "..", "..");
const sqlFiles = (dir: string) =>
  fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(".sql")).sort().map((f) => path.join(ROOT, dir, f));

async function applySchema(db: PGlite) {
  await db.exec(`SET TIME ZONE 'UTC';`);
  await db.exec(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS btree_gist;`);
  const base = path.join(ROOT, "supabase", "00_base_tables.sql");
  const files = [...(fs.existsSync(base) ? [base] : []), ...sqlFiles("src/backend/models"), ...sqlFiles("src/backend/migrations")];
  const failed = new Map<string, string>();
  for (let pass = 0; pass < 4; pass++) {
    for (const file of files) {
      if (pass > 0 && !failed.has(file)) continue;
      try {
        await db.exec("BEGIN");
        await db.exec(fs.readFileSync(file, "utf8"));
        await db.exec("COMMIT");
        failed.delete(file);
      } catch (err) {
        await db.exec("ROLLBACK").catch(() => {});
        failed.set(file, (err as Error).message);
      }
    }
  }
  return failed;
}

let seq = 0;
async function seedEmployee(role: "Owner" | "CSR" | "Cleaner"): Promise<string> {
  seq++;
  const r = await h.db.query<{ id: string }>(
    `INSERT INTO employees (first_name, last_name, email, employment_id, hire_date, role, status, password)
     VALUES ($1, 'Seed', $2, $3, '2026-01-01', $4, 'active', 'x') RETURNING id::text AS id`,
    [role, `${role.toLowerCase()}${seq}@seed.test`, `INQ-${seq}`, role],
  );
  return r.rows[0].id;
}

let ip = 0;
const submit = (body: unknown) =>
  submitInquiry(new NextRequest("http://localhost/api/guest-inquiries", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${++ip}` },
    body: JSON.stringify(body),
  }));
const list = (status = "open") => listRoute(new NextRequest(`http://localhost/api/admin/guest-inquiries?status=${status}`));
const patch = (id: string, status: string) =>
  patchRoute(new NextRequest(`http://localhost/api/admin/guest-inquiries/${id}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }),
  }), { params: Promise.resolve({ id }) });

const guestQuestion = { kind: "question", name: "Ana Reyes", email: "ana@example.com", message: "Is early check-in possible on Friday?" };

let csrId = "", ownerId = "", cleanerId = "";

beforeAll(async () => {
  h.db = await PGlite.create({ extensions: { uuid_ossp, btree_gist } });
  const failed = await applySchema(h.db);
  const mine = [...failed.keys()].filter((f) => f.includes("guest-inquiries"));
  expect(mine, mine.map((f) => failed.get(f)).join("\n")).toEqual([]);
  csrId = await seedEmployee("CSR");
  ownerId = await seedEmployee("Owner");
  cleanerId = await seedEmployee("Cleaner");
}, 120_000);

beforeEach(async () => {
  h.session = null;
  await h.db.exec(`DELETE FROM guest_inquiries; DELETE FROM notifications;`);
});

describe("guest submits a question or problem from the website", () => {
  it("saves it and notifies every Owner and CSR — but not cleaners", async () => {
    const res = await submit({ ...guestQuestion, booking_ref: "dl-bk1762050261" });
    expect(res.status).toBe(200);

    const rows = (await h.db.query<{ booking_ref: string; status: string; source: string }>(`SELECT booking_ref, status, source FROM guest_inquiries`)).rows;
    expect(rows).toEqual([{ booking_ref: "DL-BK1762050261", status: "new", source: "website" }]);

    const notes = (await h.db.query<{ user_id: string; title: string; message: string; notification_type: string }>(
      `SELECT user_id::text AS user_id, title, message, notification_type FROM notifications`)).rows;
    expect(notes.map((n) => n.user_id).sort()).toEqual([csrId, ownerId].sort());
    expect(notes[0].title).toBe("Guest has a question");
    expect(notes[0].notification_type).toBe("GuestInquiry");
    expect(notes[0].message).toContain("Ana Reyes (Booking: DL-BK1762050261): Is early check-in possible");
  });

  it("labels a problem report as a problem", async () => {
    await submit({ ...guestQuestion, kind: "problem", message: "The aircon is not cooling." });
    const t = (await h.db.query<{ title: string }>(`SELECT title FROM notifications LIMIT 1`)).rows[0].title;
    expect(t).toBe("Guest reported a problem");
  });

  it("rejects incomplete forms without saving anything", async () => {
    const cases = [
      { ...guestQuestion, kind: "complaint" },
      { ...guestQuestion, name: " " },
      { ...guestQuestion, email: "", phone: "" },
      { ...guestQuestion, email: "not-an-email" },
      { ...guestQuestion, message: "hi" },
    ];
    for (const body of cases) expect((await submit(body)).status).toBe(400);
    expect((await h.db.query(`SELECT 1 FROM guest_inquiries`)).rows).toHaveLength(0);
  });

  it("accepts a phone number instead of an email", async () => {
    expect((await submit({ ...guestQuestion, email: "", phone: "0917 123 4567" })).status).toBe(200);
  });

  it("silently drops bot submissions that fill the honeypot", async () => {
    const res = await submit({ ...guestQuestion, website: "http://spam.test" });
    expect(res.status).toBe(200);
    expect((await h.db.query(`SELECT 1 FROM guest_inquiries`)).rows).toHaveLength(0);
  });

  it("rate-limits one address flooding the form", async () => {
    const flood = () => submitInquiry(new NextRequest("http://localhost/api/guest-inquiries", {
      method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify(guestQuestion),
    }));
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await flood()).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });
});

describe("Messenger messages the bot could not answer", () => {
  it("creates one inquiry per conversation burst and alerts staff once", async () => {
    await recordMessengerInquiry("psid-1", "Hello, can I bring my dog?");
    await recordMessengerInquiry("psid-1", "Small breed po");
    const rows = (await h.db.query<{ message: string; source: string }>(`SELECT message, source FROM guest_inquiries`)).rows;
    expect(rows).toEqual([{ message: "Hello, can I bring my dog?\nSmall breed po", source: "messenger" }]);
    expect((await h.db.query(`SELECT 1 FROM notifications`)).rows).toHaveLength(2); // Owner + CSR, once
  });

  it("doesn't page staff for a plain thank-you or ok", async () => {
    for (const t of ["Thank you!", "salamat po", "ok po", "Okay", "👍", "thanks so much", "Noted."]) {
      await recordMessengerInquiry("psid-ack", t);
    }
    expect((await h.db.query(`SELECT 1 FROM guest_inquiries`)).rows).toHaveLength(0);
    expect((await h.db.query(`SELECT 1 FROM notifications`)).rows).toHaveLength(0);
  });

  it("still pages staff for a real question that happens to start politely", async () => {
    await recordMessengerInquiry("psid-q", "Thank you! Also, is there a hair dryer?");
    expect((await h.db.query(`SELECT 1 FROM guest_inquiries`)).rows).toHaveLength(1);
  });

  it("starts a fresh inquiry once the previous one was resolved", async () => {
    await recordMessengerInquiry("psid-2", "Is parking free?");
    await h.db.exec(`UPDATE guest_inquiries SET status = 'resolved'`);
    await recordMessengerInquiry("psid-2", "One more question about towels");
    expect((await h.db.query(`SELECT 1 FROM guest_inquiries`)).rows).toHaveLength(2);
  });
});

describe("CSR inbox", () => {
  it("is Owner/CSR only", async () => {
    expect((await list()).status).toBe(401);
    h.session = { user: { id: cleanerId, role: "Cleaner" } };
    expect((await list()).status).toBe(403);
  });

  it("lets a CSR take, resolve and reopen an inquiry", async () => {
    await submit(guestQuestion);
    h.session = { user: { id: csrId, role: "CSR" } };
    const [inq] = (await (await list()).json()).data;
    expect(inq.status).toBe("new");

    const taken = await (await patch(inq.id, "in-progress")).json();
    expect(taken.data).toMatchObject({ status: "in-progress", handled_by: csrId, handled_by_name: "CSR Seed" });

    const resolved = await (await patch(inq.id, "resolved")).json();
    expect(resolved.data.status).toBe("resolved");
    expect(resolved.data.resolved_at).toBeTruthy();
    expect((await (await list("open")).json()).data).toHaveLength(0);
    expect((await (await list("resolved")).json()).data).toHaveLength(1);

    const reopened = await (await patch(inq.id, "in-progress")).json();
    expect(reopened.data.resolved_at).toBeNull();
  });

  it("rejects unknown statuses and ids", async () => {
    await submit(guestQuestion);
    h.session = { user: { id: csrId, role: "CSR" } };
    const [inq] = (await (await list()).json()).data;
    expect((await patch(inq.id, "deleted")).status).toBe(400);
    expect((await patch("00000000-0000-0000-0000-000000000000", "resolved")).status).toBe(404);
    expect((await patch("not-a-uuid", "resolved")).status).toBe(404);
  });
});

describe("live alerts check", () => {
  type Live = { cursor: string; items: Array<{ id: string; title: string; message: string; type: string }> };
  const live = async (since?: string): Promise<Response> =>
    liveRoute(new NextRequest(`http://localhost/api/notifications/live${since ? `?since=${encodeURIComponent(since)}` : ""}`));

  it("refuses guests", async () => {
    expect((await live()).status).toBe(401);
  });

  it("hands a new guest inquiry to the CSR on the next check, and only theirs", async () => {
    h.session = { user: { id: csrId, role: "CSR" } };
    const first = (await (await live()).json()) as Live;
    expect(first.cursor).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);

    h.session = null;
    await submit({ ...guestQuestion, kind: "problem", message: "Water heater stopped working" });

    h.session = { user: { id: csrId, role: "CSR" } };
    const next = (await (await live(first.cursor)).json()) as Live;
    expect(next.items).toHaveLength(1);
    expect(next.items[0]).toMatchObject({ title: "Guest reported a problem", type: "GuestInquiry" });
    expect(next.items[0].message).toContain("Water heater stopped working");

    h.session = { user: { id: cleanerId, role: "Cleaner" } };
    expect(((await (await live(first.cursor)).json()) as Live).items).toHaveLength(0);
  });

  it("ignores a malformed cursor instead of failing", async () => {
    h.session = { user: { id: csrId, role: "CSR" } };
    const res = await live("'; DROP TABLE notifications; --");
    expect(res.status).toBe(200);
  });
});
