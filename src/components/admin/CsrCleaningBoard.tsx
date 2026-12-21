"use client";

// CSR → Operations → Cleaning. A task-focused board: who is attending each
// turnover clean, a dropdown to assign or swap the cleaner, and approve / send
// back once the cleaner hands the room in. Built on the same endpoints as the
// Owner's CleaningOperationsSection (assign, approve/reject inspection, sync),
// so both portals act on exactly the same data and rules.

import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import {
  useGetCleaningTasksQuery,
  useAssignCleanerMutation,
  useApproveInspectionMutation,
  useRejectInspectionMutation,
  useSyncCleaningTasksMutation,
  type CleaningTask,
} from "@/redux/api/cleanersApi";
import { useGetEmployeesQuery } from "@/redux/api/employeeApi";
import { cleaningDueAt } from "@/lib/cleaning-schedule";
import {
  UserPlus, Clock, AlertCircle, CheckCircle2, RotateCcw, Sparkles, Users, UserX, Hourglass, BadgeCheck, X,
} from "lucide-react";

type Cleaner = { id: string; first_name: string; last_name: string; status?: string | null };
type Filter = "unassigned" | "todo" | "inspect" | "done" | "all";

const DONE = new Set(["ready", "cleaned", "inspected"]);

const STATUS: Record<string, { label: string; fg: string; bg: string; dot: string; hint: string }> = {
  pending:               { label: "Needs a cleaner",     fg: "#92400e", bg: "#fef3c7", dot: "#f59e0b", hint: "Nobody is attending this room yet — pick a cleaner." },
  assigned:              { label: "Assigned",            fg: "#1e40af", bg: "#dbeafe", dot: "#3b82f6", hint: "Cleaner assigned, not started yet." },
  "in-progress":         { label: "Cleaning now",        fg: "#8a6a2f", bg: "#F7F0E3", dot: "#B07848", hint: "The cleaner is in the room." },
  "awaiting-inspection": { label: "Check & approve",     fg: "#5b21b6", bg: "#ede9fe", dot: "#8b5cf6", hint: "The cleaner finished — check the photos and approve." },
  ready:                 { label: "Ready for guests",    fg: "#065f46", bg: "#d1fae5", dot: "#10b981", hint: "Approved. The room is ready." },
  cleaned:               { label: "Ready for guests",    fg: "#065f46", bg: "#d1fae5", dot: "#10b981", hint: "Approved. The room is ready." },
  inspected:             { label: "Ready for guests",    fg: "#065f46", bg: "#d1fae5", dot: "#10b981", hint: "Approved. The room is ready." },
};

const SERIF = "'Instrument Serif', Georgia, serif";
const fullName = (f?: string | null, l?: string | null) => `${f ?? ""} ${l ?? ""}`.trim();
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

function dayHeading(d: Date | null): string {
  if (!d) return "No date";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86400000);
  const date = d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  if (diff === 0) return `Today · ${date}`;
  if (diff === 1) return `Tomorrow · ${date}`;
  if (diff === -1) return `Yesterday · ${date}`;
  return date;
}

const errMsg = (err: unknown, fallback: string) => (err as { data?: { error?: string } })?.data?.error || fallback;

export default function CsrCleaningBoard() {
  const { data: tasks = [], isLoading, isError, refetch } = useGetCleaningTasksQuery(undefined, { pollingInterval: 30000, refetchOnFocus: true });
  const { data: cleanersRes, isError: cleanersFailed } = useGetEmployeesQuery({ role: "Cleaner" });
  const cleaners: Cleaner[] = useMemo(
    () => (((cleanersRes as { data?: Cleaner[] } | undefined)?.data) ?? []).filter((c) => (c.status ?? "active") === "active"),
    [cleanersRes],
  );
  const [sync, { isLoading: syncing }] = useSyncCleaningTasksMutation();
  // A clock for "Overdue" that ticks each minute (reading Date.now() during
  // render is impure, and would also go stale between polls).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);

  const [filter, setFilter] = useState<Filter>("todo");
  const [cleanerFilter, setCleanerFilter] = useState<string | null>(null);

  // Tasks for bookings that aren't confirmed yet (still pending) aren't real work.
  const live = useMemo(() => tasks.filter((t) => t.booking_status !== "pending"), [tasks]);

  const counts = {
    unassigned: live.filter((t) => !t.assigned_cleaner_id && !DONE.has(t.cleaning_status)).length,
    todo: live.filter((t) => !DONE.has(t.cleaning_status) && t.cleaning_status !== "awaiting-inspection").length,
    inspect: live.filter((t) => t.cleaning_status === "awaiting-inspection").length,
    done: live.filter((t) => DONE.has(t.cleaning_status)).length,
    all: live.length,
  };

  // The team strip: each active cleaner's open workload right now.
  const team = cleaners.map((c) => {
    const mine = live.filter((t) => t.assigned_cleaner_id === c.id && !DONE.has(t.cleaning_status));
    const current = mine.find((t) => t.cleaning_status === "in-progress");
    return { ...c, name: fullName(c.first_name, c.last_name) || "Cleaner", open: mine.length, current };
  }).sort((a, b) => a.open - b.open || a.name.localeCompare(b.name));

  const shown = live
    .filter((t) => {
      if (cleanerFilter && t.assigned_cleaner_id !== cleanerFilter) return false;
      switch (filter) {
        case "unassigned": return !t.assigned_cleaner_id && !DONE.has(t.cleaning_status);
        case "todo": return !DONE.has(t.cleaning_status) && t.cleaning_status !== "awaiting-inspection";
        case "inspect": return t.cleaning_status === "awaiting-inspection";
        case "done": return DONE.has(t.cleaning_status);
        default: return true;
      }
    })
    .map((t) => ({ t, due: cleaningDueAt(t) }))
    // Open work: soonest first. Finished work: most recent first.
    .sort((a, b) => {
      const av = a.due?.getTime() ?? Infinity, bv = b.due?.getTime() ?? Infinity;
      return filter === "done" || filter === "all" ? bv - av : av - bv;
    });

  // Group cards under a day heading.
  const groups: { label: string; items: typeof shown }[] = [];
  for (const row of shown) {
    const label = dayHeading(row.due);
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.items.push(row); else groups.push({ label, items: [row] });
  }

  const runAutoAssign = async () => {
    try {
      const r = await sync().unwrap();
      toast.success(r.assigned > 0 ? `Assigned ${r.assigned} room${r.assigned === 1 ? "" : "s"} automatically` : "No rooms could be auto-assigned — pick a cleaner by hand");
    } catch (err) { toast.error(errMsg(err, "Auto-assign failed")); }
  };

  const FILTERS: { id: Filter; label: string; Icon: React.ElementType; tone?: string }[] = [
    { id: "todo", label: "To clean", Icon: Sparkles },
    { id: "unassigned", label: "Needs a cleaner", Icon: UserX, tone: "#c2410c" },
    { id: "inspect", label: "Check & approve", Icon: BadgeCheck, tone: "#5b21b6" },
    { id: "done", label: "Ready", Icon: CheckCircle2 },
    { id: "all", label: "All", Icon: Clock },
  ];

  return (
    <div className="space-y-6">
      {/* ── Cleaning team ── */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
          <div>
            <h3 className="flex items-center gap-2" style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>
              <Users className="w-4 h-4" style={{ color: "#2f7d55" }} /> Cleaning team
            </h3>
            <p className="text-xs mt-1.5" style={{ color: "#8B6344" }}>Who&apos;s working and how many rooms each has. Click a cleaner to see only their rooms.</p>
          </div>
          {counts.unassigned > 0 && (
            <button type="button" onClick={runAutoAssign} disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ background: "#1f1b16" }}>
              <UserPlus className="w-4 h-4" />{syncing ? "Assigning…" : `Auto-assign ${counts.unassigned} room${counts.unassigned === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
        {cleanersFailed ? (
          <p className="text-sm" style={{ color: "#dc2626" }}>Couldn&apos;t load the cleaner list.</p>
        ) : team.length === 0 ? (
          <p className="text-sm border p-4" style={{ borderColor: "#ece5d4", color: "#8B6344" }}>No active cleaner accounts yet. The Owner can add one under Team.</p>
        ) : (
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))" }}>
            {team.map((c) => {
              const on = cleanerFilter === c.id;
              return (
                <button key={c.id} type="button" onClick={() => setCleanerFilter(on ? null : c.id)} aria-pressed={on}
                  className="flex items-center gap-3 p-3 text-left cursor-pointer transition-colors"
                  style={{ border: `1px solid ${on ? "#1f1b16" : "#ece5d4"}`, background: on ? "#faf7f1" : "#ffffff" }}>
                  <span className="grid place-items-center flex-shrink-0" style={{ width: 38, height: 38, borderRadius: "50%", background: c.current ? "#F7F0E3" : "#e9f2ec", color: c.current ? "#B07848" : "#2f7d55", fontFamily: SERIF, fontSize: 15 }}>
                    {initials(c.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold truncate" style={{ color: "#1f1b16" }}>{c.name}</span>
                    <span className="block text-xs truncate" style={{ color: c.current ? "#8a6a2f" : "#8a8276" }}>
                      {c.current ? `Cleaning now · ${c.current.booking_id}` : c.open === 0 ? "Free — no rooms" : `${c.open} room${c.open === 1 ? "" : "s"} to clean`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Filters ── */}
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(({ id, label, Icon, tone }) => {
          const on = filter === id;
          const n = counts[id];
          return (
            <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={on}
              className="inline-flex items-center gap-2 cursor-pointer"
              style={{ padding: "8px 14px", fontSize: 13, border: `1px solid ${on ? "#1f1b16" : "#e0d8c8"}`, background: on ? "#1f1b16" : "#ffffff", color: on ? "#faf7f1" : "#4a4034" }}>
              <Icon className="w-4 h-4" style={{ color: on ? "#faf7f1" : tone ?? "#8a8276" }} />
              {label}
              <span className="text-[11px] font-bold px-1.5 rounded-full" style={{ background: on ? "rgba(250,247,241,0.2)" : n > 0 && tone ? tone : "#f3eee2", color: on ? "#faf7f1" : n > 0 && tone ? "#ffffff" : "#6b6358", minWidth: 20, textAlign: "center" }}>{n}</span>
            </button>
          );
        })}
        {cleanerFilter && (
          <button type="button" onClick={() => setCleanerFilter(null)} className="inline-flex items-center gap-1.5 cursor-pointer text-xs px-3 py-2"
            style={{ background: "#e9f2ec", color: "#2f7d55" }}>
            Only {team.find((c) => c.id === cleanerFilter)?.name ?? "this cleaner"} <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* ── Rooms ── */}
      {isLoading ? (
        <p className="text-sm" style={{ color: "#8B6344" }}>Loading cleaning tasks…</p>
      ) : isError ? (
        <p role="alert" className="text-sm" style={{ color: "#92400e" }}>
          Couldn&apos;t load cleaning tasks. <button type="button" onClick={() => refetch()} className="underline cursor-pointer">Try again</button>
        </p>
      ) : groups.length === 0 ? (
        <div className="border p-10 text-center" style={{ borderColor: "#ece5d4" }}>
          <CheckCircle2 className="w-8 h-8 mx-auto mb-2" style={{ color: "#10b981" }} />
          <p className="text-sm font-semibold" style={{ color: "#1f1b16" }}>
            {filter === "unassigned" ? "Every room has a cleaner." : filter === "inspect" ? "Nothing waiting for your check." : filter === "todo" ? "No rooms to clean right now." : "Nothing here yet."}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.label}>
              <h4 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: g.label.startsWith("Today") ? "#c2410c" : "#8B6344" }}>{g.label}</h4>
              <div className="space-y-2">
                {g.items.map(({ t, due }) => <TaskCard key={t.cleaning_id} task={t} due={due} now={now} cleaners={cleaners} cleanersFailed={cleanersFailed} />)}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function TaskCard({ task, due, now, cleaners, cleanersFailed }: { task: CleaningTask; due: Date | null; now: number; cleaners: Cleaner[]; cleanersFailed: boolean }) {
  const [assign, { isLoading: assigning }] = useAssignCleanerMutation();
  const [approve, { isLoading: approving }] = useApproveInspectionMutation();
  const [reject, { isLoading: rejecting }] = useRejectInspectionMutation();
  const [sendBack, setSendBack] = useState(false);
  const [note, setNote] = useState("");

  const st = STATUS[task.cleaning_status] || STATUS.pending;
  const done = DONE.has(task.cleaning_status);
  const guest = fullName(task.guest_first_name, task.guest_last_name);
  const cleanerName = fullName(task.cleaner_first_name, task.cleaner_last_name);
  const currentId = task.assigned_cleaner_id ?? "";
  const currentMissing = !!currentId && !cleaners.some((c) => c.id === currentId);
  const overdue = !done && due && due.getTime() < now && task.cleaning_status !== "awaiting-inspection";
  const party = (Number(task.adults ?? 0) || 0) + (Number(task.children ?? 0) || 0);

  // What the assignee has done about it.
  const attendance = !currentId ? null
    : task.cleaning_status === "in-progress" ? { text: "Cleaning now", Icon: Sparkles, fg: "#8a6a2f" }
    : task.cleaning_status === "awaiting-inspection" ? { text: "Finished — waiting for you", Icon: BadgeCheck, fg: "#5b21b6" }
    : done ? { text: "Done", Icon: CheckCircle2, fg: "#065f46" }
    : task.accepted_at ? { text: "Accepted the job", Icon: CheckCircle2, fg: "#065f46" }
    : { text: "Hasn't accepted yet", Icon: Hourglass, fg: "#b45309" };

  const onAssign = async (cleanerId: string) => {
    if (!cleanerId || cleanerId === currentId) return;
    try { await assign({ taskId: task.cleaning_id, cleanerId }).unwrap(); toast.success("Cleaner assigned — they've been notified"); }
    catch (err) { toast.error(errMsg(err, "Could not assign cleaner")); }
  };
  const onApprove = async () => {
    try { await approve(task.cleaning_id).unwrap(); toast.success("Approved — room is ready for guests"); }
    catch (err) { toast.error(errMsg(err, "Could not approve")); }
  };
  const onSendBack = async () => {
    if (!note.trim()) { toast.error("Say what still needs fixing"); return; }
    try { await reject({ taskId: task.cleaning_id, note: note.trim() }).unwrap(); toast.success("Sent back to the cleaner"); setSendBack(false); setNote(""); }
    catch (err) { toast.error(errMsg(err, "Could not send back")); }
  };

  return (
    <div className="border" style={{ borderColor: !currentId && !done ? "#fdba74" : overdue ? "#fca5a5" : "#ece5d4", background: "#ffffff" }}>
      <div className="flex flex-col lg:flex-row lg:items-center gap-4 p-4">
        {/* Room + timing */}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full" style={{ background: st.bg, color: st.fg }}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: st.dot }} />{st.label}
            </span>
            {overdue && <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: "#fee2e2", color: "#991b1b" }}>Overdue</span>}
            {(task.open_issue_count ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: "#ffedd5", color: "#c2410c" }}>
                <AlertCircle className="w-3 h-3" />{task.open_issue_count} issue{task.open_issue_count === 1 ? "" : "s"} reported
              </span>
            )}
          </div>
          <p className="text-sm font-semibold truncate" style={{ color: "#1f1b16" }}>{task.haven} <span className="font-mono text-xs font-normal" style={{ color: "#8B6344" }}>· {task.booking_id}</span></p>
          <p className="text-xs mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5" style={{ color: "#8a8276" }}>
            <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />
              {due ? `Clean from ${due.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "Time not set"}
            </span>
            {guest && <span>after {guest} checks out</span>}
            {party > 0 && <span>{party} guest{party === 1 ? "" : "s"}</span>}
          </p>
          <p className="text-xs mt-1" style={{ color: "#a2957f" }}>{st.hint}</p>
        </div>

        {/* Who's attending */}
        <div className="lg:w-[260px] flex-shrink-0">
          <p className="text-[11px] uppercase tracking-wider mb-1" style={{ color: "#8B6344" }}>Cleaner attending</p>
          {done ? (
            <p className="text-sm font-medium" style={{ color: "#1f1b16" }}>{cleanerName || "—"}</p>
          ) : cleanersFailed ? (
            <p className="text-xs" style={{ color: "#dc2626" }}>Couldn&apos;t load cleaners</p>
          ) : (
            <label className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 flex-shrink-0" style={{ color: currentId ? "#2f7d55" : "#c2410c" }} />
              <select aria-label={`Cleaner for ${task.booking_id}`} value={currentId} disabled={assigning}
                onChange={(e) => onAssign(e.target.value)}
                className="flex-1 min-w-0 text-sm outline-none cursor-pointer disabled:opacity-50"
                style={{ border: `1px solid ${currentId ? "#d9d1c2" : "#fdba74"}`, background: currentId ? "#ffffff" : "#fff7ed", color: "#1f1b16", padding: "7px 8px" }}>
                {!currentId && <option value="">— Choose a cleaner —</option>}
                {currentMissing && <option value={currentId}>{cleanerName || "Former cleaner"} (inactive)</option>}
                {cleaners.map((c) => <option key={c.id} value={c.id}>{fullName(c.first_name, c.last_name)}</option>)}
              </select>
            </label>
          )}
          {attendance && (
            <p className="text-xs mt-1.5 inline-flex items-center gap-1" style={{ color: attendance.fg }}>
              <attendance.Icon className="w-3.5 h-3.5" />{attendance.text}
              {task.assignment_method === "automatic" && !done && <span style={{ color: "#a2957f" }}> · auto-assigned</span>}
            </p>
          )}
          {!currentId && task.unassigned_reason && !done && (
            <p className="text-xs mt-1.5" style={{ color: "#b45309" }}>{task.unassigned_reason}</p>
          )}
        </div>

        {/* Review step */}
        {task.cleaning_status === "awaiting-inspection" && !sendBack && (
          <div className="flex lg:flex-col gap-2 flex-shrink-0">
            <button type="button" onClick={onApprove} disabled={approving}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ background: "#059669" }}>
              <CheckCircle2 className="w-4 h-4" />{approving ? "Approving…" : "Approve"}
            </button>
            <button type="button" onClick={() => setSendBack(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium border cursor-pointer" style={{ borderColor: "#e0b8ad", color: "#9a4a3a" }}>
              <RotateCcw className="w-4 h-4" />Send back
            </button>
          </div>
        )}
      </div>

      {task.inspection_note && task.cleaning_status === "in-progress" && (
        <p className="px-4 pb-3 text-xs" style={{ color: "#9a4a3a" }}>Sent back: {task.inspection_note}</p>
      )}

      {sendBack && (
        <div className="border-t px-4 py-3 flex flex-col sm:flex-row gap-2" style={{ borderColor: "#ece5d4", background: "#FDF8F3" }}>
          <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
            onKeyDown={(e) => { if (e.key === "Enter") onSendBack(); if (e.key === "Escape") setSendBack(false); }}
            placeholder="What still needs fixing? e.g. Bathroom mirror has streaks"
            aria-label="What needs fixing"
            className="flex-1 border px-3 py-2 text-sm outline-none" style={{ borderColor: "#e0d8c8", background: "#ffffff" }} />
          <div className="flex gap-2">
            <button type="button" onClick={onSendBack} disabled={rejecting} className="px-3.5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ background: "#9a4a3a" }}>
              {rejecting ? "Sending…" : "Send back"}
            </button>
            <button type="button" onClick={() => { setSendBack(false); setNote(""); }} className="px-3.5 py-2 text-sm border cursor-pointer" style={{ borderColor: "#e0d8c8", color: "#6b6358" }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
