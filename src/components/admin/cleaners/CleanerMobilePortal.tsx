"use client";

// Cleaner portal — PHONE ONLY (owner spec, 2026-09-27).
//
// Rendered below 1024px by src/app/admin/cleaners/page.tsx. At lg and up that
// page renders CleanerDesktopPortal instead — the sidebar dashboard, unchanged.
// This is a redesign of the small-screen experience only; nothing here is meant
// to be seen on a desktop browser, so it makes no attempt to fill one.
//
// Cleaners work this screen one-handed, mid-shift, on a phone, so the portal is
// a three-tab app (Today / Messages / Help) with two full-screen flows pushed on
// top of it: a room's checklist and "report a problem". Everything is sized for
// a thumb — 64px primary buttons, 32px checkboxes, 17px body text — and the
// EN/TL switch on Today flips the entire interface, not just checklist wording.
//
// Where the desktop nav's sections live here:
//   Dashboard + Assignments  -> Today (next-room card, "Also today", "Coming up")
//   Cleaning Checklist       -> the room screen (its own full screen now)
//   Report an Issue          -> the "Problem?" flow (4 taps instead of 5 fields)
//   Notifications + Messages -> Messages ("From the office" list + the thread)
//   User Guide + Profile     -> Help ("How it works" + the account row)
//   My Schedule              -> "Coming up" on Today, from real future tasks
//
// The data layer is shared with the desktop portal: same RTK Query hooks, same
// routes, same mutations. Completing a room still only moves it to
// 'awaiting-inspection' — only an admin's approval can make it 'ready'.

import { useState, useEffect, useMemo, useRef } from "react";
import { signOut, useSession } from "next-auth/react";
import { confirmSignOut } from "@/components/SignOutConfirm";
import toast from "react-hot-toast";
import {
  Check, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Clock, MapPin, AlertTriangle, Camera, Play, Menu, X, User,
  Image as ImageIcon, Phone, ClipboardList, MessageSquare, LifeBuoy,
  Wrench, Droplet, Package, HelpCircle, LogOut, CheckCircle2, Users, Send, Bell,
} from "lucide-react";
import ImageThumb from "@/components/ImageThumb";
import { imageFileError } from "@/lib/validateImageFile";
import { useGetHavensQuery } from "@/redux/api/roomApi";
import { useSubmitReportMutation } from "@/redux/api/reportApi";
import {
  useGetNotificationsQuery,
  useUpdateNotificationsMutation,
  type Notification,
} from "@/redux/api/notificationsApi";
import {
  useGetStaffThreadsQuery,
  useGetStaffMessagesQuery,
  useSendStaffMessageMutation,
  useGetTeamChatSummaryQuery,
} from "@/redux/api/messagesApi";
import {
  useGetCleaningTasksQuery,
  useStartCleaningMutation,
  useDeclineCleaningMutation,
  useAcceptCleaningMutation,
  useCompleteCleaningMutation,
  isAccountDeactivatedError,
} from "@/redux/api/cleanersApi";
import { useAssignmentChecklist, gateErrorMessage } from "@/components/admin/cleaners/useAssignmentChecklist";
import { bookingRefFrom, sameBookingRef } from "@/components/admin/NotificationBell";
import RoomStockCleaner from "@/components/admin/cleaners/RoomStockCleaner";
import TeamChat from "@/components/admin/messages/TeamChat";
import { fileToCompressedFile } from "@/lib/compressImage";
import { useGetReportsQuery } from "@/redux/api/reportApi";
import GuideAssessment from "@/components/admin/cleaners/GuideAssessment";
import StaffAccountPanel from "@/components/admin/cleaners/StaffAccountPanel";
import { canStartCleaning, cleaningDueAt, isCurrentCleaning, stayKindFor, startOfManilaDay, type StayKind } from "@/lib/cleaning-schedule";
import { translateCategory, translateTask } from "@/lib/checklist-translations";
import {
  CLEANER_STRINGS,
  formatDateLine,
  formatDayLabel,
  type CleanerLanguage,
} from "@/lib/cleaner-portal-strings";

// ── Palette ──────────────────────────────────────────────────────────────────
// Warm-cream D'Lux tokens, same hex values the rest of the site uses; named
// here because this file sets colour inline everywhere (no Tailwind theme
// tokens exist for the portal's gold/cream ramp).
const C = {
  bg: "#FAF7F1",
  ink: "#1f1b16",
  card: "#ffffff",
  line: "#ece5d4",
  hair: "#F3EEE2",
  muted: "#6b6358",
  faint: "#8a8276",
  gold: "#d4a96a",
  goldInk: "#8a6a2f",
  cream: "#F7F0E3",
  creamLine: "#D4BFA0",
  green: "#059669",
  greenBg: "#d1fae5",
  greenInk: "#065f46",
  amberBg: "#fef3c7",
  amberInk: "#92400e",
  amberLine: "#f5d9a8",
  violetBg: "#ede9fe",
  violetInk: "#5b21b6",
  onDark: "#FAF7F1",
  onDarkSoft: "#E6CFA6",
  onDarkFaint: "#A89080",
};

const SERIF = "var(--font-instrument-serif), Georgia, serif";
const SANS = "var(--font-geist-sans), system-ui, sans-serif";

// Same pin/coords as the guest-facing /location page, so "Directions" opens the
// exact property rather than an approximation.
const PROPERTY_COORDS: [number, number] = [14.659186800125402, 121.02701538724116];
const PROPERTY_LABEL = "Tower 4, Grass Residences";
const DIRECTIONS_URL = `https://www.google.com/maps/dir/?api=1&destination=${PROPERTY_COORDS[0]},${PROPERTY_COORDS[1]}`;

// Office landline/mobile for the Call buttons. Unset means no number to dial,
// so those buttons are replaced by "Message the office" instead of dialling a
// placeholder that rings nobody.
const OFFICE_PHONE = process.env.NEXT_PUBLIC_OFFICE_PHONE?.trim() || "";

const LANG_KEY = "dlux-cleaner-lang";

// Height the floating tab bar occupies at the bottom of the screen (22px
// offset + 60px buttons + 16px padding) plus a small gap, so content pinned to
// the bottom — the Messages reply bar — sits above it instead of under it.
const TAB_BAR_CLEARANCE = 108;

type Screen = "home" | "room" | "done" | "problem" | "messages" | "team" | "notifications" | "help" | "account" | "stock";
type CleanStatus = "pending" | "in-progress" | "awaiting-inspection" | "ready";
type ProblemType = "broken" | "dirty" | "missing" | "other";

// Cleaner-facing status chips. "ready" only ever arrives from an admin's
// inspection approval; the cleaner can't set it.
const CHIPS: Record<CleanStatus, { bg: string; fg: string; label: keyof typeof CLEANER_STRINGS.en; Icon: typeof Check }> = {
  pending:                { bg: C.amberBg,  fg: C.amberInk,  label: "sPending",  Icon: Clock },
  "in-progress":          { bg: C.cream,    fg: C.goldInk,   label: "sProgress", Icon: Play },
  "awaiting-inspection":  { bg: C.violetBg, fg: C.violetInk, label: "sWaiting",  Icon: Send },
  ready:                  { bg: C.greenBg,  fg: C.greenInk,  label: "sReady",    Icon: Check },
};

// The four problem tiles, mapped onto what report_issue actually stores.
// issue_type is free text there (no CHECK), priority_level is constrained to
// Low/Medium/High/Urgent — a broken fixture blocks the next check-in, so it
// files as High; the rest are Medium and get triaged by the owner.
const PROBLEM_TYPES: Record<ProblemType, {
  icon: React.ElementType;
  label: keyof typeof CLEANER_STRINGS.en;
  issueType: string;
  priority: "Low" | "Medium" | "High" | "Urgent";
}> = {
  broken:  { icon: Wrench,     label: "tBroken",  issueType: "Broken / Not working", priority: "High" },
  dirty:   { icon: Droplet,    label: "tDirty",   issueType: "Stain or Damage",      priority: "Medium" },
  missing: { icon: Package,    label: "tMissing", issueType: "Missing Item",         priority: "Medium" },
  other:   { icon: HelpCircle, label: "tOther",   issueType: "General",              priority: "Medium" },
};

// ── Small date/time helpers ──────────────────────────────────────────────────
// Postgres dates arrive either as "YYYY-MM-DD" or as a full ISO string; both are
// the calendar day the booking actually ends, so read the day off the string
// rather than through Date's timezone shift.
function toLocalDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "14:00:00" -> "2:00 PM". Returns "" for anything unparseable. */
function formatTime(raw: string | null | undefined): string {
  if (!raw) return "";
  const m = /^(\d{1,2}):(\d{2})/.exec(String(raw));
  if (!m) return String(raw);
  const h = Number(m[1]);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

function normStatus(raw: string): CleanStatus {
  // 'cleaned'/'inspected' are the pre-workflow terminal statuses on old rows —
  // nothing left for the cleaner to do on either, same as 'ready'.
  if (raw === "ready" || raw === "cleaned" || raw === "inspected") return "ready";
  if (raw === "awaiting-inspection") return "awaiting-inspection";
  if (raw === "in-progress") return "in-progress";
  return "pending";
}

type Room = {
  id: string;
  name: string;
  bookingRef: string;
  havenId: string;
  bookingUuid: string;
  status: CleanStatus;
  checkoutTime: string;
  /** Local day the cleaning is due (the guest's checkout). */
  date: Date | null;
  /** Exact due time — cleaning can start from it. */
  dueAt: Date | null;
  /** Booking status — once the guest is checked out the room opens early. */
  bookingStatus: string | null;
  /** The cleaner pressed Accept on this room. */
  accepted: boolean;
  /** Guest first name only — no contact details reach the cleaner. */
  guestName: string;
  /** Party size, for towels/linens; null when the booking didn't record it. */
  adults: number | null;
  children: number;
  stay: { kind: StayKind; nights: number };
  note: string;
};

/** The fields canStartCleaning needs, from a Room. */
function roomSchedule(r: Room) {
  return { scheduled_for: r.dueAt?.toISOString() ?? null, booking_status: r.bookingStatus };
}

/** "Sep 29, 12:00 PM" — when a not-yet-startable room opens up. */
function formatDue(d: Date | null, lang: CleanerLanguage): string {
  if (!d) return "";
  // Philippine time, like the booking's own checkout time — not the phone's zone.
  return d.toLocaleString(lang === "tl" ? "en-PH" : "en-US", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

export default function CleanerMobilePortal() {
  const { data: session } = useSession();
  const me = session?.user as { id?: string; name?: string; email?: string } | undefined;
  const myId = me?.id ?? "";
  const firstName = (me?.name || "").trim().split(/\s+/)[0] || "there";

  const [lang, setLang] = useState<CleanerLanguage>("en");
  const t = CLEANER_STRINGS[lang];
  // Remember the language across shifts — a cleaner who works in Tagalog
  // shouldn't have to re-pick it every time the portal opens.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LANG_KEY);
      if (saved === "tl" || saved === "en") setLang(saved);
    } catch { /* private mode / blocked storage — English is fine */ }
  }, []);
  const pickLang = (next: CleanerLanguage) => {
    setLang(next);
    try { window.localStorage.setItem(LANG_KEY, next); } catch { /* ignore */ }
  };

  const [screen, setScreen] = useState<Screen>("home");
  const [activeId, setActiveId] = useState<string | null>(null);
  // The room's task list is long, so it starts hidden each time a room is
  // opened — the cleaner taps Show tasks. Holds the room whose list is showing.
  const [tasksShownFor, setTasksShownFor] = useState<string | null>(null);
  // Status filter on the Tasks page.
  const [taskFilter, setTaskFilter] = useState<"all" | CleanStatus>("all");
  // Which screen the problem flow was opened from, so Back returns there.
  const [problemFrom, setProblemFrom] = useState<Screen>("home");

  // ── Today's rooms ──────────────────────────────────────────────────────────
  // Polled so new assignments, reassignments, cancellations and inspection
  // feedback reach the phone without a manual refresh. The same interval the
  // desktop portal uses, so the two never drift more than one poll apart.
  const {
    data: tasksData,
    isLoading: tasksLoading,
    isError: tasksFailed,
    error: tasksError,
    refetch: refetchTasks,
  } = useGetCleaningTasksQuery(undefined, {
    pollingInterval: 30000,
    refetchOnMountOrArgChange: true,
  });
  const [startCleaningM] = useStartCleaningMutation();
  // "I'm not available" on a room not started yet — goes back to the office.
  const [declineM, { isLoading: declining }] = useDeclineCleaningMutation();
  const [acceptM, { isLoading: accepting }] = useAcceptCleaningMutation();
  const acceptRoom = async (id: string) => {
    try { await acceptM(id).unwrap(); toast.success(t.acceptedToast); }
    catch (err) { toast.error((err as { data?: { error?: string } })?.data?.error || "Could not accept"); }
  };
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const sendDecline = async (id: string) => {
    try {
      await declineM({ taskId: id, reason: declineReason.trim() || undefined }).unwrap();
      toast.success(t.declineSent);
      setDeclineFor(null); setDeclineReason("");
    } catch (err) {
      toast.error((err as { data?: { error?: string } })?.data?.error || "Could not send that");
    }
  };
  const [completeCleaningM] = useCompleteCleaningMutation();

  const { today, upcoming } = useMemo(() => {
    const now = new Date();
    const todayStart = startOfManilaDay(now).getTime();
    const rows = (tasksData ?? [])
      // The server already returns only this cleaner's own assignments; the
      // filter is belt-and-braces so a stale or admin-shaped response can never
      // put someone else's room on this phone. Unassigned work is Owner/CSR's
      // to place (they're notified), not whoever opens the portal first — the
      // desktop view applies exactly the same rule.
      .filter((r) => !!myId && String(r.assigned_cleaner_id ?? "") === myId)
      // Today and upcoming only, same rule as desktop.
      .filter((r) => isCurrentCleaning(r))
      .map<Room>((r) => {
        const dueAt = cleaningDueAt(r);
        return {
          id: String(r.cleaning_id ?? ""),
          name: String(r.haven ?? "—"),
          bookingRef: String(r.booking_id ?? "—"),
          havenId: r.haven_id ? String(r.haven_id) : "",
          bookingUuid: r.booking_uuid ? String(r.booking_uuid) : "",
          status: normStatus(String(r.cleaning_status ?? "pending")),
          checkoutTime: formatTime(r.check_out_time),
          // The Philippine day, same as admin's Cleaning Operations.
          date: dueAt ? startOfManilaDay(dueAt) : toLocalDate(r.check_out_date),
          dueAt,
          bookingStatus: r.booking_status ? String(r.booking_status) : null,
          accepted: !!r.accepted_at,
          guestName: String(r.guest_first_name ?? "").trim(),
          adults: r.adults == null ? null : Number(r.adults),
          children: Number(r.children ?? 0),
          stay: stayKindFor(r),
          note: r.inspection_note ? String(r.inspection_note) : "",
        };
      });

    const isOpen = (s: CleanStatus) => s === "pending" || s === "in-progress";
    // Today = rooms whose checkout is today, plus anything still unfinished from
    // an earlier day (a task must not disappear just because midnight passed).
    const todayRooms = rows.filter((r) => {
      const d = r.date ? startOfDay(r.date) : todayStart;
      return d <= todayStart && (d === todayStart || isOpen(r.status));
    });
    const future = rows
      .filter((r) => r.date && startOfDay(r.date) > todayStart)
      .sort((a, b) => startOfDay(a.date as Date) - startOfDay(b.date as Date))
      .slice(0, 6);
    // Unfinished first, then by checkout time, so the next thing to do is on top.
    todayRooms.sort((a, b) => {
      const rank = (s: CleanStatus) => (s === "in-progress" ? 0 : s === "pending" ? 1 : 2);
      return rank(a.status) - rank(b.status) || a.checkoutTime.localeCompare(b.checkoutTime);
    });
    return { today: todayRooms, upcoming: future };
  }, [tasksData, myId]);

  const next = today.find((r) => r.status === "pending" || r.status === "in-progress") ?? null;
  // Today's rooms and upcoming ones can both be opened (Coming up is tappable).
  const active = today.find((r) => r.id === activeId) ?? upcoming.find((r) => r.id === activeId) ?? null;

  // ── Active room's checklist ────────────────────────────────────────────────
  // Shared with the desktop portal: ticks, per-task photo proof, upload state
  // and the submission gate all come from one hook, so the two views agree on
  // exactly what's missing.
  const ck = useAssignmentChecklist(
    active && active.havenId && active.bookingUuid
      ? { havenId: active.havenId, bookingUuid: active.bookingUuid }
      : null
  );
  const categories = ck.checklist?.categories ?? [];
  // Done = ticked. Photos are one per category (the finished area) and are
  // counted separately in the bar at the bottom.
  const doneCount = ck.gate.doneTasks;
  const totalCount = ck.gate.totalTasks;
  const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;
  // Ticking and photographing are only open while the room is In Progress —
  // the server enforces the same; this just stops the phone offering it.
  const canEditChecklist = active?.status === "in-progress";

  // Every save can be the one that finishes the checklist — the server then
  // hands the room in, same as Done, and the phone moves to the done screen.
  const afterSave = (res: { ok: boolean; error?: string; autoCompleted?: boolean }, fallback: string) => {
    if (!res.ok) toast.error(res.error || fallback);
    else if (res.autoCompleted && active) {
      setFinishedName(active.name);
      setScreen("done");
    }
  };

  const toggleItem = async (taskId: string, completed: boolean) => {
    if (!canEditChecklist) return;
    afterSave(await ck.toggleTask(taskId, completed), "Could not save that task");
  };

  // One photo per category: the finished area.
  const pickAreaPhoto = (category: string) => {
    if (!canEditChecklist) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.capture = "environment";
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      afterSave(await ck.uploadPhoto(category, file), "Could not upload photo");
    };
    input.click();
  };

  // ── Start / finish a room ──────────────────────────────────────────────────
  // Opening a room starts it only once the guest has checked out. Before that
  // the room opens read-only with the time it becomes available — the server
  // would refuse the start anyway, and a failed start rolls back on screen.
  // Same rule as desktop: the task list shows once the room is started (or
  // being continued); a room that hasn't started has no list.
  const openRoom = async (room: Room) => {
    setActiveId(room.id);
    setScreen("room");
    if (room.status === "in-progress") setTasksShownFor(room.id);
    if (room.status === "pending" && canStartCleaning(roomSchedule(room))) {
      try { await startCleaningM(room.id).unwrap(); setTasksShownFor(room.id); }
      catch (err) { toast.error(gateErrorMessage(err, lang === "tl" ? "Hindi nasimulan" : "Could not start this room")); }
    }
  };

  const [finishing, setFinishing] = useState(false);
  // Held separately from `active` because completing a room can drop it out of
  // today's list on the next poll (an overdue task finished after midnight), and
  // the Done screen still needs the name it just sent for checking.
  const [finishedName, setFinishedName] = useState("");
  // One call: the complete route verifies the checklist (every task ticked,
  // every area photographed) and records it as submitted in the same step. If
  // it refuses, nothing is lost — ticks and photos were saved as they were
  // made — and the reason names the tasks still outstanding.
  const finishRoom = async () => {
    if (!active || !ck.gate.ok || finishing) return;
    setFinishing(true);
    setFinishedName(active.name);
    try {
      await completeCleaningM(active.id).unwrap();
      setScreen("done");
    } catch (err) {
      ck.refetch();
      toast.error(gateErrorMessage(err, lang === "tl" ? "Hindi naipadala" : "Could not send this for checking"));
    } finally {
      setFinishing(false);
    }
  };

  // ── Report a problem ───────────────────────────────────────────────────────
  const { data: havensData } = useGetHavensQuery({});
  const havenFallbackId = useMemo(() => {
    const rows = Array.isArray(havensData)
      ? (havensData as Record<string, unknown>[])
      : ((havensData as { data?: unknown } | undefined)?.data as Record<string, unknown>[] | undefined) ?? [];
    const first = rows[0];
    return first ? String(first.uuid_id || first.id || "") : "";
  }, [havensData]);
  const [submitReport, { isLoading: sendingProblem }] = useSubmitReportMutation();
  // "My reports" under the form — the server returns only this cleaner's own.
  const { data: myReportsRes } = useGetReportsQuery({}, { skip: screen !== "problem", pollingInterval: 60000 });
  const myReports = ((myReportsRes as { data?: { report_id: string; issue_type: string; specific_location: string; status: string; created_at: string }[] } | undefined)?.data ?? []).slice(0, 10);
  const [ptype, setPtype] = useState<ProblemType | null>(null);
  const [pnote, setPnote] = useState("");
  const [pphoto, setPphoto] = useState<File | null>(null);
  const [pphotoPreview, setPphotoPreview] = useState<string>("");
  const [psent, setPsent] = useState(false);

  const openProblem = () => {
    setProblemFrom(screen === "problem" ? problemFrom : screen);
    setPtype(null); setPnote(""); setPphoto(null); setPphotoPreview(""); setPsent(false);
    setScreen("problem");
  };
  const closeProblem = () => setScreen(problemFrom === "problem" ? "home" : problemFrom);

  const pickProblemPhoto = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.capture = "environment";
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const err = imageFileError(file);
      if (err) { toast.error(err); return; }
      setPphoto(file);
      setPphotoPreview(URL.createObjectURL(file));
    };
    input.click();
  };
  // Revoke the last object URL when it's replaced or the flow unmounts.
  const previewRef = useRef("");
  useEffect(() => {
    if (previewRef.current && previewRef.current !== pphotoPreview) URL.revokeObjectURL(previewRef.current);
    previewRef.current = pphotoPreview;
  }, [pphotoPreview]);

  const problemRoom = active ?? next ?? today[0] ?? null;
  const sendProblem = async () => {
    if (!ptype || sendingProblem) return;
    if (!myId) { toast.error("Session not ready — please sign in again"); return; }
    const spec = PROBLEM_TYPES[ptype];
    const havenId = problemRoom?.havenId || havenFallbackId;
    if (!havenId) { toast.error("No property to attach this report to"); return; }
    try {
      await submitReport({
        haven_id: havenId,
        issue_type: spec.issueType,
        priority_level: spec.priority,
        // report_issue requires a non-empty location; the room is the most
        // specific thing the cleaner has already told us.
        specific_location: problemRoom?.name || PROPERTY_LABEL,
        issue_description: pnote.trim() || CLEANER_STRINGS.en[spec.label] as string,
        user_id: myId,
        booking_cleaning_id: problemRoom?.id || undefined,
        // Shrunk on the phone first so the report sends quickly.
        images: pphoto ? [await fileToCompressedFile(pphoto).catch(() => pphoto)] : undefined,
      }).unwrap();
      setPsent(true);
    } catch {
      toast.error(lang === "tl" ? "Hindi naipadala ang report" : "Could not send that report");
    }
  };

  // ── Messages + office updates ──────────────────────────────────────────────
  const { data: notifRes } = useGetNotificationsQuery({}, { pollingInterval: 30000 });
  const [markNotificationsRead] = useUpdateNotificationsMutation();
  const notifications: Notification[] = notifRes ?? [];
  const unreadNotifs = notifications.filter((n) => !n.read).length;

  // Toast only notifications that arrive in a LATER poll — not everything
  // already unread when the portal opens.
  const seenRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!notifRes) return;
    if (seenRef.current === null) {
      seenRef.current = new Set(notifRes.map((n) => n.id));
      return;
    }
    const fresh = notifRes.filter((n) => !seenRef.current?.has(n.id));
    for (const n of fresh) {
      if (n.rawType === "cleaning_assignment") toast.success(n.title || "New room assigned", { icon: "🧹" });
      else if (n.rawType === "cleaning_rejected") toast.error(n.title || "A room was sent back", { icon: "⚠️" });
    }
    if (fresh.length) seenRef.current = new Set(notifRes.map((n) => n.id));
  }, [notifRes]);

  // The cleaner's one chat thread with the office — created on first load,
  // so the cleaner can write first instead of waiting for the office to.
  // Everyone in the office (Owner and CSR) sees it and can answer.
  const { data: staffThreads = [] } = useGetStaffThreadsQuery(undefined, { skip: !myId, pollingInterval: 30000 });
  const conversation = staffThreads.find((th) => th.cleaner_id === myId) ?? null;
  const conversationId = conversation?.conversation_id ?? "";
  // Fetched only while Messages is open: loading the thread marks the office's
  // messages read, which should happen when the cleaner actually looks.
  const { data: thread = [] } = useGetStaffMessagesQuery(conversationId, {
    skip: !conversationId || screen !== "messages",
    pollingInterval: 8000,
    refetchOnMountOrArgChange: true,
  });
  const [sendStaffMessageM, { isLoading: sendingMsg }] = useSendStaffMessageMutation();
  const [msgDraft, setMsgDraft] = useState("");
  const unreadMsgs = conversation?.unread_count ?? 0;
  // Team Chat (all cleaners + office) — unread count for the menu.
  const { data: teamSummary } = useGetTeamChatSummaryQuery(undefined, { skip: !myId, pollingInterval: 30000 });
  const teamUnread = teamSummary?.unread_count ?? 0;

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (screen === "messages") threadEndRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [screen, thread.length]);

  const openMessages = () => setScreen("messages");

  // Sender and name come from the session server-side; nothing to pass here.
  const sendQuick = async (text: string): Promise<boolean> => {
    const body = text.trim();
    if (!body || !myId) return false;
    try {
      await sendStaffMessageM({ conversation_id: conversationId || null, message_text: body }).unwrap();
      return true;
    } catch {
      toast.error(lang === "tl" ? "Hindi naipadala" : "Could not send that message");
      return false;
    }
  };
  const sendDraft = async () => {
    if (sendingMsg) return;
    if (await sendQuick(msgDraft)) setMsgDraft("");
  };

  const markAllNotificationsRead = () => {
    const ids = notifications.filter((n) => !n.read).map((n) => n.id);
    if (ids.length) markNotificationsRead({ notificationIds: ids, markAs: "read" }).catch(() => {});
  };
  // Tapping a notification marks it read and opens what it's about: an office
  // message opens the chat; a room notification opens that room (just opens it
  // — it never starts cleaning on its own). A room due on a later day can't be
  // opened yet, so Today shows it under Coming up with a note saying when.
  const openNotification = (n: Notification) => {
    readNotification(n);
    if (n.rawType === "staff_message") { setScreen("messages"); return; }
    if (n.rawType === "team_message") { setScreen("team"); return; }

    const ref = bookingRefFrom(n);
    const room = ref ? today.find((r) => sameBookingRef(r.bookingRef, ref)) : undefined;
    if (room) {
      setActiveId(room.id);
      setScreen("room");
      return;
    }
    const later = ref ? upcoming.find((r) => sameBookingRef(r.bookingRef, ref)) : undefined;
    if (later) {
      setScreen("home");
      const when = later.date ? formatDayLabel(later.date, new Date(), lang) : "";
      toast(lang === "tl" ? `${later.name} — ${when}. Nasa "Mga susunod".` : `${later.name} is on ${when}. See "Coming up".`, { icon: "📅" });
      return;
    }
    if (n.rawType?.startsWith("cleaning") || ref) {
      setScreen("home");
      if (ref) toast(lang === "tl" ? "Wala na sa listahan mo ang kwartong ito." : "That room isn't on your list any more.", { icon: "ℹ️" });
    }
  };

  const readNotification = (n: Notification) => {
    if (!n.read) markNotificationsRead({ notificationIds: [n.id], markAs: "read" }).catch(() => {});
  };

  // A poll can retire the open room out from under the room screen (it was
  // reassigned, or an admin approved it). Fall back to Today rather than render
  // a checklist with no room behind it.
  useEffect(() => {
    if (screen === "room" && activeId && !tasksLoading && !active) setScreen("home");
  }, [screen, activeId, active, tasksLoading]);

  // Side menu (replaces the floating bottom bar, owner 2026-10-22).
  const [menuOpen, setMenuOpen] = useState(false);
  // Help → "How do I…?": which question is open (one at a time).
  const [openGuide, setOpenGuide] = useState<number | null>(null);

  // ── Booking details on each card ──────────────────────────────────────────
  // Every card is the same property, so the name alone can't tell two jobs
  // apart — these lines can: which booking, what kind of stay, when the guest
  // leaves (with the date), and how many people to reset the room for.
  const stayText = (r: Room) =>
    r.stay.kind === "day" ? t.stayDay : r.stay.kind === "night" ? t.stayNight : t.stayOvernight(r.stay.nights);
  const guestText = (r: Room) =>
    [r.guestName ? t.guestOf(r.guestName) : null, r.adults != null ? t.guests(r.adults, r.children) : null]
      .filter(Boolean)
      .join(" · ");
  // "checked out" only once it's true — early Check Out or the time has passed.
  const outText = (r: Room) =>
    `${canStartCleaning(roomSchedule(r)) ? t.checkoutAt : t.checksOutAt} · ${formatDue(r.dueAt, lang)}`;

  // ── Shared bits ────────────────────────────────────────────────────────────
  const sectionLabel = (text: string): React.ReactElement => (
    <div style={{ fontSize: 14, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: C.goldInk, marginBottom: 10 }}>
      {text}
    </div>
  );

  const screenHeader =(onBack: () => void, right?: React.ReactNode) => (
    <div style={{
      position: "sticky", top: 0, zIndex: 20, display: "flex", alignItems: "center",
      justifyContent: "space-between", gap: 8, background: C.card, borderBottom: `1px solid ${C.line}`,
      padding: `calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px`,
    }}>
      <button type="button" onClick={onBack} style={{
        height: 48, padding: "0 14px 0 6px", border: 0, background: "transparent", display: "flex",
        alignItems: "center", gap: 4, font: `500 17px ${SANS}`, color: C.ink, cursor: "pointer",
      }}>
        <ChevronLeft className="w-6 h-6" strokeWidth={2.2} />{t.back}
      </button>
      {right}
    </div>
  );

  const problemButton = (
    <button type="button" onClick={openProblem} style={{
      height: 48, padding: "0 16px", border: `1px solid ${C.amberLine}`, background: C.amberBg,
      color: C.amberInk, borderRadius: 999, display: "flex", alignItems: "center", gap: 8,
      font: `600 16px ${SANS}`, cursor: "pointer",
    }}>
      <AlertTriangle className="w-5 h-5" strokeWidth={2} />{t.problem}
    </button>
  );

  return (
    <div className="dlx-root" style={{ minHeight: "100dvh", background: C.bg, fontFamily: SANS, color: C.ink, WebkitFontSmoothing: "antialiased" }}>
        {/* Motion (owner 2026-10-22: "not boring"). Short, gentle, and fully
            switched off for anyone who has asked their phone to reduce motion. */}
        <style>{`
          @keyframes dlxFadeUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
          @keyframes dlxFade { from { opacity: 0; } to { opacity: 1; } }
          @keyframes dlxSlideIn { from { transform: translateX(-100%); } to { transform: none; } }
          @keyframes dlxPop { 0% { transform: scale(.3); opacity: 0; } 60% { transform: scale(1.15); opacity: 1; } 100% { transform: scale(1); } }
          @keyframes dlxRing { from { box-shadow: 0 0 0 0 rgba(16,185,129,.45); } to { box-shadow: 0 0 0 26px rgba(16,185,129,0); } }
          .dlx-root .dlx-screen { animation: dlxFadeUp .34s cubic-bezier(.2,.8,.2,1) both; }
          .dlx-root .dlx-stagger > * { animation: dlxFadeUp .42s cubic-bezier(.2,.8,.2,1) both; }
          .dlx-root .dlx-stagger > *:nth-child(2) { animation-delay: .05s; }
          .dlx-root .dlx-stagger > *:nth-child(3) { animation-delay: .10s; }
          .dlx-root .dlx-stagger > *:nth-child(4) { animation-delay: .15s; }
          .dlx-root .dlx-stagger > *:nth-child(5) { animation-delay: .20s; }
          .dlx-root .dlx-stagger > *:nth-child(n+6) { animation-delay: .25s; }
          .dlx-root .dlx-overlay { animation: dlxFade .2s ease both; }
          .dlx-root .dlx-drawer { animation: dlxSlideIn .3s cubic-bezier(.2,.8,.2,1) both; }
          .dlx-root .dlx-pop { animation: dlxPop .35s cubic-bezier(.2,.8,.2,1) both; }
          .dlx-root .dlx-celebrate { animation: dlxPop .6s cubic-bezier(.2,.8,.2,1) both, dlxRing 1.2s ease-out .4s 2; }
          .dlx-root button { transition: transform .12s ease, background-color .2s ease, color .2s ease, box-shadow .2s ease; }
          .dlx-root button:not(:disabled):active { transform: scale(.97); }
          @media (prefers-reduced-motion: reduce) {
            .dlx-root *, .dlx-root *::before, .dlx-root *::after { animation: none !important; transition: none !important; }
          }
        `}</style>

      <div style={{ position: "relative", margin: "0 auto", width: "100%", maxWidth: 480, minHeight: "100dvh", display: "flex", flexDirection: "column", background: C.bg }}>

        {/* ═════════ TOP BAR (main screens) ═════════ */}
        {/* Messages and Notifications keep their own header with a back button. */}
        {(screen === "home" || screen === "stock" || screen === "help" || screen === "problem") && (
          <div style={{
            position: "sticky", top: 0, zIndex: 30, background: C.card, borderBottom: `1px solid ${C.line}`,
            padding: `calc(env(safe-area-inset-top, 0px) + 8px) 12px 8px`,
            display: "flex", alignItems: "center", gap: 10,
          }}>
            <button type="button" onClick={() => setMenuOpen(true)} aria-label={t.menu} style={{
              position: "relative", width: 48, height: 48, borderRadius: 12, border: `1px solid ${C.line}`,
              background: C.bg, color: C.ink, display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0,
            }}>
              <Menu className="w-6 h-6" strokeWidth={2} />
              {(unreadMsgs > 0 || teamUnread > 0) && (
                <span style={{ position: "absolute", top: 8, right: 8, width: 10, height: 10, borderRadius: "50%", background: C.gold, border: `2px solid ${C.bg}` }} />
              )}
            </button>
            <div style={{ fontSize: 19, fontWeight: 700, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {screen === "home" ? t.menu : screen === "stock" ? t.roomSupplies : screen === "problem" ? t.report : t.tabHelp}
            </div>
            {/* EN / TL — same place on every main screen. */}
            <div style={{ display: "flex", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 999, padding: 3, flexShrink: 0 }}>
              {(["en", "tl"] as CleanerLanguage[]).map((code) => (
                <button key={code} type="button" onClick={() => pickLang(code)} aria-pressed={lang === code} style={{
                  height: 44, minWidth: 48, padding: "0 12px", border: 0, borderRadius: 999,
                  font: `600 14px ${SANS}`, cursor: "pointer",
                  background: lang === code ? C.ink : "transparent",
                  color: lang === code ? C.onDark : C.muted,
                }}>{code.toUpperCase()}</button>
              ))}
            </div>
            <button type="button" onClick={() => setScreen("notifications")}
              aria-label={unreadNotifs > 0 ? `${t.notifications} (${unreadNotifs})` : t.notifications}
              style={{
                position: "relative", width: 46, height: 46, borderRadius: "50%", flexShrink: 0,
                background: C.bg, border: `1px solid ${C.line}`, color: C.ink,
                display: "grid", placeItems: "center", cursor: "pointer",
              }}>
              <Bell className="w-6 h-6" strokeWidth={2} />
              {unreadNotifs > 0 && (
                <span style={{
                  position: "absolute", top: -4, right: -4, minWidth: 22, height: 22, padding: "0 6px",
                  borderRadius: 999, background: C.gold, color: C.ink, border: `2px solid ${C.card}`,
                  fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center",
                }}>{unreadNotifs > 9 ? "9+" : unreadNotifs}</span>
              )}
            </button>
          </div>
        )}

        {/* ═════════ TODAY ═════════ */}
        {screen === "home" && (
          <div className="dlx-screen" style={{ flex: 1, padding: "20px 20px 40px" }}>
            {/* "My tasks" first — it's what this screen is for. A short hello
                and today's date sit under it. */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ fontFamily: SERIF, fontSize: 32, lineHeight: 1.05 }}>{t.myTasks}</div>
                {(today.length + upcoming.length) > 0 && (
                  <span style={{ minWidth: 30, height: 30, padding: "0 10px", borderRadius: 999, background: C.ink, color: C.onDark, fontSize: 15, fontWeight: 700, display: "grid", placeItems: "center" }}>
                    {today.length + upcoming.length}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 15, color: C.muted, marginTop: 6 }}>{t.hello} {firstName} · {formatDateLine(new Date(), lang)}</div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 8 }}>
                {today.length > 0 && (
                  <span style={{ padding: "3px 10px", borderRadius: 999, background: C.card, border: `1px solid ${C.line}`, fontSize: 14, fontWeight: 600 }}>
                    {t.todaySummary(today.length, today.filter((r) => r.status === "awaiting-inspection" || r.status === "ready").length)}
                  </span>
                )}
              </div>
            </div>

            {/* A failed poll is shown, never papered over: with no data at all the
                page says it couldn't load (not "no rooms today"); with stale data
                it keeps showing it under a retry banner. */}
            {tasksFailed && (
              <div role="alert" style={{
                background: C.amberBg, color: C.amberInk, border: `1px solid ${C.amberLine}`,
                borderRadius: 16, padding: "14px 16px", marginBottom: 18,
                display: "flex", alignItems: "center", gap: 12, fontSize: 16, lineHeight: 1.35,
              }}>
                <AlertTriangle className="w-6 h-6 flex-shrink-0" strokeWidth={2} />
                {isAccountDeactivatedError(tasksError) ? (<>
                  <span style={{ flex: 1 }}>{t.accountDeactivated}</span>
                  <button type="button" onClick={() => signOut({ callbackUrl: "/admin/login" })} style={{
                    height: 44, padding: "0 14px", border: 0, borderRadius: 10, background: C.amberInk,
                    color: "#fff", font: `600 15px ${SANS}`, cursor: "pointer", flexShrink: 0,
                  }}>{t.signOut}</button>
                </>) : (<>
                  <span style={{ flex: 1 }}>{t.loadFailed}</span>
                  <button type="button" onClick={() => refetchTasks()} style={{
                    height: 44, padding: "0 14px", border: 0, borderRadius: 10, background: C.amberInk,
                    color: "#fff", font: `600 15px ${SANS}`, cursor: "pointer", flexShrink: 0,
                  }}>{t.retry}</button>
                </>)}
              </div>
            )}

            {/* ── Tasks: every room assigned to you, grouped by day ── */}
            {(() => {
              const all = [...today, ...upcoming];
              const counts = all.reduce<Record<string, number>>((m, r) => { m[r.status] = (m[r.status] ?? 0) + 1; return m; }, {});
              const shown = taskFilter === "all" ? all : all.filter((r) => r.status === taskFilter);
              const todayKey = startOfManilaDay(new Date()).getTime();
              const groups: { label: string; rooms: Room[] }[] = [];
              for (const r of shown) {
                const isToday = !r.date || startOfManilaDay(r.date as Date).getTime() <= todayKey;
                const label = isToday ? t.tabToday : formatDayLabel(r.date as Date, startOfManilaDay(new Date()), lang);
                const last = groups[groups.length - 1];
                if (last && last.label === label) last.rooms.push(r);
                else groups.push({ label, rooms: [r] });
              }
              const chipsOrder: CleanStatus[] = ["in-progress", "pending", "awaiting-inspection", "ready"];
              return (<>

                {/* Status filter — every status as a tile, all in view at once.
                    Tap a tile to show only that status; tap it again (or
                    "Show all") to see everything. */}
                {all.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                      {chipsOrder.map((k) => {
                        const on = taskFilter === k;
                        const chip = CHIPS[k];
                        const n = counts[k] ?? 0;
                        return (
                          <button key={k} type="button" aria-pressed={on} onClick={() => setTaskFilter(on ? "all" : k)} style={{
                            minHeight: 64, padding: "10px 12px", borderRadius: 14, cursor: "pointer", textAlign: "left",
                            border: `1.5px solid ${on ? chip.fg : C.line}`, background: on ? chip.bg : C.card,
                            display: "flex", alignItems: "center", gap: 10, fontFamily: SANS,
                            opacity: n === 0 && !on ? 0.6 : 1, transition: "background .15s, border-color .15s",
                          }}>
                            <span style={{ width: 34, height: 34, borderRadius: 10, background: chip.bg, color: chip.fg, display: "grid", placeItems: "center", flexShrink: 0 }}>
                              <chip.Icon className="w-[18px] h-[18px]" strokeWidth={2.5} />
                            </span>
                            <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 700, lineHeight: 1.25, color: on ? chip.fg : C.ink }}>
                              {t[chip.label] as string}
                            </span>
                            <span style={{ fontSize: 22, fontWeight: 700, lineHeight: 1, color: chip.fg, flexShrink: 0 }}>{n}</span>
                          </button>
                        );
                      })}
                    </div>
                    {taskFilter !== "all" && (
                      <button type="button" onClick={() => setTaskFilter("all")} style={{
                        marginTop: 10, width: "100%", height: 44, borderRadius: 12, border: `1px solid ${C.line}`,
                        background: C.bg, color: C.ink, font: `600 15px ${SANS}`, cursor: "pointer",
                      }}>
                        {t.showAll(all.length)}
                      </button>
                    )}
                  </div>
                )}

                {tasksLoading ? (
                  <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: "22px 18px", fontSize: 17, color: C.muted }}>{t.loading}</div>
                ) : tasksFailed && !tasksData ? null : all.length === 0 ? (
                  <div style={{ background: C.greenBg, color: C.greenInk, borderRadius: 20, padding: "26px 20px", display: "flex", alignItems: "center", gap: 14 }}>
                    <CheckCircle2 className="w-10 h-10 flex-shrink-0" strokeWidth={2} style={{ color: C.green }} />
                    <div style={{ fontSize: 19, fontWeight: 600, lineHeight: 1.3 }}>{t.noRoomsToday}</div>
                  </div>
                ) : shown.length === 0 ? (
                  <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: "18px", fontSize: 16, color: C.muted }}>{t.nothingHere}</div>
                ) : groups.map((g) => (
                  <div key={g.label} style={{ marginBottom: 22 }}>
                    {sectionLabel(g.label)}
                    <div className="dlx-stagger" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      {g.rooms.map((r) => {
                        const chip = CHIPS[r.status];
                        const locked = r.status === "pending" && !canStartCleaning(roomSchedule(r));
                        const action = r.status === "in-progress"
                          ? { label: r.note ? t.fixCont : t.cont, primary: true }
                          : r.status === "pending"
                            ? (locked ? { label: r.dueAt ? t.startFrom(formatDue(r.dueAt, lang)) : t.preview, primary: false } : { label: t.start, primary: true })
                            : { label: t.viewRoom, primary: false };
                        return (
                          <div key={r.id} style={{
                            background: C.card, border: `1px solid ${C.line}`,
                            borderRadius: 16, padding: 16, overflow: "hidden",
                          }}>
                            {/* Status first: a full-width strip in the status colour. */}
                            <div style={{
                              margin: "-16px -16px 14px", padding: "10px 16px", background: chip.bg, color: chip.fg,
                              borderBottom: `1px solid ${C.line}`, display: "flex", alignItems: "center", gap: 8,
                              fontSize: 15, fontWeight: 700,
                            }}>
                              <span style={{ width: 26, height: 26, borderRadius: 8, background: chip.fg, color: "#fff", display: "grid", placeItems: "center", flexShrink: 0 }}>
                                <chip.Icon className="w-4 h-4" strokeWidth={2.5} />
                              </span>
                              {t[chip.label] as string}
                            </div>
                            <div style={{ fontSize: 19, fontWeight: 700, lineHeight: 1.25, overflowWrap: "anywhere" }}>{r.name}</div>
                            <div style={{ fontSize: 14, color: C.muted, marginTop: 3, overflowWrap: "anywhere" }}>{r.bookingRef} · {stayText(r)}</div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12, fontSize: 16, color: C.ink }}>
                              {r.dueAt && (
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <Clock className="w-5 h-5 flex-shrink-0" strokeWidth={2} style={{ color: C.goldInk }} />
                                  <span>{outText(r)}</span>
                                </div>
                              )}
                              {guestText(r) && (
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <Users className="w-5 h-5 flex-shrink-0" strokeWidth={2} style={{ color: C.goldInk }} />
                                  <span>{guestText(r)}</span>
                                </div>
                              )}
                            </div>
                            {r.note && r.status === "in-progress" && (
                              <div style={{ marginTop: 12, background: C.violetBg, color: C.violetInk, borderRadius: 12, padding: "10px 12px", fontSize: 15, lineHeight: 1.4 }}>
                                <div style={{ fontWeight: 700 }}>{t.sentBack}</div>
                                <div>{r.note}</div>
                              </div>
                            )}
                            {r.status === "pending" && !r.accepted ? (<>
                              <div style={{ marginTop: 14, padding: "10px 12px", borderRadius: 12, background: C.greenBg, color: C.greenInk, fontSize: 15, fontWeight: 600 }}>
                                {t.newRoomHint}
                              </div>
                              <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
                                <button type="button" disabled={accepting} onClick={() => acceptRoom(r.id)} style={{
                                  flex: 2, minWidth: 0, height: 56, borderRadius: 14, border: 0, background: C.green, color: "#fff",
                                  font: `700 18px ${SANS}`, cursor: "pointer", display: "flex", alignItems: "center",
                                  justifyContent: "center", gap: 8, opacity: accepting ? 0.7 : 1,
                                }}>
                                  <Check className="w-5 h-5" strokeWidth={3} />{t.accept}
                                </button>
                                <button type="button" onClick={() => { setDeclineFor(declineFor === r.id ? null : r.id); setDeclineReason(""); }} style={{
                                  flex: 1, minWidth: 0, height: 56, borderRadius: 14, border: "1.5px solid #fecaca",
                                  background: declineFor === r.id ? "#fef2f2" : "#fff", color: "#991b1b",
                                  font: `700 17px ${SANS}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                                }}>
                                  <X className="w-5 h-5" strokeWidth={3} />{t.reject}
                                </button>
                              </div>
                            </>) : (
                            <button type="button" onClick={() => openRoom(r)} style={{
                              marginTop: 14, width: "100%", minHeight: action.primary ? 56 : 50, padding: "10px 16px", borderRadius: 14,
                              border: action.primary ? 0 : `1px solid ${C.creamLine}`,
                              background: action.primary ? C.ink : C.bg, color: action.primary ? C.onDark : C.goldInk,
                              font: `700 ${action.primary ? 18 : 16}px ${SANS}`, cursor: "pointer", lineHeight: 1.3,
                              display: "flex", alignItems: "center", justifyContent: "center", gap: 8, textAlign: "center",
                            }}>
                              {locked && <Clock className="w-5 h-5 flex-shrink-0" strokeWidth={2} />}
                              <span>{action.label}</span>
                              {!locked && <ChevronRight className="w-5 h-5 flex-shrink-0" strokeWidth={2.5} />}
                            </button>
                            )}
                            {/* Accepted, but plans changed — a quiet way to back out. */}
                            {r.status === "pending" && r.accepted && declineFor !== r.id && (
                              <button type="button" onClick={() => { setDeclineFor(r.id); setDeclineReason(""); }} style={{
                                marginTop: 8, width: "100%", height: 40, border: 0, background: "transparent",
                                color: "#991b1b", font: `600 14px ${SANS}`, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3,
                              }}>{t.cantMakeIt}</button>
                            )}
                            {r.status === "pending" && declineFor === r.id && (
                              <div className="dlx-screen" style={{ marginTop: 12, padding: 14, borderRadius: 14, background: "#fef2f2", border: "1px solid #fecaca" }}>
                                <div style={{ fontSize: 16, fontWeight: 700, color: "#991b1b" }}>{t.declineTitle}</div>
                                <div style={{ fontSize: 14, color: "#7f1d1d", marginTop: 2, lineHeight: 1.4 }}>{t.declineBody}</div>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                                  {t.declineReasons.map((why) => (
                                    <button key={why} type="button" onClick={() => setDeclineReason(why)} style={{
                                      height: 40, padding: "0 12px", borderRadius: 999, cursor: "pointer", font: `600 14px ${SANS}`,
                                      border: `1px solid ${declineReason === why ? "#991b1b" : "#fecaca"}`,
                                      background: declineReason === why ? "#991b1b" : "#fff", color: declineReason === why ? "#fff" : "#991b1b",
                                    }}>{why}</button>
                                  ))}
                                </div>
                                <input value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} placeholder={t.declineOther} style={{
                                  marginTop: 10, width: "100%", boxSizing: "border-box", height: 46, borderRadius: 12,
                                  border: "1px solid #fecaca", padding: "0 12px", font: `400 15px ${SANS}`, background: "#fff",
                                }} />
                                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                                  <button type="button" onClick={() => setDeclineFor(null)} style={{
                                    flex: 1, height: 48, borderRadius: 12, border: `1px solid ${C.line}`, background: "#fff",
                                    color: C.ink, font: `600 15px ${SANS}`, cursor: "pointer",
                                  }}>{t.cancel}</button>
                                  <button type="button" disabled={declining} onClick={() => sendDecline(r.id)} style={{
                                    flex: 2, height: 48, borderRadius: 12, border: 0, background: "#991b1b",
                                    color: "#fff", font: `700 15px ${SANS}`, cursor: "pointer", opacity: declining ? 0.7 : 1,
                                  }}>{declining ? t.sending : t.declineSend}</button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Room supplies — below the rooms, one tap away. */}
                <button type="button" onClick={() => setScreen("stock")} style={{
                  width: "100%", marginBottom: 16, marginTop: 4, padding: "14px 16px", borderRadius: 16,
                  border: `1px solid ${C.creamLine}`, background: C.cream, color: C.ink, cursor: "pointer",
                  display: "flex", alignItems: "center", gap: 14, textAlign: "left", font: `400 16px ${SANS}`,
                }}>
                  <span style={{ width: 46, height: 46, borderRadius: 12, background: C.gold, display: "grid", placeItems: "center", flexShrink: 0 }}>
                    <Package className="w-6 h-6" strokeWidth={2} style={{ color: C.ink }} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 17, fontWeight: 700 }}>{t.suppliesCardTitle}</span>
                    <span style={{ display: "block", fontSize: 14, color: C.muted, marginTop: 2 }}>{t.suppliesCardBody}</span>
                  </span>
                  <ChevronRight className="w-5 h-5 flex-shrink-0" style={{ color: C.goldInk }} />
                </button>

                {/* Property location, once for the whole list. */}
                {all.length > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 15, color: C.muted, marginTop: 4 }}>
                    <MapPin className="w-5 h-5 flex-shrink-0" strokeWidth={2} style={{ color: C.goldInk }} />
                    <span style={{ flex: 1, minWidth: 0 }}>{PROPERTY_LABEL}</span>
                    <a href={DIRECTIONS_URL} target="_blank" rel="noopener noreferrer" style={{ color: C.goldInk, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>{t.directions}</a>
                  </div>
                )}
              </>);
            })()}
          </div>
        )}

        {/* ═════════ ROOM / CHECKLIST ═════════ */}
        {screen === "room" && (
          <>
            {screenHeader(() => setScreen("home"), problemButton)}
            <div className="dlx-screen" style={{ flex: 1, padding: "20px 16px 120px" }}>
              <div style={{ fontFamily: SERIF, fontSize: 28, lineHeight: 1.15 }}>{active?.name ?? "—"}</div>
              {active && (() => {
                const chip = CHIPS[active.status];
                return (
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 8 }}>
                    <span style={{ padding: "4px 10px", borderRadius: 999, fontSize: 13, fontWeight: 700, background: chip.bg, color: chip.fg, display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <chip.Icon className="w-3.5 h-3.5" strokeWidth={2.5} />{t[chip.label] as string}
                    </span>
                    <span style={{ fontSize: 14, color: C.muted }}>{active.bookingRef} · {stayText(active)}</span>
                  </div>
                );
              })()}
              {active && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12, fontSize: 16 }}>
                  {active.dueAt && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Clock className="w-5 h-5 flex-shrink-0" strokeWidth={2} style={{ color: C.goldInk }} />{outText(active)}
                    </div>
                  )}
                  {guestText(active) && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Users className="w-5 h-5 flex-shrink-0" strokeWidth={2} style={{ color: C.goldInk }} />{guestText(active)}
                    </div>
                  )}
                </div>
              )}

              {active?.note && active.status === "in-progress" && (
                <div style={{ marginTop: 14, background: C.violetBg, color: C.violetInk, borderRadius: 12, padding: "12px 14px", fontSize: 16, lineHeight: 1.4 }}>
                  <div style={{ fontWeight: 700 }}>{t.sentBack}</div>
                  <div>{active.note}</div>
                </div>
              )}

              {active?.status === "pending" && !active.accepted && (
                <div style={{ marginTop: 16, background: C.greenBg, color: C.greenInk, borderRadius: 14, padding: 14 }}>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>{t.newRoomHint}</div>
                  <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                    <button type="button" disabled={accepting} onClick={() => acceptRoom(active.id)} style={{
                      flex: 2, minWidth: 0, height: 56, borderRadius: 14, border: 0, background: C.green, color: "#fff",
                      font: `700 18px ${SANS}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                      opacity: accepting ? 0.7 : 1,
                    }}><Check className="w-5 h-5" strokeWidth={3} />{t.accept}</button>
                    <button type="button" onClick={() => { setDeclineFor(active.id); setDeclineReason(""); setScreen("home"); }} style={{
                      flex: 1, minWidth: 0, height: 56, borderRadius: 14, border: "1.5px solid #fecaca", background: "#fff", color: "#991b1b",
                      font: `700 18px ${SANS}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                    }}><X className="w-5 h-5" strokeWidth={3} />{t.reject}</button>
                  </div>
                </div>
              )}
              {active?.status === "pending" && active.accepted && (() => {
                const canStart = canStartCleaning(roomSchedule(active));
                return (
                  <div style={{ marginTop: 14, background: C.amberBg, color: C.amberInk, borderRadius: 12, padding: "12px 14px", fontSize: 16, lineHeight: 1.4 }}>
                    {active.dueAt && !canStart ? t.opensAt(formatDue(active.dueAt, lang)) : t.notStarted}
                    {/* Start right here once the room is open — no need to go
                        back and reopen it. */}
                    {canStart && (
                      <button type="button"
                        onClick={async () => {
                          try { await startCleaningM(active.id).unwrap(); setTasksShownFor(active.id); }
                          catch (err) { toast.error(gateErrorMessage(err, lang === "tl" ? "Hindi nasimulan" : "Could not start this room")); }
                        }}
                        style={{
                          marginTop: 12, width: "100%", height: 56, border: 0, borderRadius: 14, background: C.ink,
                          color: C.onDark, font: `700 18px ${SANS}`, cursor: "pointer",
                          display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                        }}>
                        {t.start}<ChevronRight className="w-5 h-5" strokeWidth={2.5} />
                      </button>
                    )}
                  </div>
                );
              })()}
              {active?.status === "awaiting-inspection" && (
                <div style={{ marginTop: 14, background: C.violetBg, color: C.violetInk, borderRadius: 12, padding: "12px 14px", fontSize: 16, lineHeight: 1.4 }}>
                  {t.lockedWaiting}
                </div>
              )}

              {active?.status !== "pending" && (
              <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: 16, marginTop: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: C.goldInk }}>{t.stepsTitle}</span>
                  <span style={{ fontSize: 16, color: C.goldInk, fontWeight: 600 }}>{pct}%</span>
                </div>
                <div style={{ height: 10, background: C.line, borderRadius: 99, overflow: "hidden", marginTop: 10 }}>
                  <div style={{ height: "100%", width: `${pct}%`, background: C.gold, borderRadius: 99, transition: "width .3s" }} />
                </div>
                {/* The whole job in three steps, each with its own live count, so
                    the cleaner always knows what's left and what happens next. */}
                {(() => {
                  const areas = ck.gate.categories.length;
                  const photographed = areas - ck.gate.missingPhotos.length;
                  const sent = active?.status === "awaiting-inspection" || active?.status === "ready";
                  const steps = [
                    { label: t.stepTick, count: `${doneCount}/${totalCount}`, done: totalCount > 0 && doneCount === totalCount, hint: null as string | null },
                    { label: t.stepPhoto, count: `${photographed}/${areas}`, done: areas > 0 && photographed === areas, hint: null },
                    { label: t.stepSend, count: "", done: sent, hint: sent ? null : t.stepSendHint },
                  ];
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
                      {steps.map((st, i) => (
                        <div key={i} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <span style={{
                            width: 34, height: 34, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center",
                            background: st.done ? C.green : C.bg, border: `2px solid ${st.done ? C.green : C.creamLine}`,
                            color: st.done ? "#fff" : C.goldInk, font: `700 16px ${SANS}`,
                          }}>
                            {st.done ? <Check className="w-[18px] h-[18px]" strokeWidth={3} /> : i + 1}
                          </span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: "block", fontSize: 17, fontWeight: 600, color: st.done ? C.faint : C.ink, textDecoration: st.done ? "line-through" : "none" }}>{st.label}</span>
                            {st.hint && <span style={{ display: "block", fontSize: 14, color: C.muted, marginTop: 1 }}>{st.hint}</span>}
                          </span>
                          {st.count && <span style={{ fontSize: 17, fontWeight: 700, color: st.done ? C.green : C.ink, flexShrink: 0 }}>{st.count}</span>}
                        </div>
                      ))}
                    </div>
                  );
                })()}
                {(() => {
                  const shown = !!active && tasksShownFor === active.id;
                  return (
                    <button type="button" aria-expanded={shown}
                      onClick={() => setTasksShownFor(shown ? null : active?.id ?? null)}
                      style={{
                        marginTop: 14, width: "100%", height: 56, borderRadius: 14,
                        border: `1px solid ${C.creamLine}`, background: shown ? C.card : C.bg, color: C.ink,
                        font: `700 17px ${SANS}`, cursor: "pointer", display: "flex",
                        alignItems: "center", justifyContent: "center", gap: 8,
                      }}>
                      {shown ? <ChevronUp className="w-5 h-5" strokeWidth={2.5} /> : <ChevronDown className="w-5 h-5" strokeWidth={2.5} />}
                      {shown ? t.hideTasks : t.showTasks}
                    </button>
                  );
                })()}
              </div>
              )}

              {!(active && active.status !== "pending" && tasksShownFor === active.id) ? null : categories.length === 0 ? (
                ck.loadError ? (
                  <div role="alert" style={{ marginTop: 22, display: "flex", alignItems: "center", gap: 12, fontSize: 16, color: C.amberInk }}>
                    <span style={{ flex: 1 }}>{t.checklistFailed}</span>
                    <button type="button" onClick={() => ck.refetch()} style={{
                      height: 44, padding: "0 14px", border: 0, borderRadius: 10, background: C.amberInk,
                      color: "#fff", font: `600 15px ${SANS}`, cursor: "pointer",
                    }}>{t.retry}</button>
                  </div>
                ) : (
                  <div style={{ marginTop: 22, fontSize: 16, color: C.muted }}>
                    {ck.isLoading || ck.isFetching ? t.loadingChecklist : t.noChecklist}
                  </div>
                )
              ) : categories.map((cat) => {
                const catDone = cat.tasks.filter((x) => ck.isDone(x.id)).length;
                const photo = ck.photoFor(cat.category);
                const upload = ck.uploadStateFor(cat.category);
                const uploadError = ck.uploadErrorFor(cat.category);
                return (
                  <div key={cat.category} style={{ marginTop: 22 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "0 4px 8px" }}>
                      <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: C.goldInk }}>
                        {translateCategory(cat.category, lang)}
                      </span>
                      <span style={{ fontSize: 15, color: C.muted }}>{catDone}/{cat.tasks.length}</span>
                    </div>
                    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, overflow: "hidden" }}>
                      {cat.tasks.map((item, i) => {
                        // A plain checklist: tap the row to tick or untick it.
                        const done = ck.isDone(item.id);
                        return (
                          <button key={item.id} type="button" onClick={() => toggleItem(item.id, item.completed)}
                            disabled={!canEditChecklist}
                            aria-pressed={done}
                            style={{
                              width: "100%", minHeight: 64, padding: "12px 14px",
                              borderTop: i ? `1px solid ${C.hair}` : 0, borderRight: 0, borderBottom: 0, borderLeft: 0,
                              background: done ? "#FBFAF6" : C.card, display: "flex", alignItems: "center", gap: 14,
                              textAlign: "left", cursor: canEditChecklist ? "pointer" : "default", fontFamily: SANS,
                            }}>
                            <span style={{
                              width: 32, height: 32, borderRadius: 8,
                              border: `2px solid ${done ? C.green : C.creamLine}`,
                              background: done ? C.green : C.card,
                              display: "grid", placeItems: "center", flexShrink: 0,
                              opacity: canEditChecklist || done ? 1 : 0.5,
                            }}>
                              {done && <Check className="w-[18px] h-[18px] dlx-pop" strokeWidth={3} style={{ color: "#fff" }} />}
                            </span>
                            <span style={{ fontSize: 17, lineHeight: 1.35, color: done ? C.faint : C.ink, textDecoration: done ? "line-through" : "none" }}>
                              {translateTask(item.task, lang)}
                            </span>
                          </button>
                        );
                      })}
                      {/* One photo for the whole area, once it's finished. */}
                      <div style={{ borderTop: `1px solid ${C.line}`, background: C.bg }}>
                        <button type="button" disabled={!canEditChecklist || upload === "uploading"}
                          onClick={() => pickAreaPhoto(cat.category)}
                          aria-label={`${translateCategory(cat.category, lang)} — ${photo ? t.replacePhoto : t.areaPhoto}`}
                          style={{
                            width: "100%", minHeight: 64, padding: "10px 14px", border: 0, background: "transparent",
                            display: "flex", alignItems: "center", gap: 12, textAlign: "left", fontFamily: SANS,
                            cursor: canEditChecklist ? "pointer" : "default", opacity: upload === "uploading" || !canEditChecklist ? 0.6 : 1,
                          }}>
                          <span style={{
                            width: 44, height: 44, borderRadius: 12, flexShrink: 0, display: "grid", placeItems: "center",
                            background: upload === "failed" ? C.amberBg : photo ? C.gold : C.card,
                            color: upload === "failed" ? C.amberInk : photo ? C.ink : C.goldInk,
                            border: `1px solid ${C.line}`,
                          }}>
                            {upload === "failed"
                              ? <AlertTriangle className="w-[22px] h-[22px]" strokeWidth={2} />
                              : photo
                                ? <ImageIcon className="w-[22px] h-[22px]" strokeWidth={2.2} />
                                : <Camera className="w-[22px] h-[22px]" strokeWidth={1.8} />}
                          </span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: "block", fontSize: 16, fontWeight: 600, color: C.ink }}>
                              {photo ? t.replacePhoto : t.areaPhoto}
                            </span>
                            {upload && (
                              <span style={{ display: "block", fontSize: 14, lineHeight: 1.35, marginTop: 2, color: upload === "failed" ? C.amberInk : C.muted }}>
                                {upload === "uploading" ? t.uploadingPhoto : (uploadError || t.photoFailed)}
                              </span>
                            )}
                          </span>
                          {photo && <ImageThumb src={photo} alt={cat.category} size={44} rounded={10} />}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Running low while cleaning? Ask without leaving the room. */}
              {active && active.status !== "pending" && (
                <button type="button" onClick={() => setScreen("stock")} style={{
                  marginTop: 24, width: "100%", height: 56, borderRadius: 14, border: `1px solid ${C.creamLine}`,
                  background: C.cream, color: C.goldInk, font: `700 17px ${SANS}`, cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                }}>
                  <Package className="w-5 h-5" strokeWidth={2} />{t.needSupplies}
                </button>
              )}
            </div>

            <div style={{
              position: "sticky", bottom: 0, background: C.card, borderTop: `1px solid ${C.line}`,
              padding: `12px 16px calc(env(safe-area-inset-bottom, 0px) + 20px)`,
            }}>
              {active?.status === "in-progress" && ck.gate.ok ? (
                <button type="button" onClick={finishRoom} disabled={finishing} style={{
                  width: "100%", height: 64, border: 0, borderRadius: 14, background: C.green,
                  color: "#fff", font: `700 19px ${SANS}`, cursor: "pointer", display: "flex",
                  alignItems: "center", justifyContent: "center", gap: 10, opacity: finishing ? 0.7 : 1,
                }}>
                  <Check className="w-6 h-6" strokeWidth={2.5} />{finishing ? t.sending : t.finish}
                </button>
              ) : (
                <div style={{
                  width: "100%", minHeight: 64, borderRadius: 14, background: "#f3eee2", color: C.muted,
                  font: `600 17px/1.3 ${SANS}`, display: "flex", flexDirection: "column", alignItems: "center",
                  justifyContent: "center", padding: "8px 14px", textAlign: "center",
                }}>
                  {active?.status === "awaiting-inspection" ? (
                    t.lockedWaiting
                  ) : active?.status !== "in-progress" ? (
                    t.notStarted
                  ) : !totalCount ? (
                    t.noChecklist
                  ) : (
                    <>
                      <span>
                        {[
                          ck.gate.incomplete.length > 0 ? t.left(ck.gate.incomplete.length) : null,
                          ck.gate.missingPhotos.length > 0 ? t.photosLeft(ck.gate.missingPhotos.length) : null,
                        ].filter(Boolean).join(" · ")}
                        {ck.gate.incomplete.length === 0 && ck.gate.missingPhotos.length === 0 && ck.gate.error}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* ═════════ DONE ═════════ */}
        {screen === "done" && (
          <>
            <div className="dlx-screen" style={{
              flex: 1, display: "flex", flexDirection: "column", alignItems: "center",
              justifyContent: "center", padding: "60px 28px 20px", textAlign: "center",
            }}>
              <div className="dlx-celebrate" style={{ width: 112, height: 112, borderRadius: "50%", background: C.greenBg, display: "grid", placeItems: "center" }}>
                <Check className="w-[60px] h-[60px]" strokeWidth={2.5} style={{ color: C.green }} />
              </div>
              <div style={{ fontFamily: SERIF, fontSize: 44, lineHeight: 1.05, marginTop: 26 }}>{t.doneTitle}</div>
              <div style={{ fontSize: 18, lineHeight: 1.5, color: C.muted, marginTop: 12, textWrap: "pretty" }}>
                {t.doneBody(finishedName || active?.name || "")}
              </div>
            </div>
            <div style={{ padding: `12px 20px calc(env(safe-area-inset-bottom, 0px) + 28px)` }}>
              <button type="button" onClick={() => { setActiveId(null); setScreen("stock"); }} style={{
                width: "100%", height: 56, marginBottom: 10, borderRadius: 14, border: `1px solid ${C.creamLine}`,
                background: C.cream, color: C.goldInk, font: `700 17px ${SANS}`, cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              }}><Package className="w-5 h-5" strokeWidth={2} />{t.checkSupplies}</button>
              <button type="button" onClick={() => { setActiveId(null); setScreen("home"); }} style={{
                width: "100%", height: 64, border: 0, borderRadius: 14, background: C.ink,
                color: C.onDark, font: `700 19px ${SANS}`, cursor: "pointer",
              }}>{t.backToday}</button>
            </div>
          </>
        )}

        {/* ═════════ REPORT A PROBLEM ═════════ */}
        {screen === "problem" && (
          <>
            {/* Same top bar as Tasks (☰ Menu) — no Back button. */}
            {psent ? (
              <>
                <div className="dlx-screen" style={{
                  flex: 1, display: "flex", flexDirection: "column", alignItems: "center",
                  justifyContent: "center", padding: "20px 28px", textAlign: "center",
                }}>
                  <div style={{ width: 112, height: 112, borderRadius: "50%", background: C.amberBg, display: "grid", placeItems: "center" }}>
                    <Check className="w-14 h-14" strokeWidth={2.2} style={{ color: C.amberInk }} />
                  </div>
                  <div style={{ fontFamily: SERIF, fontSize: 40, lineHeight: 1.05, marginTop: 26 }}>{t.sentTitle}</div>
                  <div style={{ fontSize: 18, lineHeight: 1.5, color: C.muted, marginTop: 12 }}>{t.sentBody}</div>
                </div>
                <div style={{ padding: `12px 20px calc(env(safe-area-inset-bottom, 0px) + 28px)` }}>
                  <button type="button" onClick={closeProblem} style={{
                    width: "100%", height: 64, border: 0, borderRadius: 14, background: C.ink,
                    color: C.onDark, font: `700 19px ${SANS}`, cursor: "pointer",
                  }}>{t.okay}</button>
                </div>
              </>
            ) : (
              <>
                <div style={{ flex: 1, padding: "20px 16px 24px" }}>
                  <div style={{ fontFamily: SERIF, fontSize: 36, lineHeight: 1.05 }}>{t.problemTitle}</div>
                  <div style={{ fontSize: 16, color: C.muted, marginTop: 6 }}>
                    {problemRoom ? t.forRoom(problemRoom.name) : PROPERTY_LABEL}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 20 }}>
                    {(Object.keys(PROBLEM_TYPES) as ProblemType[]).map((key) => {
                      const spec = PROBLEM_TYPES[key];
                      const Icon = spec.icon;
                      const on = ptype === key;
                      return (
                        <button key={key} type="button" onClick={() => setPtype(key)} style={{
                          minHeight: 120, padding: "16px 14px",
                          border: `2px solid ${on ? C.gold : C.line}`, background: on ? C.cream : C.card,
                          borderRadius: 16, display: "flex", flexDirection: "column",
                          alignItems: "flex-start", justifyContent: "space-between", gap: 12,
                          textAlign: "left", cursor: "pointer", font: `600 17px/1.3 ${SANS}`, color: C.ink,
                        }}>
                          <Icon className="w-[30px] h-[30px]" strokeWidth={1.8} style={{ color: C.goldInk }} />
                          {t[spec.label] as string}
                        </button>
                      );
                    })}
                  </div>

                  <button type="button" onClick={pickProblemPhoto} style={{
                    marginTop: 14, width: "100%", minHeight: 64,
                    border: `2px dashed ${pphoto ? C.gold : C.creamLine}`,
                    background: pphoto ? C.cream : C.card, borderRadius: 16, display: "flex",
                    alignItems: "center", justifyContent: "center", gap: 10,
                    font: `600 17px ${SANS}`, color: C.ink, cursor: "pointer",
                  }}>
                    <Camera className="w-6 h-6" strokeWidth={1.8} style={{ color: C.goldInk }} />
                    {pphoto ? t.photoAdded : t.photo}
                  </button>
                  {pphotoPreview && (
                    <div style={{ marginTop: 10 }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={pphotoPreview} alt="" style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 12, border: `1px solid ${C.line}` }} />
                    </div>
                  )}

                  <textarea value={pnote} onChange={(e) => setPnote(e.target.value)} placeholder={t.note} rows={3}
                    style={{
                      marginTop: 14, width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`,
                      borderRadius: 16, padding: "14px 16px", font: `400 17px/1.4 ${SANS}`, color: C.ink,
                      background: C.card, resize: "none",
                    }} />

                  {/* What happened to the things I reported. */}
                  <div style={{ marginTop: 28 }}>{sectionLabel(t.myReports)}</div>
                  <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16 }}>
                    {myReports.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 15, color: C.muted }}>{t.noReports}</div>
                    ) : myReports.map((r, i) => {
                      const st = String(r.status || "").toLowerCase();
                      const stage = st === "resolved" || st === "closed" ? "fixed" : st === "in progress" ? "in-progress" : "open";
                      const look = stage === "fixed" ? { bg: C.greenBg, fg: C.greenInk } : stage === "in-progress" ? { bg: C.cream, fg: C.goldInk } : { bg: C.amberBg, fg: C.amberInk };
                      return (
                        <div key={r.report_id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderTop: i ? `1px solid ${C.hair}` : 0 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 16, fontWeight: 600 }}>{r.issue_type}</div>
                            <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>
                              {r.specific_location} · {new Date(r.created_at).toLocaleDateString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" })}
                            </div>
                          </div>
                          <span style={{ flex: "none", padding: "4px 10px", borderRadius: 999, fontSize: 13, fontWeight: 700, background: look.bg, color: look.fg }}>
                            {t.issueStage[stage]}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div style={{
                  position: "sticky", bottom: 0, background: C.card, borderTop: `1px solid ${C.line}`,
                  padding: `12px 16px calc(env(safe-area-inset-bottom, 0px) + 20px)`,
                }}>
                  <button type="button" onClick={sendProblem} disabled={!ptype || sendingProblem} style={{
                    width: "100%", height: 64, border: 0, borderRadius: 14,
                    background: ptype ? C.ink : "#f3eee2", color: ptype ? C.onDark : C.muted,
                    font: `700 19px ${SANS}`, cursor: ptype ? "pointer" : "default",
                    opacity: sendingProblem ? 0.7 : 1,
                  }}>
                    {sendingProblem ? t.sending : ptype ? t.send : t.pickFirst}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {/* ═════════ MESSAGES ═════════ */}
        {/* Messenger layout: the header and reply bar stay put and only the
            conversation scrolls. Sized to the visible viewport (100dvh) so the
            reply bar sits right above the on-screen keyboard. The floating tab
            bar stays visible; the reply bar's bottom padding reserves its
            space (see TAB_BAR_CLEARANCE) so it never covers the text box. */}
        {/* ═════════ TEAM CHAT — every cleaner + the office ═════════ */}
        {screen === "team" && (
          <div className="dlx-screen" style={{ minHeight: "100dvh", background: C.bg }}>
            <div style={{
              position: "sticky", top: 0, zIndex: 5, background: C.card, borderBottom: `1px solid ${C.line}`,
              padding: `calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px 6px`,
              display: "flex", alignItems: "center", gap: 10,
            }}>
              <button type="button" onClick={() => setScreen("home")} aria-label={t.back} style={{
                width: 44, height: 44, border: 0, borderRadius: "50%", background: "transparent",
                color: C.ink, display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0,
              }}>
                <ChevronLeft className="w-7 h-7" strokeWidth={2} />
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.2 }}>Team Chat</div>
                <div style={{ fontSize: 13, color: C.muted }}>{lang === "tl" ? "Lahat ng cleaner + opisina" : "All cleaners + the office"}</div>
              </div>
            </div>
            <div style={{ padding: "12px 10px calc(env(safe-area-inset-bottom, 0px) + 24px)" }}>
              <TeamChat lang={lang} big onOpenStock={() => setScreen("stock")} />
            </div>
          </div>
        )}

        {screen === "messages" && (
          <div className="dlx-screen" style={{ height: "100dvh", display: "flex", flexDirection: "column", background: C.bg }}>
            {/* Header */}
            <div style={{
              flexShrink: 0, background: C.card, borderBottom: `1px solid ${C.line}`,
              padding: `calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px 6px`,
              display: "flex", alignItems: "center", gap: 10,
            }}>
              <button type="button" onClick={() => setScreen("home")} aria-label={t.back} style={{
                width: 44, height: 44, border: 0, borderRadius: "50%", background: "transparent",
                color: C.ink, display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0,
              }}>
                <ChevronLeft className="w-7 h-7" strokeWidth={2} />
              </button>
              <span aria-hidden="true" style={{
                width: 42, height: 42, borderRadius: "50%", background: C.ink, color: C.gold,
                display: "grid", placeItems: "center", fontFamily: SERIF, fontSize: 18, flexShrink: 0,
              }}>D</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.office}</div>
                <div style={{ fontSize: 13, color: C.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.officeSub}</div>
              </div>
              {OFFICE_PHONE && (
                <a href={`tel:${OFFICE_PHONE}`} aria-label={t.call} style={{
                  width: 44, height: 44, borderRadius: "50%", background: C.cream, color: C.ink,
                  display: "grid", placeItems: "center", flexShrink: 0,
                }}>
                  <Phone className="w-5 h-5" strokeWidth={2} />
                </a>
              )}
            </div>

            {/* Conversation — the only scrolling part */}
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: "12px 12px 16px" }} aria-live="polite">
              {thread.length === 0 ? (
                <div style={{ textAlign: "center", padding: "40px 20px", fontSize: 16, color: C.muted, lineHeight: 1.45 }}>
                  <MessageSquare className="w-10 h-10" strokeWidth={1.5} style={{ color: C.creamLine, margin: "0 auto 10px" }} />
                  {t.noMessages}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {thread.map((m, i) => {
                    const mine = String(m.sender_id) === myId;
                    const at = new Date(m.created_at);
                    const prev = i > 0 ? thread[i - 1] : null;
                    const next = i < thread.length - 1 ? thread[i + 1] : null;
                    const newDay = !prev || new Date(prev.created_at).toDateString() !== at.toDateString();
                    // Consecutive messages from the same person group together:
                    // the name shows once, the tail only on the last bubble.
                    const firstOfRun = newDay || !prev || prev.sender_id !== m.sender_id;
                    const lastOfRun = !next || next.sender_id !== m.sender_id
                      || new Date(next.created_at).toDateString() !== at.toDateString();
                    const r = 20;
                    return (
                      <div key={m.id}>
                        {newDay && (
                          <div style={{ display: "flex", justifyContent: "center", margin: "14px 0 10px" }}>
                            <span style={{ fontSize: 13, fontWeight: 600, color: C.muted, background: C.card, border: `1px solid ${C.line}`, borderRadius: 999, padding: "4px 12px" }}>
                              {formatDateLine(at, lang)}
                            </span>
                          </div>
                        )}
                        <div style={{
                          display: "flex", flexDirection: "column", alignItems: mine ? "flex-end" : "flex-start",
                          marginTop: firstOfRun ? 8 : 2,
                        }}>
                          {!mine && firstOfRun && (
                            <span style={{ fontSize: 13, color: C.goldInk, fontWeight: 600, margin: "0 0 3px 12px" }}>{m.sender_name}</span>
                          )}
                          <div style={{
                            maxWidth: "82%", padding: "10px 14px",
                            borderRadius: mine
                              ? `${r}px ${r}px ${lastOfRun ? 6 : r}px ${r}px`
                              : `${r}px ${r}px ${r}px ${lastOfRun ? 6 : r}px`,
                            background: mine ? C.ink : C.card, color: mine ? C.onDark : C.ink,
                            border: mine ? 0 : `1px solid ${C.line}`,
                            fontSize: 17, lineHeight: 1.4, whiteSpace: "pre-wrap", overflowWrap: "anywhere",
                            boxShadow: mine ? "none" : "0 1px 1px rgba(31,27,22,0.04)",
                          }}>
                            {m.message_text}
                            <span style={{
                              display: "block", textAlign: "right", fontSize: 13, marginTop: 4,
                              color: mine ? C.onDarkFaint : C.faint,
                            }}>
                              {at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                              {mine && m.is_read ? ` · ${t.seen}` : ""}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            {/* Reply bar — pinned to the bottom */}
            {myId && (
              <div style={{
                flexShrink: 0, background: C.card, borderTop: `1px solid ${C.line}`,
                // Room for the floating tab bar below: 22px offset + 76px bar + 10px gap.
                padding: `8px 0 calc(env(safe-area-inset-bottom, 0px) + ${TAB_BAR_CLEARANCE}px)`,
              }}>
                {/* Quick replies scroll sideways so they never eat the screen. */}
                <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "0 12px 8px", scrollbarWidth: "none" }}>
                  {t.quick.map((q) => (
                    <button key={q} type="button" onClick={() => sendQuick(q)} disabled={sendingMsg} style={{
                      flexShrink: 0, height: 44, padding: "0 16px", border: `1px solid ${C.creamLine}`, background: C.cream,
                      color: C.ink, borderRadius: 999, font: `500 15px ${SANS}`, cursor: "pointer", whiteSpace: "nowrap",
                    }}>{q}</button>
                  ))}
                </div>
                <form onSubmit={(e) => { e.preventDefault(); sendDraft(); }} style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 12px" }}>
                  <input
                    type="text"
                    value={msgDraft}
                    maxLength={2000}
                    enterKeyHint="send"
                    onChange={(e) => setMsgDraft(e.target.value)}
                    placeholder={t.typeMessage}
                    aria-label={t.typeMessage}
                    style={{
                      flex: 1, minWidth: 0, height: 48, padding: "0 18px", borderRadius: 999,
                      border: `1px solid ${C.line}`, background: C.bg, font: `400 17px ${SANS}`, color: C.ink, outline: "none",
                    }}
                  />
                  <button type="submit" disabled={sendingMsg || !msgDraft.trim()} aria-label={t.sendMsg} style={{
                    width: 48, height: 48, border: 0, borderRadius: "50%", flexShrink: 0,
                    background: msgDraft.trim() ? C.gold : C.cream, color: C.ink,
                    display: "grid", placeItems: "center", cursor: "pointer",
                    opacity: sendingMsg ? 0.5 : 1, transition: "background .2s",
                  }}>
                    <Send className="w-[22px] h-[22px]" strokeWidth={2} style={{ marginLeft: -2 }} />
                  </button>
                </form>
              </div>
            )}
          </div>
        )}

        {/* ═════════ NOTIFICATIONS ═════════ */}
        {screen === "notifications" && (
          <div className="dlx-screen" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{
              position: "sticky", top: 0, zIndex: 20, background: C.card, borderBottom: `1px solid ${C.line}`,
              padding: `calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px 6px`,
              display: "flex", alignItems: "center", gap: 8,
            }}>
              <button type="button" onClick={() => setScreen("home")} aria-label={t.back} style={{
                width: 44, height: 44, border: 0, borderRadius: "50%", background: "transparent",
                color: C.ink, display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0,
              }}>
                <ChevronLeft className="w-7 h-7" strokeWidth={2} />
              </button>
              <div style={{ flex: 1, minWidth: 0, fontSize: 20, fontWeight: 700 }}>{t.notifications}</div>
              {unreadNotifs > 0 && (
                <button type="button" onClick={markAllNotificationsRead} style={{
                  height: 40, padding: "0 14px", border: `1px solid ${C.creamLine}`, borderRadius: 999,
                  background: C.cream, color: C.goldInk, font: `600 14px ${SANS}`, cursor: "pointer", flexShrink: 0,
                }}>{t.markAllRead}</button>
              )}
            </div>

            <div style={{ flex: 1, padding: `12px 12px ${TAB_BAR_CLEARANCE + 16}px` }}>
              {notifications.length === 0 ? (
                <div style={{ textAlign: "center", padding: "48px 20px", fontSize: 16, color: C.muted, lineHeight: 1.45 }}>
                  <Bell className="w-10 h-10" strokeWidth={1.5} style={{ color: C.creamLine, margin: "0 auto 10px" }} />
                  {t.noNotifications}
                </div>
              ) : (
                <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, overflow: "hidden" }}>
                  {notifications.map((n, i) => {
                    const icon =
                      n.rawType === "cleaning_rejected" ? { bg: C.violetBg, fg: C.violetInk, Icon: AlertTriangle }
                      : n.rawType === "staff_message" ? { bg: C.cream, fg: C.goldInk, Icon: MessageSquare }
                      : n.rawType === "team_message" ? { bg: C.cream, fg: C.goldInk, Icon: Users }
                      : n.rawType === "cleaning_assignment" ? { bg: C.greenBg, fg: C.greenInk, Icon: CheckCircle2 }
                      : { bg: C.cream, fg: C.goldInk, Icon: Bell };
                    const Icon = icon.Icon;
                    return (
                      <button key={n.id} type="button" onClick={() => openNotification(n)} style={{
                        width: "100%", textAlign: "left",
                        borderTop: i ? `1px solid ${C.hair}` : 0, borderRight: 0, borderBottom: 0, borderLeft: 0,
                        background: n.read ? C.card : "#FDF8F3", padding: "14px 14px", cursor: "pointer",
                        display: "flex", gap: 12, alignItems: "flex-start", fontFamily: SANS, color: C.ink,
                      }}>
                        <span style={{
                          width: 40, height: 40, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center",
                          background: icon.bg,
                        }}>
                          <Icon className="w-5 h-5" strokeWidth={2} style={{ color: icon.fg }} />
                        </span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                            <span style={{ fontSize: 16, fontWeight: n.read ? 500 : 700 }}>{n.title}</span>
                            <span style={{ fontSize: 13, color: C.muted, flexShrink: 0 }}>{n.timestamp}</span>
                          </span>
                          <span style={{ display: "block", fontSize: 15, color: C.muted, marginTop: 3, lineHeight: 1.4 }}>{n.description}</span>
                        </span>
                        {!n.read && <span style={{ width: 10, height: 10, borderRadius: "50%", background: C.gold, flexShrink: 0, marginTop: 7 }} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ═════════ HELP ═════════ */}
        {screen === "help" && (
          <div className="dlx-screen" style={{ flex: 1, padding: "20px 20px 40px" }}>
            <div style={{ fontFamily: SERIF, fontSize: 40, lineHeight: 1.05 }}>{t.helpTitle}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 20 }}>
              {OFFICE_PHONE ? (
                <a href={`tel:${OFFICE_PHONE}`} style={{
                  minHeight: 72, padding: "0 18px", borderRadius: 16, background: C.ink, color: C.onDark,
                  display: "flex", alignItems: "center", gap: 14, font: `600 19px ${SANS}`, textDecoration: "none",
                }}>
                  <Phone className="w-[26px] h-[26px] flex-shrink-0" strokeWidth={2} style={{ color: C.gold }} />{t.callOffice}
                </a>
              ) : null /* Messages is in the side menu (☰). */}
              {/* Report a problem is in the side menu (☰) and in each room. */}
            </div>

            <div style={{ marginTop: 30 }}>{sectionLabel(t.how)}</div>
            <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16 }}>
              {t.steps.map((step, i) => (
                <div key={step} style={{ display: "flex", gap: 14, alignItems: "center", padding: 16, borderTop: i ? `1px solid ${C.hair}` : 0 }}>
                  <span style={{
                    width: 40, height: 40, borderRadius: "50%", background: C.cream, color: C.goldInk,
                    display: "grid", placeItems: "center", fontFamily: SERIF, fontSize: 24, flexShrink: 0,
                  }}>{i + 1}</span>
                  <span style={{ fontSize: 17, lineHeight: 1.4 }}>{step}</span>
                </div>
              ))}
            </div>

            {/* "How do I…?" — the common jobs, step by step, with a jump to the screen. */}
            <div style={{ marginTop: 30 }}>{sectionLabel(t.howDoI)}</div>
            <div style={{ fontSize: 15, color: C.muted, margin: "-4px 0 10px" }}>{t.howDoIHint}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {t.guide.map((g, i) => {
                const open = openGuide === i;
                const go = g.go === "home" ? () => setScreen("home")
                  : g.go === "stock" ? () => setScreen("stock")
                  : g.go === "problem" ? openProblem
                  : g.go === "messages" ? openMessages
                  : g.go === "account" ? () => setScreen("account")
                  : null;
                return (
                  <div key={g.title} style={{ background: C.card, border: `1px solid ${open ? C.creamLine : C.line}`, borderRadius: 16, overflow: "hidden" }}>
                    <button type="button" aria-expanded={open} onClick={() => setOpenGuide(open ? null : i)} style={{
                      width: "100%", minHeight: 60, padding: "12px 16px", border: 0, background: open ? C.cream : "transparent",
                      display: "flex", alignItems: "center", gap: 12, textAlign: "left", cursor: "pointer", font: `600 17px ${SANS}`, color: C.ink,
                    }}>
                      <HelpCircle className="w-6 h-6 flex-shrink-0" strokeWidth={2} style={{ color: C.goldInk }} />
                      <span style={{ flex: 1 }}>{g.title}</span>
                      {open ? <ChevronUp className="w-5 h-5 flex-shrink-0" /> : <ChevronDown className="w-5 h-5 flex-shrink-0" style={{ color: C.muted }} />}
                    </button>
                    {open && (
                      <div className="dlx-screen" style={{ padding: "4px 16px 16px" }}>
                        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                          {g.steps.map((step, j) => (
                            <li key={j} style={{ display: "flex", gap: 12, alignItems: "flex-start", fontSize: 16, lineHeight: 1.45 }}>
                              <span style={{
                                width: 28, height: 28, borderRadius: "50%", background: C.gold, color: C.ink,
                                display: "grid", placeItems: "center", fontWeight: 700, fontSize: 14, flexShrink: 0,
                              }}>{j + 1}</span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ol>
                        {go && (
                          <button type="button" onClick={go} style={{
                            marginTop: 14, width: "100%", height: 52, borderRadius: 14, border: 0, background: C.ink,
                            color: C.onDark, font: `700 17px ${SANS}`, cursor: "pointer",
                            display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                          }}>
                            {t.showMe}<ChevronRight className="w-5 h-5" strokeWidth={2.5} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* The four labels a room can have, in plain words. */}
            <div style={{ marginTop: 30 }}>{sectionLabel(t.labelsTitle)}</div>
            <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16 }}>
              {(["pending", "in-progress", "awaiting-inspection", "ready"] as CleanStatus[]).map((k, i) => {
                const chip = CHIPS[k];
                return (
                  <div key={k} style={{ display: "flex", gap: 12, alignItems: "center", padding: 14, borderTop: i ? `1px solid ${C.hair}` : 0 }}>
                    <span style={{ flex: "none", minWidth: 120, padding: "5px 10px", borderRadius: 999, fontSize: 14, fontWeight: 700, background: chip.bg, color: chip.fg, display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <chip.Icon className="w-4 h-4" strokeWidth={2.5} />{t[chip.label] as string}
                    </span>
                    <span style={{ fontSize: 16, lineHeight: 1.4 }}>{t.labelHints[k]}</span>
                  </div>
                );
              })}
            </div>


            {me?.id && (
              <div style={{ marginTop: 30, background: C.card }}>
                <GuideAssessment key={me.id} cleanerId={me.id} lang={lang} onLangChange={pickLang} />
              </div>
            )}


            {/* Account and Sign out live in the side menu (☰). */}
          </div>
        )}

        {/* ═════════ ROOM SUPPLIES ═════════ */}
        {screen === "stock" && (
          <div className="dlx-screen" style={{ flex: 1, padding: "20px 16px 40px" }}>
            <RoomStockCleaner lang={lang} big />
          </div>
        )}

        {/* ═════════ MY ACCOUNT ═════════ */}
        {screen === "account" && (
          <div className="dlx-screen" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{
              position: "sticky", top: 0, zIndex: 20, background: C.card, borderBottom: `1px solid ${C.line}`,
              padding: `calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px 6px`,
              display: "flex", alignItems: "center", gap: 8,
            }}>
              <button type="button" onClick={() => setScreen("help")} aria-label={t.back} style={{
                width: 44, height: 44, border: 0, borderRadius: "50%", background: "transparent",
                color: C.ink, display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0,
              }}>
                <ChevronLeft className="w-7 h-7" strokeWidth={2} />
              </button>
              <div style={{ flex: 1, minWidth: 0, fontSize: 20, fontWeight: 700 }}>{t.accTitle}</div>
            </div>
            <div style={{ padding: "16px 16px calc(env(safe-area-inset-bottom, 0px) + 32px)" }}>
              <StaffAccountPanel lang={lang} size="mobile" />
            </div>
          </div>
        )}

        {/* ═════════ SIDE MENU ═════════ */}
        {menuOpen && (
          <div style={{ position: "fixed", inset: 0, zIndex: 60 }}>
            <div className="dlx-overlay" onClick={() => setMenuOpen(false)} style={{ position: "absolute", inset: 0, background: "rgba(31,27,22,0.45)" }} />
            <nav className="dlx-drawer" aria-label={t.menu} style={{
              position: "absolute", top: 0, bottom: 0, left: 0, width: "84%", maxWidth: 340, background: C.card,
              boxShadow: "8px 0 30px rgba(31,27,22,0.25)", display: "flex", flexDirection: "column",
              padding: `calc(env(safe-area-inset-top, 0px) + 14px) 14px calc(env(safe-area-inset-bottom, 0px) + 16px)`,
              overflowY: "auto",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18 }}>
                <span style={{
                  width: 48, height: 48, borderRadius: "50%", background: C.gold, color: "#2c1f14",
                  display: "grid", placeItems: "center", fontFamily: SERIF, fontSize: 24, flexShrink: 0,
                }}>{firstName.charAt(0).toUpperCase()}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{me?.name || "Cleaner"}</div>
                  <div style={{ fontSize: 13, color: C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{me?.email || ""}</div>
                </div>
                <button type="button" onClick={() => setMenuOpen(false)} aria-label={t.closeMenu} style={{
                  width: 44, height: 44, borderRadius: 12, border: 0, background: C.bg, color: C.ink,
                  display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0,
                }}>
                  <X className="w-5 h-5" strokeWidth={2} />
                </button>
              </div>

              {([
                { id: "home" as Screen, label: t.tabTasks, Icon: ClipboardList, go: () => setScreen("home"), count: 0 },
                { id: "stock" as Screen, label: t.roomSupplies, Icon: Package, go: () => setScreen("stock"), count: 0 },
                { id: "team" as Screen, label: "Team Chat", Icon: Users, go: () => setScreen("team"), count: teamUnread },
                { id: "messages" as Screen, label: t.tabMsg, Icon: MessageSquare, go: openMessages, count: unreadMsgs },
                { id: "problem" as Screen, label: t.report, Icon: AlertTriangle, go: openProblem, count: 0 },
                // Notifications open from the bell in the top bar.
                { id: "help" as Screen, label: t.tabHelp, Icon: LifeBuoy, go: () => setScreen("help"), count: 0 },
              ]).map(({ id, label, Icon, go, count }) => {
                const on = screen === id;
                return (
                  <button key={id} type="button" aria-current={on ? "page" : undefined}
                    onClick={() => { setMenuOpen(false); go(); }}
                    style={{
                      width: "100%", minHeight: 56, padding: "0 14px", marginBottom: 6, borderRadius: 14, border: 0,
                      background: on ? C.gold : "transparent", color: C.ink, cursor: "pointer",
                      display: "flex", alignItems: "center", gap: 14, textAlign: "left", font: `${on ? 700 : 600} 17px ${SANS}`,
                    }}>
                    <Icon className="w-6 h-6 flex-shrink-0" strokeWidth={2} />
                    <span style={{ flex: 1 }}>{label}</span>
                    {count > 0 && (
                      <span style={{
                        minWidth: 24, height: 24, padding: "0 7px", borderRadius: 999, background: on ? C.ink : C.gold,
                        color: on ? C.onDark : C.ink, fontSize: 13, fontWeight: 700, display: "grid", placeItems: "center",
                      }}>{count > 9 ? "9+" : count}</span>
                    )}
                  </button>
                );
              })}

              <div style={{ height: 1, background: C.line, margin: "10px 4px 12px" }} />
              <button type="button" onClick={() => { setMenuOpen(false); setScreen("account"); }} style={{
                width: "100%", minHeight: 52, padding: "0 14px", borderRadius: 14, border: 0, background: "transparent",
                color: C.ink, cursor: "pointer", display: "flex", alignItems: "center", gap: 14, textAlign: "left", font: `600 16px ${SANS}`,
              }}>
                <User className="w-5 h-5 flex-shrink-0" strokeWidth={2} />{t.accEdit}
              </button>
              <button type="button" onClick={() => { setMenuOpen(false); confirmSignOut("/admin/login"); }} style={{
                width: "100%", minHeight: 52, padding: "0 14px", borderRadius: 14, border: 0, background: "transparent",
                color: "#A8492F", cursor: "pointer", display: "flex", alignItems: "center", gap: 14, textAlign: "left", font: `600 16px ${SANS}`,
              }}>
                <LogOut className="w-5 h-5 flex-shrink-0" strokeWidth={2} />{t.signOut}
              </button>
            </nav>
          </div>
        )}
      </div>
    </div>
  );
}
