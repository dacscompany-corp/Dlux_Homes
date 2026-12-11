"use client";

// Cleaner portal — DESKTOP (1024px and up). This is the original sidebar
// dashboard, moved out of app/admin/cleaners/page.tsx when the phone-only
// redesign landed (2026-09-27). Below lg, that page renders CleanerMobilePortal
// instead. The LOOK is unchanged; the data behind it was corrected (MVP fix
// scope, 2026-09-28) so both views show the same work:
//   - only the signed-in cleaner's own assignments, polled every 30s;
//   - My Schedule built from real checkout-based due times (no sample rows);
//   - the checklist, photo proof and submission gate from the same
//     useAssignmentChecklist hook the phone uses;
//   - loading, empty and failed requests shown as three different things, and
//     a failed Start / Complete rolled back on screen instead of looking done.

import { Fragment, useState, useEffect, useMemo } from "react";
import { signOut, useSession } from "next-auth/react";
import { confirmSignOut } from "@/components/SignOutConfirm";
import Link from "next/link";
import DluxMark from "@/components/brand/DluxMark";
import toast from "react-hot-toast";
import ImageThumb from "@/components/ImageThumb";
import { useGetHavensQuery } from "@/redux/api/roomApi";
import { useGetReportsQuery, useSubmitReportMutation } from "@/redux/api/reportApi";
import { useGetNotificationsQuery, useUpdateNotificationsMutation, type Notification } from "@/redux/api/notificationsApi";
import { useGetStaffThreadsQuery, useGetTeamChatSummaryQuery } from "@/redux/api/messagesApi";
import TeamChat from "@/components/admin/messages/TeamChat";
import StaffChatThread from "@/components/admin/messages/StaffChatThread";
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
import CleanerCalendarCard from "@/components/admin/cleaners/CleanerCalendarCard";
import { canStartCleaning, cleaningDueAt, groupByDueDay, isCurrentCleaning, startOfManilaDay } from "@/lib/cleaning-schedule";
import { translateCategory, translateTask, type ChecklistLanguage } from "@/lib/checklist-translations";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  LayoutDashboard, ClipboardList, MapPin, CheckSquare, AlertTriangle,
  Bell, Menu, X, LogOut, Clock, CheckCircle2, Circle,
  AlertCircle, Building2, MessageSquare, CalendarDays, BookOpen,
  Camera, Mail, Shield, ChevronDown, ChevronRight, LifeBuoy, Languages, Users, Package,
} from "lucide-react";
import { useSignedInStaff } from "@/components/admin/useSignedInStaff";
import StaffAccountPanel from "@/components/admin/cleaners/StaffAccountPanel";
import CleanerMonthCalendar from "@/components/admin/cleaners/CleanerMonthCalendar";
import GuideAssessment from "@/components/admin/cleaners/GuideAssessment";
import RoomStockCleaner from "@/components/admin/cleaners/RoomStockCleaner";

// Simplified sidebar (owner spec, 2026-09-22): five top-level items —
// Dashboard, Tasks, Schedule, Messages, Support. "Tasks" and "Support" are
// expandable groups (collapsed by default) that fold in what used to be
// separate pages:
//   - Tasks    -> Assignments (renamed from "My Assignment"). Cleaning
//                 Checklist now lives inline on each assignment card (opened
//                 per-assignment) instead of being its own page. Property
//                 Location is no longer its own page either — each task card
//                 shows its own location inline instead.
//   - Support  -> User Guide + Report an Issue.
// Notifications moved to the header bell (already existed there); Profile
// opens from the account card at the sidebar's bottom instead of a nav row.
const navItems: Array<
  | { icon: React.ElementType; label: string; children?: undefined }
  | { icon: React.ElementType; label: string; children: { icon: React.ElementType; label: string }[] }
> = [
  { icon: LayoutDashboard, label: "Dashboard" },
  { icon: ClipboardList,   label: "Tasks", children: [
    { icon: ClipboardList, label: "Assignments" },
  ] },
  { icon: Package,         label: "Room Stock" },
  { icon: CalendarDays,    label: "My Schedule" },
  { icon: Users,           label: "Team Chat" },
  { icon: MessageSquare,   label: "Messages" },
  { icon: LifeBuoy,        label: "Support", children: [
    { icon: BookOpen,      label: "User Guide" },
    { icon: AlertTriangle, label: "Report an Issue" },
  ] },
];

// Status pill styles for the cleaner's own view of an assignment. "completed"
// here means the cleaner-visible normalized bucket (see normCleanStatus), not
// a raw DB cleaning_status.
const statusConfig: Record<string, { label: string; color: string; bg: string; dot: string }> = {
  ready:                { label: "Done",                color: "#065f46", bg: "#d1fae5", dot: "#10b981" },
  "awaiting-inspection": { label: "Waiting for confirmation", color: "#5b21b6", bg: "#ede9fe", dot: "#8b5cf6" },
  "in-progress":        { label: "In Progress",         color: "#8a6a2f", bg: "#F7F0E3", dot: "#B07848" },
  pending:              { label: "Assigned",            color: "#92400e", bg: "#fef3c7", dot: "#f59e0b" },
};

// The Assignments page is split into these sections, in this order — the same
// order the list is sorted in. Anything finished (Ready, or a legacy done
// status) falls into the last one.
type AssignmentGroup = "in-progress" | "pending" | "awaiting-inspection" | "ready";
const ASSIGNMENT_GROUPS: AssignmentGroup[] = ["in-progress", "pending", "awaiting-inspection", "ready"];
function assignmentGroup(status: string): AssignmentGroup {
  return status === "in-progress" || status === "pending" || status === "awaiting-inspection" ? status : "ready";
}

// Same pin/coords as the guest-facing /location page, so the "Get Directions"
// link on each task card points at the exact property, not an approximation.
// The old standalone Property Location page (map + marker + nearby-location
// cards) is gone (owner spec, 2026-09-22) — this is a single-property site,
// so the address + a directions link inline on each task card covers the one
// thing that page did that a cleaner actually needed mid-shift.
const PROPERTY_COORDS: [number, number] = [14.659186800125402, 121.02701538724116];
const PROPERTY_NAME = "D'Lux Homes — Tower 4, Grass Residences";
const PROPERTY_ADDRESS = "Grass Residences, SM North EDSA, Quezon City";
const propertyDirectionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${PROPERTY_COORDS[0]},${PROPERTY_COORDS[1]}`;

// User Guide topics. Each one opens to a few numbered steps that match how the
// portal works today, plus a button to the page it describes. Keep the steps in
// step with the real flow (start → tick tasks → one photo per area → sent
// automatically → office approves).
const guideTopics: { title: string; desc: string; icon: React.ElementType; goTo: string; goLabel: string; steps: string[] }[] = [
  { title: "Your day at a glance", desc: "Where to find the rooms you need to clean.", icon: BookOpen, goTo: "Dashboard", goLabel: "Open Dashboard",
    steps: [
      "Dashboard shows today's rooms and how many are done.",
      "Assignments lists every room given to you, grouped by status.",
      "Use the tabs at the top of Assignments (All, In Progress, Assigned…) to see one group at a time.",
      "New rooms appear by themselves, and you get a notification (the bell) when one is added.",
    ] },
  { title: "Cleaning a room, step by step", desc: "From Start cleaning to sending it to the office.", icon: ClipboardList, goTo: "Assignments", goLabel: "Go to Assignments",
    steps: [
      "Wait until the guest has checked out — the card tells you when you can start.",
      "Press Start cleaning. The room's task list opens.",
      "Click each task as you finish it to tick it.",
      "Add one photo of each finished area (Bedroom, Bathroom…) with the camera button under that area.",
      "When every task is ticked and every area has a photo, the room is sent to the office automatically.",
    ] },
  { title: "Taking the area photos", desc: "One photo per area, showing the finished result.", icon: Camera, goTo: "Assignments", goLabel: "Go to Assignments",
    steps: [
      "Take the photo after the whole area is clean — it shows the office the final result.",
      "One photo per area is enough; you don't need a photo for every task.",
      "Took a bad one? Press Replace photo and take it again.",
      "If an upload fails, the area shows a warning — press the button again to retry.",
    ] },
  { title: "What the statuses mean", desc: "Assigned, In Progress, Waiting for confirmation, Done.", icon: CheckSquare, goTo: "Assignments", goLabel: "Go to Assignments",
    steps: [
      "Assigned — the room is yours but not started yet.",
      "In Progress — you pressed Start cleaning and are working on it.",
      "Waiting for confirmation — you finished; the office is checking your photos.",
      "Done — the office approved it. Nothing more to do.",
      "If the office sends a room back, it returns to In Progress with a purple note saying what to fix.",
    ] },
  { title: "Reporting a problem", desc: "Something broken, dirty or missing in a room.", icon: AlertTriangle, goTo: "Report an Issue", goLabel: "Report an Issue",
    steps: [
      "On the room's card, click Report a problem (or open Report an Issue in the menu).",
      "Pick the type of problem and how urgent it is.",
      "Say where it is (for example: bathroom sink) and describe it.",
      "Send it — the office is told straight away.",
    ] },
  { title: "Talking to the office", desc: "Ask about supplies, access or anything else.", icon: MessageSquare, goTo: "Messages", goLabel: "Open Messages",
    steps: [
      "Open Messages in the menu.",
      "Type your message and send — the Owner and CSR both see it.",
      "Their replies show up in the same chat.",
    ] },
  { title: "Your schedule", desc: "See which rooms are coming up.", icon: CalendarDays, goTo: "My Schedule", goLabel: "Open My Schedule",
    steps: [
      "My Schedule shows your upcoming rooms by day.",
      "Each room shows when the guest checks out — that's when cleaning can start.",
      "You can also add your rooms to your Google Calendar from there.",
    ] },
];

// "2 adults, 1 child" — expected guests for the booking the cleaning follows.
const guestCountText = (adults: number, children: number) =>
  `${adults} ${adults === 1 ? "adult" : "adults"}${children > 0 ? `, ${children} ${children === 1 ? "child" : "children"}` : ""}`;

// Normalize an RTK/fetch result to an array of rows, whether it arrives as a
// bare array, a { data: [...] } envelope, or undefined/error object.
function toRows(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v as Record<string, unknown>[];
  const d = (v as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(d) ? (d as Record<string, unknown>[]) : [];
}

export default function CleanerDesktopPortal() {
  // The signed-in account — shown in the sidebar, header and Profile.
  const me = useSignedInStaff("Cleaner");
  const [sidebarOpen,       setSidebarOpen]       = useState(false);
  const [activeNav,         setActiveNav]         = useState("Dashboard");
  // Which expandable nav groups (Tasks, Support) are open — collapsed by
  // default (owner spec, 2026-09-22).
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const toggleGroup = (label: string) => setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  const [issueForm, setIssueForm] = useState({ haven: "", type: "", priority: "", location: "", description: "" });
  const [issueSubmitted, setIssueSubmitted] = useState(false);

  // ── My Assignment — live cleaning tasks (booking_cleaning) ──
  // Polled so new assignments (issued when a booking is confirmed),
  // reassignments, cancellations and inspection feedback appear without a
  // refresh — the same 30s interval as the phone view.
  const {
    data: cleaningTasksData,
    isLoading: tasksLoading,
    isError: tasksFailed,
    error: tasksError,
    refetch: refetchTasks,
  } = useGetCleaningTasksQuery(undefined, { pollingInterval: 30000, refetchOnMountOrArgChange: true });
  const [startCleaningM] = useStartCleaningMutation();
  // Accept / Reject a new room. Reject sends it back to the office to reassign.
  const [acceptM, { isLoading: accepting }] = useAcceptCleaningMutation();
  const acceptRoom = async (id: string) => {
    try { await acceptM(id).unwrap(); toast.success("Accepted — the office has been told."); }
    catch (err) { toast.error((err as { data?: { error?: string } })?.data?.error || "Could not accept"); }
  };
  const [declineM, { isLoading: declining }] = useDeclineCleaningMutation();
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const sendDecline = async (id: string) => {
    try {
      await declineM({ taskId: id, reason: declineReason.trim() || undefined }).unwrap();
      toast.success("Sent — the office will assign someone else.");
      setDeclineFor(null); setDeclineReason("");
    } catch (err) {
      toast.error((err as { data?: { error?: string } })?.data?.error || "Could not send that");
    }
  };
  const [completeCleaningM] = useCompleteCleaningMutation();
  const { data: session } = useSession();
  const cleanerId = (session?.user as { id?: string } | undefined)?.id;
  // 'cleaned'/'inspected' are the pre-workflow terminal statuses on old rows —
  // treated the same as 'ready' here since there's nothing left for the
  // cleaner to do on either.
  const normCleanStatus = (s: string) =>
    s === "cleaned" || s === "inspected" || s === "ready" ? "ready"
    : s === "awaiting-inspection" ? "awaiting-inspection"
    : s === "in-progress" ? "in-progress"
    : "pending";
  // "Done" from the cleaner's perspective — nothing left for them to do,
  // whether it's sitting with admin for inspection or already approved Ready.
  const isDoneStatus = (s: string) => s === "awaiting-inspection" || s === "ready";
  const formatDue = (d: Date | null) =>
    d ? d.toLocaleString("en-US", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

  // Only this cleaner's own assignments. The server already scopes a
  // Cleaner's list to them; filtering again means a stale or admin-shaped
  // response can't put someone else's room here, and it's the same rule the
  // phone view applies — so both show exactly the same set.
  const assignments = useMemo(() => {
    const rank = (s: string) => (s === "in-progress" ? 0 : s === "pending" ? 1 : s === "awaiting-inspection" ? 2 : 3);
    return (cleaningTasksData ?? [])
      .filter((t) => !!cleanerId && String(t.assigned_cleaner_id ?? "") === cleanerId)
      // Today and upcoming only — older rooms are admin's to close out.
      .filter((t) => isCurrentCleaning(t))
      .map((t) => {
        const dueAt = cleaningDueAt(t);
        return {
          id: String(t.cleaning_id ?? ""),
          room: String(t.haven ?? "—"),
          floor: String(t.booking_id ?? "—"),
          havenId: t.haven_id ? String(t.haven_id) : "",
          bookingUuid: t.booking_uuid ? String(t.booking_uuid) : "",
          scheduled_for: t.scheduled_for ?? null,
          booking_status: t.booking_status ?? null,
          check_out_date: t.check_out_date,
          check_out_time: t.check_out_time,
          dueAt,
          timeSlot: dueAt ? `Cleaning from ${formatDue(dueAt)} (guest checkout)` : "—",
          status: normCleanStatus(String(t.cleaning_status ?? "pending")),
          priority: "normal",
          // Party size so the cleaner knows how many to set the room up for
          // (towels, linens) — same wording as the phone view.
          guestCount: t.adults == null ? "" : guestCountText(Number(t.adults), Number(t.children ?? 0)),
          notes: `Guest: ${`${t.guest_first_name ?? ""} ${t.guest_last_name ?? ""}`.trim() || "—"}`,
          inspectionNote: t.inspection_note ? String(t.inspection_note) : "",
          // Has the cleaner pressed Accept on this room yet?
          accepted: !!t.accepted_at,
          openIssues: Number(t.open_issue_count ?? 0),
        };
      })
      .sort((a, b) =>
        rank(a.status) - rank(b.status) ||
        (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity));
  }, [cleaningTasksData, cleanerId]);

  // Today = due today, plus anything still unfinished from an earlier day (a
  // task must not vanish just because midnight passed) — the phone's rule.
  const todays = useMemo(() => {
    const today = startOfManilaDay(new Date()).getTime();
    return assignments.filter((a) => {
      const day = a.dueAt ? startOfManilaDay(a.dueAt).getTime() : today;
      return day <= today && (day === today || !isDoneStatus(a.status));
    });
  }, [assignments]);
  const todaysDone = todays.filter((a) => isDoneStatus(a.status)).length;
  const openIssueCount = assignments.reduce((n, a) => n + a.openIssues, 0);
  // My Schedule, in admin's order: today and later only, soonest on top.
  const upcomingDays = useMemo(() => {
    const todayKey = startOfManilaDay(new Date()).getTime();
    return groupByDueDay(assignments.filter((a) => !isDoneStatus(a.status)))
      .filter((d) => d.day.getTime() >= todayKey);
  }, [assignments]);
  const noData = tasksFailed && !cleaningTasksData;

  // ── Report an Issue → live report_issue (feeds Owner Maintenance) ──
  const { data: havensData } = useGetHavensQuery({});
  const havenOptions = toRows(havensData).map((h) => ({
    value: String(h.uuid_id || h.id || ""),
    label: String(h.haven_name || h.name || "Haven"),
  }));
  const [submitReport, { isLoading: submittingIssue }] = useSubmitReportMutation();
  // "My reports" on Report an Issue — the server returns only this cleaner's own.
  const { data: myReportsRes } = useGetReportsQuery({}, { skip: activeNav !== "Report an Issue", pollingInterval: 60000 });
  const myReports = ((myReportsRes as { data?: { report_id: string; issue_type: string; specific_location: string; status: string; created_at: string }[] } | undefined)?.data ?? []).slice(0, 15);
  // Set when "Report Issue" is clicked from a specific assignment card, so
  // the report stays linked to that cleaning task instead of only the haven.
  const [issueAssignmentId, setIssueAssignmentId] = useState<string | null>(null);

  const submitIssue = async () => {
    if (!issueForm.haven || !issueForm.type || !issueForm.priority) {
      toast.error("Select a haven, issue type, and priority");
      return;
    }
    if (!cleanerId) { toast.error("Session not ready — please re-login"); return; }
    try {
      await submitReport({
        haven_id: issueForm.haven,
        issue_type: issueForm.type,
        priority_level: issueForm.priority,
        specific_location: issueForm.location,
        issue_description: issueForm.description,
        user_id: cleanerId,
        booking_cleaning_id: issueAssignmentId ?? undefined,
      }).unwrap();
      setIssueSubmitted(true);
      toast.success("Issue reported");
    } catch { toast.error("Could not submit the report"); }
  };

  // Notifications + Messages (live, session-scoped). Polled every 30s so a
  // new cleaning assignment (or a rejected-inspection note) shows up without
  // the cleaner having to manually refresh — matches the interval already
  // used elsewhere in the admin side for the same kind of live feed.
  const { data: notifRes } = useGetNotificationsQuery({}, { pollingInterval: 30000 });
  const [markNotificationsRead] = useUpdateNotificationsMutation();
  const notifications: Notification[] = notifRes ?? [];
  const unreadCount = notifications.filter((n) => !n.read).length;

  // Toast the moment a NEW cleaning assignment notification appears in a poll
  // — not on every unread notification (that would re-toast the same one
  // every 30s) and not on first load (that would toast every existing
  // unread notification the instant the page opens).
  const [seenNotificationIds, setSeenNotificationIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!notifRes) return;
    if (seenNotificationIds === null) {
      // First successful fetch — just record what's already there, don't toast it.
      setSeenNotificationIds(new Set(notifRes.map((n) => n.id)));
      return;
    }
    const newOnes = notifRes.filter((n) => !seenNotificationIds.has(n.id));
    for (const n of newOnes) {
      if (n.rawType === "cleaning_assignment") {
        toast.success(n.title || "New cleaning assignment", { icon: "🧹" });
      } else if (n.rawType === "cleaning_rejected") {
        toast.error(n.title || "A task was sent back", { icon: "⚠️" });
      }
    }
    if (newOnes.length > 0) {
      setSeenNotificationIds(new Set(notifRes.map((n) => n.id)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifRes]);
  // The cleaner's one chat thread with the office (created on first load).
  // Polled on every tab so the Messages nav can show unread office replies.
  const { data: staffThreads = [] } = useGetStaffThreadsQuery(undefined, { skip: !cleanerId, pollingInterval: 30000 });
  // Only the signed-in cleaner's own thread — an Owner/CSR opening this portal
  // gets the whole office list back, and must not land in someone else's chat.
  const officeThread = staffThreads.find((t) => t.cleaner_id === cleanerId) ?? null;
  const unreadOfficeMessages = officeThread?.unread_count ?? 0;
  // Team Chat (all cleaners + office) — unread count for the nav badge.
  const { data: teamSummary } = useGetTeamChatSummaryQuery(undefined, { skip: !cleanerId, pollingInterval: 30000 });
  const teamUnread = teamSummary?.unread_count ?? 0;

  // Start and Complete show their result immediately (RTK's optimistic
  // update) and roll it back if the server refuses — so a failed request never
  // looks successful. The server message says why (not checked out yet, not
  // your task, checklist incomplete…).
  const startCleaning = async (id: string) => {
    const a = assignments.find((x) => x.id === id);
    if (a && !canStartCleaning(a)) {
      toast.error(`Guest still checked in — cleaning opens at checkout (${formatDue(a.dueAt)}) or once they're checked out`);
      return;
    }
    // Starting a room opens its checklist straight away — one click from
    // "Start" to ticking tasks, no separate checklist button.
    showChecklist(id);
    try { await startCleaningM(id).unwrap(); toast.success("Cleaning started"); }
    catch (err) { toast.error(gateErrorMessage(err, "Could not start cleaning")); }
  };

  // Which assignment's checklist is expanded inline. There's no "Cleaning
  // Checklist" button any more (owner spec, 2026-09-28: one button per room):
  // it opens when cleaning starts, via "Continue checklist", and by itself for
  // the room currently being cleaned.
  const [checklistOpenFor, setChecklistOpenFor] = useState<string | null>(null);
  const activeAssignment = assignments.find((a) => a.id === checklistOpenFor);

  // Clicking a notification marks it read and opens what it's about: a room
  // notification jumps to that room on Assignments (scrolled into view and
  // briefly highlighted, checklist open); an office message opens Messages.
  const [flashAssignmentId, setFlashAssignmentId] = useState<string | null>(null);
  const openNotification = (n: Notification) => {
    if (!n.read) markNotificationsRead({ notificationIds: [n.id], markAs: "read" });
    if (n.rawType === "staff_message") { setActiveNav("Messages"); return; }
    if (n.rawType === "team_message") { setActiveNav("Team Chat"); return; }

    const ref = bookingRefFrom(n);
    const target = ref ? assignments.find((a) => sameBookingRef(a.floor, ref)) : undefined;
    if (target) {
      setActiveNav("Assignments");
      setAssignmentFilter("all"); // a status tab must not hide the room it jumps to
      showChecklist(target.id);
      setFlashAssignmentId(target.id);
      window.setTimeout(() => {
        document.getElementById(`assignment-${target.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
      window.setTimeout(() => setFlashAssignmentId((id) => (id === target.id ? null : id)), 2200);
      return;
    }
    if (n.rawType?.startsWith("cleaning") || ref) {
      setActiveNav("Assignments");
      if (ref) toast("That room isn't on your list any more.", { icon: "ℹ️" });
    }
  };
  const inProgressId = assignments.find((a) => a.status === "in-progress")?.id ?? null;
  useEffect(() => {
    if (!checklistOpenFor && inProgressId) setChecklistOpenFor(inProgressId);
  }, [checklistOpenFor, inProgressId]);

  // ── Per-assignment checklist, photo proof and gate — the same hook the
  // phone view uses, so both agree on what's done and what's missing.
  const ck = useAssignmentChecklist(
    activeAssignment?.havenId && activeAssignment?.bookingUuid
      ? { havenId: activeAssignment.havenId, bookingUuid: activeAssignment.bookingUuid }
      : null
  );
  // English/Tagalog toggle for the checklist's category names + task text.
  // Only the fixed default-template wording is actually translated (see
  // src/lib/checklist-translations.ts) — a custom task admin adds later just
  // falls back to whatever it was typed in, since it has no dictionary entry.
  const [checklistLang, setChecklistLang] = useState<ChecklistLanguage>("en");
  // User Guide: which topic is open (one at a time).
  const [openGuideTopic, setOpenGuideTopic] = useState<string | null>(null);
  // Checklists start HIDDEN — the full list is long — and show only once the
  // cleaner opens one (Show tasks, Start, Continue, a notification). Separate
  // from checklistOpenFor, which picks the room in progress by itself; this
  // only controls what's on screen and changes nothing saved.
  const [shownChecklists, setShownChecklists] = useState<Set<string>>(() => new Set());
  const showChecklist = (id: string) => {
    setChecklistOpenFor(id);
    setShownChecklists((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };
  const toggleChecklist = (id: string) => {
    if (checklistOpenFor === id && shownChecklists.has(id)) {
      setShownChecklists((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } else {
      showChecklist(id);
    }
  };
  const checklistCategories = ck.checklist?.categories ?? [];
  // Done = ticked. Photos are separate: one per category (the finished area).
  const completedCount = ck.gate.doneTasks;
  const checklistTotal = ck.gate.totalTasks;
  const progressPercent = checklistTotal ? Math.round((completedCount / checklistTotal) * 100) : 0;
  const checklistEditable = activeAssignment?.status === "in-progress";

  // Completing only moves the task to Awaiting Inspection — it does NOT make
  // the room bookable again. The server re-verifies every task is ticked and
  // every area photographed; the client gate is only there to say what's missing before
  // the request is even sent.
  const markComplete = async (id: string) => {
    if (checklistOpenFor !== id) {
      // The gate needs this assignment's checklist loaded — open it, and let
      // the cleaner see what's outstanding before sending anything.
      showChecklist(id);
      toast("Review the checklist — tick every task and add a photo of each area.", { icon: "📋" });
      return;
    }
    if (!ck.gate.ok) {
      toast.error(ck.gate.error || "Finish the checklist first");
      return;
    }
    try {
      await completeCleaningM(id).unwrap();
      toast.success("Sent for inspection");
    } catch (err) {
      ck.refetch();
      toast.error(gateErrorMessage(err, "Could not mark complete"));
    }
  };

  // The ONE action a room card offers, by state (owner spec, 2026-09-28):
  //   guest still in      → nothing (the card says when it opens)
  //   ready to clean      → Start cleaning (starts + opens the checklist)
  //   cleaning            → Continue checklist / Fix & continue (sent back)
  //   checklist open      → nothing here; the sticky bar at the bottom of the
  //                         checklist carries progress and "Send for inspection"
  //   with the office     → status only
  // `fromDashboard` jumps to Assignments so the checklist is where they land.
  type CardAssignment = (typeof assignments)[number];
  // Status tabs on the Assignments page.
  const [assignmentFilter, setAssignmentFilter] = useState<"all" | AssignmentGroup>("all");
  const groupCounts = useMemo(() => {
    const counts: Record<AssignmentGroup, number> = { "in-progress": 0, pending: 0, "awaiting-inspection": 0, ready: 0 };
    for (const a of assignments) counts[assignmentGroup(a.status)] += 1;
    return counts;
  }, [assignments]);
  const shownAssignments = assignmentFilter === "all"
    ? assignments
    : assignments.filter((a) => assignmentGroup(a.status) === assignmentFilter);
  const renderMainAction = (a: CardAssignment, fromDashboard = false) => {
    const cs = a.status;
    const base = "inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white cursor-pointer";
    if (cs === "pending" && !a.accepted) {
      return (
        <>
          <button type="button" disabled={accepting} onClick={() => acceptRoom(a.id)}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
            style={{ background: "#059669" }}>
            <CheckCircle2 className="w-4 h-4" />Accept
          </button>
          <button type="button" aria-expanded={declineFor === a.id}
            onClick={() => { if (fromDashboard) setActiveNav("Assignments"); setDeclineFor(declineFor === a.id ? null : a.id); setDeclineReason(""); }}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold border cursor-pointer"
            style={{ color: "#991b1b", borderColor: "#fecaca", backgroundColor: declineFor === a.id ? "#fef2f2" : "#ffffff" }}>
            <X className="w-4 h-4" />Reject
          </button>
        </>
      );
    }
    if (cs === "pending") {
      // Before checkout the button is shown greyed out with when it opens,
      // so cleaners can always see where Start cleaning is.
      if (!canStartCleaning(a)) {
        return (
          <button type="button" disabled title="Opens once the guest has checked out"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold cursor-not-allowed"
            style={{ background: "#ece5d4", color: "#8B6344" }}>
            <Clock className="w-4 h-4" />Start cleaning · from {formatDue(a.dueAt)}
          </button>
        );
      }
      return (
        <button type="button" className={base} style={{ background: "#1f1b16" }}
          onClick={() => { if (fromDashboard) setActiveNav("Assignments"); startCleaning(a.id); }}>
          <Circle className="w-4 h-4" />Start cleaning
        </button>
      );
    }
    if (cs === "in-progress") {
      // On the Assignments page the Show/Hide tasks button opens this room's checklist.
      if (!fromDashboard && checklistOpenFor === a.id) return null;
      return (
        <button type="button" className={base} style={{ background: "#B07848" }}
          onClick={() => { if (fromDashboard) setActiveNav("Assignments"); showChecklist(a.id); }}>
          <CheckSquare className="w-4 h-4" />{a.inspectionNote ? "Fix & continue" : "Continue checklist"}
        </button>
      );
    }
    if (cs === "awaiting-inspection") {
      return <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border" style={{ backgroundColor: "#ede9fe", color: "#5b21b6", borderColor: "#c4b5fd" }}><Clock className="w-3.5 h-3.5" />Waiting for confirmation</span>;
    }
    return <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}><CheckCircle2 className="w-3.5 h-3.5" />Done</span>;
  };

  const reportIssueFor = (a: CardAssignment) => {
    setIssueAssignmentId(a.id);
    setIssueForm((prev) => ({ ...prev, haven: a.havenId || prev.haven }));
    setActiveNav("Report an Issue");
  };

  const toggleChecklistItem = async (taskId: string, completed: boolean) => {
    if (!checklistEditable) {
      toast.error("Start cleaning this room first — tasks are ticked while it's In Progress.");
      return;
    }
    const res = await ck.toggleTask(taskId, completed);
    if (!res.ok) toast.error(res.error || "Could not save that task");
    else if (res.autoCompleted) toast.success("All tasks done — room completed and sent for checking");
  };

  // One photo per category: the finished area.
  const pickChecklistPhoto = (category: string) => {
    if (!checklistEditable) {
      toast.error("Start cleaning this room first — photos are added while it's In Progress.");
      return;
    }
    const f = document.createElement("input");
    f.type = "file";
    f.accept = "image/png,image/jpeg,image/gif,image/webp";
    f.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const res = await ck.uploadPhoto(category, file);
      if (res.ok && res.autoCompleted) toast.success("All tasks done — room completed and sent for checking");
      else if (res.ok) toast.success("Photo attached");
      else toast.error(res.error || "Could not upload photo");
    };
    f.click();
  };

  return (
    <div className="min-h-screen cleaner-dashboard-root" style={{ backgroundColor: "#ffffff" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist+Mono:wght@400;500&display=swap');
        /* The 1.1x zoom is a desktop-only polish — on phones it shrinks the
           usable viewport and causes text/cards to overflow or crowd. */
        @media (min-width: 1024px) {
          .cleaner-dashboard-root { zoom: 1.1; }
        }
      `}</style>
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 w-64 z-50 flex flex-col transition-transform duration-300 lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}
        style={{ backgroundColor: "#1f1b16", borderRight: "1px solid rgba(250,247,241,0.1)" }}
      >
        <div className="px-2 py-1 flex items-center justify-between border-b" style={{ borderColor: "rgba(250,247,241,0.1)" }}>
          <Link href="/rooms" className="flex items-center min-w-0 flex-1">
            <DluxMark layout="compact" accent="gold" dark width={180} ambient={false} />
          </Link>
          <button onClick={() => setSidebarOpen(false)} aria-label="Close menu" className="lg:hidden cursor-pointer" style={{ color: "#6b5040" }}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-3 border-b" style={{ borderColor: "rgba(250,247,241,0.1)" }}>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full" style={{ backgroundColor: "#D4A96A20", color: "#D4A96A" }}>
            <span className="w-1.5 h-1.5 rounded-full bg-current" />
            Cleaner Portal
          </span>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            if (!item.children) {
              const isActive = activeNav === item.label;
              return (
                <button key={item.label}
                  onClick={() => { setActiveNav(item.label); setSidebarOpen(false); }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm cursor-pointer"
                  style={{ backgroundColor: isActive ? "#B0784816" : "transparent", color: isActive ? "#E6CFA6" : "#A89080", fontWeight: isActive ? 600 : 500 }}
                  onMouseEnter={(e) => { if (!isActive) (e.currentTarget as HTMLElement).style.backgroundColor = "#2f2114"; }}
                  onMouseLeave={(e) => { if (!isActive) (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}>
                  <Icon className="w-[18px] h-[18px] flex-shrink-0" strokeWidth={isActive ? 2 : 1.5} style={{ color: isActive ? "#D4A96A" : "#8C7660" }} />
                  {item.label}
                  {(() => {
                    const badge = item.label === "Messages" ? unreadOfficeMessages : item.label === "Team Chat" ? teamUnread : 0;
                    return badge > 0 ? (
                      <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center"
                        title={`${badge} unread message${badge === 1 ? "" : "s"}`}
                        style={{ backgroundColor: "#D4A96A", color: "#1f1b16" }}>
                        {badge}
                      </span>
                    ) : isActive ? <span className="ml-auto w-1.5 h-1.5 rounded-full" style={{ backgroundColor: "#D4A96A" }} /> : null;
                  })()}
                </button>
              );
            }
            // Expandable group (Tasks, Support) — collapsed by default. The
            // group header itself is never "active"; only its children are.
            const isOpen = !!openGroups[item.label];
            const childActive = item.children.some((c) => c.label === activeNav);
            return (
              <div key={item.label}>
                <button
                  onClick={() => toggleGroup(item.label)}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm cursor-pointer"
                  style={{ backgroundColor: childActive ? "#B0784816" : "transparent", color: childActive ? "#E6CFA6" : "#A89080", fontWeight: childActive ? 600 : 500 }}
                  onMouseEnter={(e) => { if (!childActive) (e.currentTarget as HTMLElement).style.backgroundColor = "#2f2114"; }}
                  onMouseLeave={(e) => { if (!childActive) (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}>
                  <Icon className="w-[18px] h-[18px] flex-shrink-0" strokeWidth={childActive ? 2 : 1.5} style={{ color: childActive ? "#D4A96A" : "#8C7660" }} />
                  {item.label}
                  {isOpen ? <ChevronDown className="ml-auto w-3.5 h-3.5 flex-shrink-0" /> : <ChevronRight className="ml-auto w-3.5 h-3.5 flex-shrink-0" />}
                </button>
                {isOpen && (
                  <div className="mt-0.5 ml-4 pl-3 space-y-0.5 border-l" style={{ borderColor: "rgba(250,247,241,0.12)" }}>
                    {item.children.map((child) => {
                      const ChildIcon = child.icon;
                      const isActive = activeNav === child.label;
                      return (
                        <button key={child.label}
                          onClick={() => { setActiveNav(child.label); setSidebarOpen(false); }}
                          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-all text-sm cursor-pointer"
                          style={{ backgroundColor: isActive ? "#B0784816" : "transparent", color: isActive ? "#E6CFA6" : "#A89080", fontWeight: isActive ? 600 : 500 }}
                          onMouseEnter={(e) => { if (!isActive) (e.currentTarget as HTMLElement).style.backgroundColor = "#2f2114"; }}
                          onMouseLeave={(e) => { if (!isActive) (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}>
                          <ChildIcon className="w-4 h-4 flex-shrink-0" strokeWidth={isActive ? 2 : 1.5} style={{ color: isActive ? "#D4A96A" : "#8C7660" }} />
                          {child.label}
                          {isActive && <span className="ml-auto w-1.5 h-1.5 rounded-full" style={{ backgroundColor: "#D4A96A" }} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <div className="px-3 py-4 border-t" style={{ borderColor: "rgba(250,247,241,0.1)" }}>
          {/* Account card — clicking it opens Profile (owner spec, 2026-09-22),
              instead of Profile living in the nav list as its own row. Sign
              out is a separate hit target so a tap meant for the card can't
              accidentally sign the cleaner out. */}
          <button type="button" onClick={() => { setActiveNav("Profile"); setSidebarOpen(false); }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-colors text-left"
            style={{ backgroundColor: activeNav === "Profile" ? "#B0784825" : "rgba(250,247,241,0.1)" }}
            onMouseEnter={(e) => { if (activeNav !== "Profile") (e.currentTarget as HTMLElement).style.backgroundColor = "rgba(250,247,241,0.16)"; }}
            onMouseLeave={(e) => { if (activeNav !== "Profile") (e.currentTarget as HTMLElement).style.backgroundColor = "rgba(250,247,241,0.1)"; }}>
            <Avatar className="w-8 h-8 flex-shrink-0">
              <AvatarFallback className="text-xs font-bold" style={{ backgroundColor: "#D4A96A", color: "#2C1F14" }}>{me.initials}</AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-white text-sm font-medium truncate">{me.name}</p>
              <p className="text-xs truncate" style={{ color: "#6b5040" }}>{me.email}</p>
            </div>
            <span role="button" tabIndex={0} aria-label="Sign out"
              onClick={(e) => { e.stopPropagation(); confirmSignOut("/admin/login"); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); confirmSignOut("/admin/login"); } }}
              className="cursor-pointer p-1 -m-1 flex-shrink-0">
              <LogOut className="w-4 h-4 flex-shrink-0" style={{ color: "#6b5040" }} />
            </span>
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="lg:pl-64 flex flex-col min-h-screen">
        {/* Header */}
        <header className="px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 border-b"
          style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4", height: 72, fontFamily: "'Geist', system-ui, sans-serif" }}>
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <button onClick={() => setSidebarOpen(true)} aria-label="Open menu" className="lg:hidden p-2 rounded-lg cursor-pointer flex-shrink-0" style={{ color: "#6b6358" }}>
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex flex-col gap-1 min-w-0">
              <div className="hidden sm:flex items-center gap-2" style={{ fontSize: 12, color: "#8a8276" }}>
                <span className="inline-flex items-center gap-1.5" style={{ padding: "2px 8px", background: "rgba(212,169,106,0.22)", color: "#8a6a2f", fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                  <span style={{ width: 5, height: 5, background: "#d4a96a", borderRadius: "50%" }} />
                  Cleaner
                </span>
                <span>Housekeeping &middot; {assignments.length} assigned</span>
              </div>
              <h1 className="truncate" style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 24, lineHeight: 1, letterSpacing: "-0.01em", margin: 0, color: "#1f1b16" }}>{activeNav}</h1>
            </div>
          </div>
          <div className="flex items-center flex-shrink-0" style={{ gap: 6 }}>
            {(() => {
              const total = todays.length;
              const doneN = todaysDone;
              const pct = total ? Math.round((doneN / total) * 100) : 0;
              return (
                <div className="hidden md:flex items-center gap-2.5" style={{ padding: "8px 14px", border: "1px solid #ece5d4", fontSize: 12, color: "#6b6358" }}>
                  <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace" }}>{doneN} / {total}</span>
                  <span style={{ position: "relative", width: 60, height: 3, background: "#ece5d4" }}>
                    <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct}%`, background: "#d4a96a" }} />
                  </span>
                  <span>complete</span>
                </div>
              );
            })()}
            <span className="hidden md:block" style={{ width: 1, height: 24, background: "#e8e1d2", margin: "0 8px" }} />
            <button onClick={() => setActiveNav("Notifications")} title="Notifications" className="relative p-2.5 rounded-lg cursor-pointer transition-colors" style={{ color: "#6b6358" }}
              onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#f3eee2"} onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute flex items-center justify-center" style={{
                  top: 2, right: 2, minWidth: 16, height: 16, padding: "0 3px",
                  background: "#d4a96a", color: "#2c1f14", borderRadius: 999, border: "2px solid #fff",
                  fontSize: 9, fontWeight: 700, lineHeight: 1,
                }}>
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>
            <button type="button" onClick={() => setActiveNav("Profile")} title="Profile" className="flex items-center gap-2.5 rounded-lg cursor-pointer transition-colors" style={{ padding: "6px 12px 6px 6px", background: "transparent", border: 0 }}
              onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#f3eee2"} onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
              <span className="flex-shrink-0" style={{ width: 28, height: 28, borderRadius: "50%", background: "#d4a96a", color: "#2c1f14", display: "grid", placeItems: "center", fontFamily: "'Instrument Serif', Georgia, serif", fontSize: 14 }}>{me.initials.slice(0, 1)}</span>
              <span className="hidden sm:flex flex-col items-start" style={{ lineHeight: 1.2 }}>
                <span style={{ fontSize: 13, color: "#1f1b16" }}>{me.name}</span>
                <span style={{ fontSize: 11, color: "#8a8276" }}>{me.role || "Cleaner"}</span>
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 overflow-auto">

          {/* A failed poll is never papered over. With no data at all the views
              below say they couldn't load (rather than "no assignments"); with
              stale data they keep showing it under this banner. */}
          {tasksFailed && (activeNav === "Dashboard" || activeNav === "Assignments" || activeNav === "My Schedule") && (
            <div role="alert" className="flex items-center gap-3 border px-4 py-3 mb-5 text-sm"
              style={{ backgroundColor: "#fef3c7", borderColor: "#f5d9a8", color: "#92400e" }}>
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {isAccountDeactivatedError(tasksError) ? (<>
                <span className="flex-1">This account has been deactivated. Please contact the office.</span>
                <button type="button" onClick={() => signOut({ callbackUrl: "/admin/login" })} className="px-3 py-1.5 text-xs font-semibold text-white cursor-pointer" style={{ background: "#92400e" }}>
                  Sign out
                </button>
              </>) : (<>
                <span className="flex-1">
                  {noData ? "Couldn't load your assignments." : "Couldn't refresh your assignments — showing the last update."}
                </span>
                <button type="button" onClick={() => refetchTasks()} className="px-3 py-1.5 text-xs font-semibold text-white cursor-pointer" style={{ background: "#92400e" }}>
                  Try again
                </button>
              </>)}
            </div>
          )}

          {/* ── Dashboard ── */}
          {/* Every room assigned to this cleaner (today and upcoming), grouped by
              day, each with what to do next — no separate checklist panel; the
              checklist opens from the room itself once cleaning starts. */}
          {activeNav === "Dashboard" && (() => {
            const toClean = assignments.filter((x) => !isDoneStatus(x.status));
            const dueToday = todays.filter((x) => !isDoneStatus(x.status));
            const finished = assignments.filter((x) => isDoneStatus(x.status));
            const days = groupByDueDay(assignments);
            const dash = (n: number) => (tasksLoading || noData ? "—" : n);
            const nextStepFor = (x: CardAssignment) => {
              const locked = x.status === "pending" && !canStartCleaning(x);
              if (x.status === "ready") return { text: "Approved — nothing more to do", color: "#065f46" };
              if (x.status === "awaiting-inspection") return { text: "Sent — the office is checking", color: "#5b21b6" };
              if (x.status === "in-progress") return { text: x.inspectionNote ? "Office asked for a fix — open the room" : "In progress — tick tasks and add area photos", color: "#8a6a2f" };
              if (!x.accepted) return { text: "New room — Accept or Reject it", color: "#065f46" };
              if (locked) return { text: `Guest still in — you can start from ${formatDue(x.dueAt)}`, color: "#92400e" };
              return { text: "Guest has left — ready to start", color: "#b45309" };
            };
            return (<>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
              {[
                { label: "Rooms to clean", hint: "Assigned to you, not finished", value: dash(toClean.length), icon: ClipboardList, iconBg: "#F7F0E3", iconColor: "#B07848" },
                { label: "Due today",      hint: "Guest checks out today",        value: dash(dueToday.length), icon: Clock,        iconBg: "#fef3c7", iconColor: "#d97706" },
                { label: "Sent or done",   hint: "Finished by you",               value: dash(finished.length), icon: CheckCircle2, iconBg: "#d1fae5", iconColor: "#059669" },
                { label: "Open issues",    hint: "Problems you reported",         value: dash(openIssueCount),  icon: AlertCircle,  iconBg: "#ffedd5", iconColor: "#ea580c" },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div key={card.label} className="border p-4" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ backgroundColor: card.iconBg }}>
                        <Icon className="w-[18px] h-[18px]" strokeWidth={1.75} style={{ color: card.iconColor }} />
                      </div>
                      <p style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 26, fontWeight: 500, letterSpacing: "-0.02em", lineHeight: 1, color: "#1f1b16" }}>{card.value}</p>
                    </div>
                    <p className="text-sm font-semibold mt-2" style={{ color: "#1f1b16" }}>{card.label}</p>
                    <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{card.hint}</p>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between mb-3">
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Your cleanings</h2>
              <button onClick={() => setActiveNav("Assignments")} className="text-sm font-medium cursor-pointer" style={{ color: "#8a6a2f" }}>Open Assignments →</button>
            </div>

            {tasksLoading ? (
              <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>Loading your cleanings…</p>
            ) : noData ? null : days.length === 0 ? (
              <div className="border p-8 text-center" style={{ borderColor: "#ece5d4" }}>
                <CheckCircle2 className="w-8 h-8 mx-auto mb-2" style={{ color: "#059669" }} />
                <p className="text-sm font-semibold" style={{ color: "#1f1b16" }}>No rooms assigned right now</p>
                <p className="text-xs mt-1" style={{ color: "#8B6344" }}>New rooms appear here as soon as the office assigns them to you.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {days.map((day) => (
                  <div key={day.day.getTime()} className="border overflow-hidden" style={{ borderColor: day.isToday ? "#D4BFA0" : "#ece5d4" }}>
                    <div className="flex items-center justify-between px-5 py-2.5 border-b" style={{ backgroundColor: day.isToday ? "#F7F0E3" : "#FAF7F1", borderColor: "#ece5d4" }}>
                      <p className="font-bold text-sm" style={{ color: "#8a6a2f" }}>
                        {day.isToday ? "Today · " : day.isTomorrow ? "Tomorrow · " : ""}
                        {day.day.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}
                      </p>
                      <span className="text-xs" style={{ color: "#8B6344" }}>{day.tasks.length} {day.tasks.length === 1 ? "room" : "rooms"}</span>
                    </div>
                    <div>
                      {day.tasks.map((x, i) => {
                        const st = statusConfig[x.status] || statusConfig.pending;
                        const next = nextStepFor(x);
                        return (
                          <div key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4"
                            style={{ borderTop: i ? "1px solid #F7F0E3" : "none", boxShadow: `inset 3px 0 0 ${st.dot}` }}>
                            <div className="flex-1 min-w-[16rem]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>{x.room}</span>
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full" style={{ backgroundColor: st.bg, color: st.color }}>
                                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.dot }} />{st.label}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs mt-1" style={{ color: "#8B6344" }}>
                                <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" />
                                  {x.dueAt ? x.dueAt.toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" }) : "—"} checkout
                                </span>
                                {x.guestCount && <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" />{x.guestCount}</span>}
                                <span>{x.floor}</span>
                              </div>
                              <p className="text-sm font-medium mt-1.5" style={{ color: next.color }}>{next.text}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              {renderMainAction(x, true)}
                              <button type="button" onClick={() => setActiveNav("Assignments")}
                                className="text-xs font-medium cursor-pointer underline underline-offset-2" style={{ color: "#8B6344" }}>
                                Details
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>);
          })()}

          {/* ── Assignments (renamed from "My Assignment"; property location is
              now inline per task below instead of its own page) ── */}
          {activeNav === "Assignments" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Assignments</h2>
                  <p className="text-sm" style={{ color: "#8B6344" }}>
                    {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
                    {" · "}{assignments.filter((a) => !isDoneStatus(a.status)).length} to do
                  </p>
                </div>
              </div>
              {tasksLoading ? (
                <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>Loading your assignments…</p>
              ) : !noData && assignments.length === 0 ? (
                <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>
                  No rooms assigned to you yet. New assignments appear here as soon as a booking is confirmed.
                </p>
              ) : null}
              {assignments.length > 0 && (
                <div>
                  {/* Every status as a tile with its count, all in view. Click a
                      tile to show only that status; click again for everything. */}
                  <div role="tablist" aria-label="Filter by status" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {ASSIGNMENT_GROUPS.map((key) => {
                      const active = assignmentFilter === key;
                      const cfg = statusConfig[key];
                      const count = groupCounts[key];
                      return (
                        <button key={key} type="button" role="tab" aria-selected={active}
                          onClick={() => setAssignmentFilter(active ? "all" : key)}
                          className="flex items-center gap-3 px-4 py-3 text-left border rounded-xl cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? cfg.bg : "#ffffff",
                            borderColor: active ? cfg.dot : "#E0CEB8",
                            borderWidth: active ? 2 : 1,
                            opacity: count === 0 && !active ? 0.6 : 1,
                          }}>
                          <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: cfg.dot }} />
                          <span className="flex-1 min-w-0 text-sm font-semibold leading-tight" style={{ color: active ? cfg.color : "#1f1b16" }}>{cfg.label}</span>
                          <span className="text-2xl font-semibold leading-none flex-shrink-0" style={{ color: cfg.color }}>{count}</span>
                        </button>
                      );
                    })}
                  </div>
                  {assignmentFilter !== "all" && (
                    <button type="button" onClick={() => setAssignmentFilter("all")}
                      className="mt-2 text-sm font-semibold underline underline-offset-2 cursor-pointer" style={{ color: "#8a6a2f" }}>
                      Show all rooms ({assignments.length})
                    </button>
                  )}
                </div>
              )}
              {assignments.length > 0 && shownAssignments.length === 0 && (
                <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>
                  Nothing here right now.
                </p>
              )}
              {shownAssignments.map((a, i) => {
                const cs = a.status;
                const st = statusConfig[cs] || statusConfig.pending;
                const opensLater = cs === "pending" && !canStartCleaning(a);
                const group = assignmentGroup(cs);
                // A labelled divider wherever the status changes, so each
                // status reads as its own section.
                const startsGroup = i === 0 || assignmentGroup(shownAssignments[i - 1].status) !== group;
                const groupCfg = statusConfig[group];
                return (
                  <Fragment key={a.id}>
                  {startsGroup && (
                    <div className="flex items-center gap-2 pt-2">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: groupCfg.dot }} />
                      <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: groupCfg.color }}>{groupCfg.label}</span>
                      <span className="text-xs" style={{ color: "#8B6344" }}>· {groupCounts[group]}</span>
                      <span className="flex-1 h-px" style={{ backgroundColor: "#ece5d4" }} />
                    </div>
                  )}
                  <div id={`assignment-${a.id}`} className="border p-5 transition-shadow hover:shadow-md"
                    style={{
                      borderColor: cs === "in-progress" ? "#D4BFA0" : "#E0CEB8", borderLeftWidth: "4px", borderLeftColor: st.dot,
                      scrollMarginTop: 90,
                      // Briefly ring the card a notification just opened.
                      boxShadow: flashAssignmentId === a.id ? "0 0 0 3px #d4a96a" : undefined,
                      transition: "box-shadow .4s ease",
                    }}>
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-bold text-sm" style={{ color: "#1a1a1a" }}>{a.room}</h3>
                          {a.priority === "high" && (
                            <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>High Priority</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs" style={{ color: "#8B6344" }}>
                          <Building2 className="w-3 h-3" />{a.floor}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full flex-shrink-0" style={{ backgroundColor: st.bg }}>
                        <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.dot }} />
                        <span className="text-xs font-semibold" style={{ color: st.color }}>{st.label}</span>
                      </div>
                    </div>
                    {(() => {
                      // One sentence: what this cleaner should do with this room now.
                      const next = cs === "ready"
                        ? { text: "Approved by the office — nothing more to do.", bg: "#d1fae5", fg: "#065f46" }
                        : cs === "awaiting-inspection"
                          ? { text: "Sent — the office is checking your work. Nothing to do for now.", bg: "#ede9fe", fg: "#5b21b6" }
                          : cs === "in-progress"
                            ? { text: a.inspectionNote ? "The office asked for a fix — see the note below, then finish the checklist." : "You're cleaning this room — tick the tasks and add the area photos.", bg: "#F7F0E3", fg: "#8a6a2f" }
                            : !a.accepted
                              ? { text: "New room for you — please Accept or Reject it.", bg: "#ecfdf5", fg: "#065f46" }
                            : opensLater
                              ? { text: `Guest still checked in — you can start from ${formatDue(a.dueAt)}.`, bg: "#fef3c7", fg: "#92400e" }
                              : { text: "Guest has left — press Start cleaning when you begin.", bg: "#fef3c7", fg: "#92400e" };
                      return (
                        <div className="text-sm font-medium px-3 py-2 mb-3" style={{ backgroundColor: next.bg, color: next.fg }}>
                          {next.text}
                        </div>
                      );
                    })()}
                    <div className="flex items-center gap-2 text-sm mb-2" style={{ color: "#5a4a3a" }}>
                      <Clock className="w-4 h-4" style={{ color: "#8a6a2f" }} />{a.timeSlot}
                    </div>
                    {a.guestCount && (
                      <div className="flex items-center gap-2 text-sm mb-2" style={{ color: "#5a4a3a" }}>
                        <Users className="w-4 h-4" style={{ color: "#8a6a2f" }} />Expected guests: {a.guestCount}
                      </div>
                    )}
                    {/* Property location, inline per task (owner spec, 2026-09-22) —
                        replaces the old standalone Property Location page. */}
                    <div className="flex items-center justify-between gap-3 text-sm mb-3">
                      <div className="flex items-center gap-2 min-w-0" style={{ color: "#5a4a3a" }} title={PROPERTY_NAME}>
                        <MapPin className="w-4 h-4 flex-shrink-0" style={{ color: "#8a6a2f" }} />
                        <span className="truncate">{PROPERTY_ADDRESS}</span>
                      </div>
                      <button type="button" onClick={() => window.open(propertyDirectionsUrl, "_blank", "noopener")}
                        className="text-xs font-medium cursor-pointer flex-shrink-0" style={{ color: "#8a6a2f" }}>
                        Get Directions
                      </button>
                    </div>
                    {a.notes && (
                      <div className="rounded-xl p-3 mb-3 border" style={{ backgroundColor: "#F7F0E3", borderColor: "#ece5d4" }}>
                        <p className="text-xs" style={{ color: "#6b5040" }}>{a.notes}</p>
                      </div>
                    )}
                    {a.inspectionNote && cs === "in-progress" && (
                      <div className="rounded-xl p-3 mb-3 border" style={{ backgroundColor: "#ede9fe", borderColor: "#c4b5fd" }}>
                        <p className="text-xs font-semibold mb-0.5" style={{ color: "#5b21b6" }}>Sent back by admin — needs fixing:</p>
                        <p className="text-xs" style={{ color: "#5b21b6" }}>{a.inspectionNote}</p>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {renderMainAction(a)}
                        {/* No task list until the room is started — Start cleaning
                            opens it; after that it can be hidden and shown again. */}
                        {cs !== "pending" && (() => {
                          const visible = checklistOpenFor === a.id && shownChecklists.has(a.id);
                          return (
                            <button type="button" onClick={() => toggleChecklist(a.id)}
                              aria-expanded={visible}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold cursor-pointer border"
                              style={{ color: "#8a6a2f", borderColor: "#D4BFA0", backgroundColor: "#FAF7F1" }}>
                              {visible
                                ? <><ChevronDown className="w-4 h-4" />Hide tasks</>
                                : <><ChevronRight className="w-4 h-4" />Show tasks{checklistOpenFor === a.id && checklistTotal > 0 ? ` (${completedCount}/${checklistTotal})` : ""}</>}
                            </button>
                          );
                        })()}
                      </div>
                      <div className="flex items-center gap-4">
                        {cs === "pending" && a.accepted && (
                          <button type="button" onClick={() => { setDeclineFor(declineFor === a.id ? null : a.id); setDeclineReason(""); }}
                            className="text-xs font-medium cursor-pointer underline underline-offset-2" style={{ color: "#991b1b" }}>
                            Can&apos;t make it any more?
                          </button>
                        )}
                        {/* A quiet link, not a button — problems can come up at
                            any step, but they're not the next thing to do. */}
                        <button type="button" onClick={() => reportIssueFor(a)}
                          className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer underline underline-offset-2"
                          style={{ color: "#8B6344" }}>
                          <AlertCircle className="w-3.5 h-3.5" />Report a problem
                        </button>
                      </div>
                    </div>

                    {cs === "pending" && declineFor === a.id && (
                      <div className="mt-3 border p-4" style={{ borderColor: "#fecaca", backgroundColor: "#fef2f2" }}>
                        <p className="text-sm font-semibold" style={{ color: "#991b1b" }}>Reject this room?</p>
                        <p className="text-xs mt-0.5" style={{ color: "#7f1d1d" }}>
                          It goes back to the office and they&apos;ll assign another cleaner. You&apos;re not penalised, but you won&apos;t jump the queue for the next room either.
                        </p>
                        <div className="flex flex-wrap gap-1.5 mt-3">
                          {["I'm sick", "Schedule conflict", "Emergency", "Too far today"].map((r) => (
                            <button key={r} type="button" onClick={() => setDeclineReason(r)}
                              className="px-2.5 py-1 text-xs border cursor-pointer"
                              style={{ borderColor: declineReason === r ? "#991b1b" : "#fecaca", backgroundColor: declineReason === r ? "#991b1b" : "#fff", color: declineReason === r ? "#fff" : "#991b1b" }}>
                              {r}
                            </button>
                          ))}
                        </div>
                        <input value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} placeholder="Reason (optional)"
                          className="w-full mt-2 border px-3 py-2 text-sm outline-none" style={{ borderColor: "#fecaca", backgroundColor: "#fff" }} />
                        <div className="flex justify-end gap-2 mt-3">
                          <button type="button" onClick={() => setDeclineFor(null)} className="px-3 py-1.5 text-sm cursor-pointer" style={{ color: "#8B6344" }}>Cancel</button>
                          <button type="button" disabled={declining} onClick={() => sendDecline(a.id)}
                            className="px-4 py-1.5 text-sm font-semibold text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#991b1b" }}>
                            {declining ? "Sending…" : "Reject room"}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Cleaning Checklist — inline, scoped to this assignment.
                        Opens on Start, on "Continue checklist", or by itself
                        for the room being cleaned. */}
                    {cs !== "pending" && checklistOpenFor === a.id && shownChecklists.has(a.id) && (
                      <div className="mt-4 pt-4 border-t" style={{ borderColor: "#F7F0E3" }}>
                        <div className="border p-5 mb-4" style={{ borderColor: "#ece5d4" }}>
                          <div className="flex items-center justify-between mb-2 gap-2">
                            <span className="text-sm font-semibold" style={{ color: "#1f1b16" }}>Your progress</span>
                            <div className="flex items-center gap-3">
                              <span className="text-sm font-bold" style={{ color: "#8a6a2f" }}>{progressPercent}%</span>
                              {/* English/Tagalog toggle — only the fixed default-template
                                  wording is translated; a custom task admin adds shows as typed. */}
                              <button type="button" onClick={() => setChecklistLang((l) => (l === "en" ? "tl" : "en"))}
                                className="flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full cursor-pointer flex-shrink-0"
                                style={{ color: "#8a6a2f", border: "1px solid #D4BFA0", backgroundColor: "#FAF7F1" }}>
                                <Languages className="w-3.5 h-3.5" />{checklistLang === "en" ? "Tagalog" : "English"}
                              </button>
                            </div>
                          </div>
                          <div className="w-full rounded-full h-3 overflow-hidden" style={{ backgroundColor: "#E0CEB8" }}>
                            <div className="h-3 rounded-full transition-all duration-500" style={{ width: `${progressPercent}%`, background: "#d4a96a" }} />
                          </div>
                          {(() => {
                            const areas = ck.gate.categories.length;
                            const photographed = areas - ck.gate.missingPhotos.length;
                            const sent = cs === "awaiting-inspection" || cs === "ready";
                            const steps = [
                              { label: "Tick every task", count: `${completedCount}/${checklistTotal}`, done: checklistTotal > 0 && completedCount === checklistTotal },
                              { label: "Add 1 photo of each area", count: `${photographed}/${areas}`, done: areas > 0 && photographed === areas },
                              { label: sent ? "Sent to the office" : "Sent to the office automatically", count: "", done: sent },
                            ];
                            return (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3">
                                {steps.map((st, i) => (
                                  <div key={i} className="flex items-center gap-2 border px-3 py-2"
                                    style={{ borderColor: st.done ? "#a7f3d0" : "#ece5d4", backgroundColor: st.done ? "#ecfdf5" : "#ffffff" }}>
                                    <span className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center flex-shrink-0"
                                      style={{ backgroundColor: st.done ? "#059669" : "#F7F0E3", color: st.done ? "#ffffff" : "#8a6a2f" }}>
                                      {st.done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
                                    </span>
                                    <span className="text-xs flex-1 min-w-0" style={{ color: st.done ? "#065f46" : "#5a4a3a" }}>{st.label}</span>
                                    {st.count && <span className="text-sm font-bold flex-shrink-0" style={{ color: st.done ? "#059669" : "#1f1b16" }}>{st.count}</span>}
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                          <p className="text-xs mt-2" style={{ color: "#8B6344" }}>
                            Click a task to tick it. Use the camera button under each area for its photo.
                          </p>
                          {!checklistEditable && (
                            <p className="text-xs mt-2" style={{ color: "#92400e" }}>
                              {cs === "awaiting-inspection" || cs === "ready"
                                ? "Sent for inspection — this checklist is locked."
                                : "Start cleaning to tick tasks and add photos."}
                            </p>
                          )}
                        </div>
                        <div className="border overflow-hidden mb-4" style={{ borderColor: "#ece5d4" }}>
                          {checklistCategories.length === 0 ? (
                            ck.loadError ? (
                              <div role="alert" className="flex items-center gap-3 px-5 py-4 text-sm" style={{ color: "#92400e" }}>
                                <span className="flex-1">Couldn&apos;t load the checklist.</span>
                                <button type="button" onClick={() => ck.refetch()} className="px-3 py-1.5 text-xs font-semibold text-white cursor-pointer" style={{ background: "#92400e" }}>Try again</button>
                              </div>
                            ) : (
                              <p className="text-sm px-5 py-4" style={{ color: "#8B6344" }}>
                                {ck.isLoading || ck.isFetching ? "Loading checklist…" : "This room has no checklist yet — ask the office to set one up."}
                              </p>
                            )
                          ) : checklistCategories.map((cat) => {
                            const photo = ck.photoFor(cat.category);
                            const upload = ck.uploadStateFor(cat.category);
                            const uploadError = ck.uploadErrorFor(cat.category);
                            return (
                            <div key={cat.category}>
                              <div className="px-3 sm:px-5 py-2 text-xs font-semibold uppercase tracking-wider" style={{ backgroundColor: "#FAF7F1", color: "#8a6a2f" }}>{translateCategory(cat.category, checklistLang)}</div>
                              {cat.tasks.map((item, idx) => {
                                const done = ck.isDone(item.id);
                                return (
                                <div key={item.id} role="checkbox" aria-checked={done} tabIndex={checklistEditable ? 0 : -1}
                                  onClick={() => toggleChecklistItem(item.id, item.completed)}
                                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleChecklistItem(item.id, item.completed); } }}
                                  className="flex items-center gap-2 sm:gap-4 px-3 sm:px-5 py-3.5 transition-colors"
                                  style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none", cursor: checklistEditable ? "pointer" : "default" }}
                                  onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                                  onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                                  <div className="w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 transition-all"
                                    aria-hidden="true"
                                    style={{ borderColor: done ? "#B07848" : "#D4BFA0", backgroundColor: done ? "#B07848" : "transparent", opacity: checklistEditable || done ? 1 : 0.5 }}>
                                    {done && <CheckCircle2 className="w-3.5 h-3.5 text-white" />}
                                  </div>
                                  <span className="text-sm flex-1 min-w-0" style={{ color: done ? "#A89080" : "#5a4a3a", textDecoration: done ? "line-through" : "none" }}>{translateTask(item.task, checklistLang)}</span>
                                  {done && <span className="hidden sm:inline text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0" style={{ backgroundColor: "#d1fae5", color: "#065f46" }}>Done</span>}
                                </div>
                                );
                              })}
                              {/* One photo for the whole area, once it's finished. */}
                              <div className="flex items-center gap-2 sm:gap-4 px-3 sm:px-5 py-3" style={{ borderTop: "1px solid #ece5d4", backgroundColor: "#FDFBF7" }}>
                                <Camera className="w-4 h-4 flex-shrink-0" style={{ color: "#8a6a2f" }} />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium" style={{ color: "#5a4a3a" }}>Photo of the finished area</p>
                                  {upload && (
                                    <p className="text-xs" style={{ color: upload === "failed" ? "#92400e" : "#8B6344" }}>
                                      {upload === "uploading" ? "Uploading photo…" : `${uploadError || "Upload failed"} — click to retry.`}
                                    </p>
                                  )}
                                </div>
                                {photo ? <ImageThumb src={photo} alt={cat.category} size={36} /> : (
                                  upload !== "uploading" && <span className="hidden sm:inline text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0" style={{ backgroundColor: "#fef3c7", color: "#92400e" }}>Photo needed</span>
                                )}
                                <button type="button"
                                  disabled={!checklistEditable || upload === "uploading"}
                                  onClick={() => pickChecklistPhoto(cat.category)}
                                  className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                  style={{
                                    color: upload === "failed" ? "#92400e" : "#8a6a2f",
                                    border: `1px solid ${upload === "failed" ? "#f5d9a8" : "#E0CEB8"}`,
                                    backgroundColor: upload === "failed" ? "#fef3c7" : "#FAF7F1",
                                  }}>
                                  {upload === "failed" ? <AlertTriangle className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                                  {upload === "uploading" ? "Uploading…" : photo ? "Replace photo" : "Add photo"}
                                </button>
                              </div>
                            </div>
                            );
                          })}
                        </div>
                        {/* Sticky finish bar — always in view while working
                            down a long checklist, so there's no scrolling back
                            up to finish. Shows progress until everything has a
                            photo, then becomes the one "Send for inspection". */}
                        {checklistEditable && checklistTotal > 0 && (
                          <div className="sticky bottom-0 z-10 -mx-5 px-5 py-3 border-t flex flex-wrap items-center justify-between gap-3"
                            style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4", boxShadow: "0 -6px 16px rgba(31,27,22,0.06)" }}>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold" style={{ color: "#1f1b16" }}>
                                {completedCount} of {checklistTotal} done
                              </p>
                              {!ck.gate.ok && (
                                <p className="text-xs" style={{ color: "#92400e" }}>{ck.gate.error}</p>
                              )}
                            </div>
                            <button type="button"
                              onClick={() => markComplete(a.id)}
                              disabled={!ck.gate.ok}
                              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer disabled:cursor-not-allowed"
                              style={{ backgroundColor: ck.gate.ok ? "#059669" : "#cfc6b6" }}>
                              <CheckCircle2 className="w-4 h-4" />Send for inspection
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  </Fragment>
                );
              })}
            </div>
          )}

          {/* ── Report an Issue ── */}
          {activeNav === "Report an Issue" && (
            <div className="max-w-2xl">
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16", marginBottom: 24 }}>Report an Issue</h2>
              {issueSubmitted ? (
                <div className="border p-8 text-center" style={{ backgroundColor: "#d1fae5", borderColor: "#6ee7b7" }}>
                  <CheckCircle2 className="w-12 h-12 mx-auto mb-3" style={{ color: "#059669" }} />
                  <p className="font-bold text-lg" style={{ color: "#065f46" }}>Issue Reported!</p>
                  <p className="text-sm mt-1 mb-4" style={{ color: "#059669" }}>The owner has been notified and will assign someone to resolve it.</p>
                  <button onClick={() => { setIssueSubmitted(false); setIssueForm({ haven: "", type: "", priority: "", location: "", description: "" }); setIssueAssignmentId(null); }}
                    className="px-5 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#059669" }}>
                    Report Another
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {[
                    { label: "Haven", field: "haven", type: "select", options: havenOptions },
                    { label: "Issue Type", field: "type", type: "select", options: ["Plumbing","Electrical","HVAC","Furniture","Appliance","Pest","General"].map((o) => ({ value: o, label: o })) },
                    { label: "Priority Level", field: "priority", type: "select", options: ["Low","Medium","High","Urgent"].map((o) => ({ value: o, label: o })) },
                    { label: "Location within Unit", field: "location", type: "text", placeholder: "e.g. Master bathroom, near sink" },
                  ].map((field) => (
                    <div key={field.field}>
                      <label className="block text-xs font-semibold mb-1.5 uppercase tracking-wider" style={{ color: "#8B6344" }}>{field.label}</label>
                      {field.type === "select" ? (
                        <div className="relative">
                          <select aria-label={String((field as { label?: string }).label ?? field.field)} value={issueForm[field.field as keyof typeof issueForm]}
                            onChange={(e) => setIssueForm(prev => ({ ...prev, [field.field]: e.target.value }))}
                            className="w-full appearance-none rounded-2xl border px-4 py-3 text-sm outline-none pr-10 cursor-pointer"
                            style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }}>
                            <option value="">Select {field.label}</option>
                            {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: "#D4BFA0" }} />
                        </div>
                      ) : (
                        <input type="text" placeholder={field.placeholder}
                          value={issueForm[field.field as keyof typeof issueForm]}
                          onChange={(e) => setIssueForm(prev => ({ ...prev, [field.field]: e.target.value }))}
                          className="w-full rounded-2xl border px-4 py-3 text-sm outline-none"
                          style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                      )}
                    </div>
                  ))}
                  <div>
                    <label className="block text-xs font-semibold mb-1.5 uppercase tracking-wider" style={{ color: "#8B6344" }}>Description</label>
                    <textarea rows={4} placeholder="Describe the issue in detail..."
                      value={issueForm.description}
                      onChange={(e) => setIssueForm(prev => ({ ...prev, description: e.target.value }))}
                      className="w-full rounded-2xl border px-4 py-3 text-sm outline-none resize-none"
                      style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                  </div>
                  <div className="rounded-xl border border-dashed p-4 text-center cursor-pointer" style={{ borderColor: "#D4BFA0", backgroundColor: "#F7F0E3" }}>
                    <Camera className="w-5 h-5 mx-auto mb-1.5" style={{ color: "#8a6a2f" }} />
                    <p className="text-sm font-medium" style={{ color: "#8a6a2f" }}>Upload Photos (optional)</p>
                    <p className="text-xs mt-0.5" style={{ color: "#D4BFA0" }}>JPG, PNG — max 5 files</p>
                  </div>
                  <button
                    onClick={submitIssue}
                    disabled={submittingIssue}
                    className="w-full py-3 rounded-2xl text-sm font-semibold text-white cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-60"
                    style={{ backgroundColor: "#1f1b16" }}>
                    {submittingIssue ? "Submitting…" : "Submit Issue Report"}
                  </button>
                </div>
              )}

              {/* What happened to the things I reported. */}
              <h3 className="text-sm font-semibold mt-8 mb-2" style={{ color: "#1f1b16" }}>My reports</h3>
              <div className="border" style={{ borderColor: "#ece5d4" }}>
                {myReports.length === 0 ? (
                  <p className="px-4 py-4 text-sm" style={{ color: "#8B6344" }}>You haven&apos;t reported anything yet.</p>
                ) : myReports.map((r, i) => {
                  const st = String(r.status || "").toLowerCase();
                  const stage = st === "resolved" || st === "closed"
                    ? { label: "Fixed ✓", fg: "#065f46", bg: "#d1fae5" }
                    : st === "in progress" ? { label: "Being fixed", fg: "#1e40af", bg: "#dbeafe" }
                    : { label: "Open", fg: "#92400e", bg: "#fef3c7" };
                  return (
                    <div key={r.report_id} className="flex items-center gap-3 px-4 py-3" style={{ borderTop: i ? "1px solid #F7F0E3" : "none" }}>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold" style={{ color: "#1a1a1a" }}>{r.issue_type}</p>
                        <p className="text-xs" style={{ color: "#8B6344" }}>
                          {r.specific_location} · {new Date(r.created_at).toLocaleDateString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" })}
                        </p>
                      </div>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-full flex-shrink-0" style={{ backgroundColor: stage.bg, color: stage.fg }}>{stage.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Notifications ── */}
          {activeNav === "Notifications" && (
            <div className="space-y-3 max-w-2xl">
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16", marginBottom: 16 }}>Notifications</h2>
              {notifications.length === 0 && (
                <p className="text-sm" style={{ color: "#8B6344" }}>No notifications yet.</p>
              )}
              {notifications.map((n) => {
                const iconMap: Record<string,{ icon: React.ElementType; color: string; bg: string }> = {
                  cleaning_assignment: { icon: ClipboardList,  color: "#8a6a2f", bg: "#F7F0E3" },
                  cleaning_reassigned: { icon: ClipboardList,  color: "#8a6a2f", bg: "#F7F0E3" },
                  cleaning_rejected:   { icon: AlertTriangle,  color: "#ea580c", bg: "#ffedd5" },
                  ReportIssue:         { icon: AlertTriangle,  color: "#ea580c", bg: "#ffedd5" },
                };
                const ic = iconMap[n.rawType ?? ""] || { icon: MessageSquare, color: "#059669", bg: "#d1fae5" };
                const Icon = ic.icon;
                return (
                  <div key={n.id} className="flex items-start gap-4 p-4 rounded-2xl border cursor-pointer transition-colors"
                    style={{ backgroundColor: !n.read ? "#FDF8F3" : "#ffffff", borderColor: !n.read ? "#D4BFA0" : "#E0CEB8" }}
                    onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                    onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = !n.read ? "#FDF8F3" : "#ffffff"}
                    role="button" tabIndex={0}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openNotification(n); } }}
                    onClick={() => openNotification(n)}>
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: ic.bg }}>
                      <Icon className="w-5 h-5" strokeWidth={1.75} style={{ color: ic.color }} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <p className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>{n.title}</p>
                        <div className="flex items-center gap-2">
                          <span className="text-xs flex-shrink-0" style={{ color: "#D4BFA0" }}>{n.timestamp}</span>
                          {!n.read && <span className="w-2 h-2 rounded-full bg-amber-500 flex-shrink-0" />}
                        </div>
                      </div>
                      <p className="text-sm" style={{ color: "#8B6344" }}>{n.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── My Schedule ── */}
          {activeNav === "My Schedule" && (
            <div className="space-y-6">
              <div>
                <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>My Schedule</h2>
                <p className="text-sm mt-1" style={{ color: "#8B6344" }}>Your cleanings, placed on the day the guest checks out.</p>
              </div>
              <CleanerCalendarCard size="desktop" />

              {/* Calendar beside the Upcoming list — the same two-column,
                  serif-headed layout the Dashboard uses. */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                <div className="space-y-4">
                  <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Calendar</h2>
                  {tasksLoading ? (
                    <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>Loading your calendar…</p>
                  ) : noData ? null : (
                    <CleanerMonthCalendar tasks={assignments} statusConfig={statusConfig} />
                  )}
                </div>

                <div className="space-y-4">
                  <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Upcoming</h2>
                  {tasksLoading ? (
                    <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>Loading your schedule…</p>
                  ) : noData ? null : (<>
                    {upcomingDays.length === 0 ? (
                      <p className="text-sm border p-5" style={{ color: "#8B6344", borderColor: "#ece5d4" }}>
                        Nothing coming up. Rooms appear here as soon as a booking is confirmed and assigned to you.
                      </p>
                    ) : upcomingDays.map((day) => (
                    <div key={day.day.getTime()} className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
                      <div className="px-5 py-3 border-b" style={{ backgroundColor: "#F7F0E3", borderColor: "#ece5d4" }}>
                        <p className="font-bold text-sm" style={{ color: "#8a6a2f" }}>
                          {day.day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                          {day.isToday ? " (Today)" : day.isTomorrow ? " (Tomorrow)" : ""}
                        </p>
                      </div>
                      <div className="divide-y" style={{ borderColor: "#F7F0E3" }}>
                        {day.tasks.map((task) => {
                          const st = statusConfig[task.status] || statusConfig.pending;
                          return (
                            <div key={task.id} className="flex items-center gap-3 px-5 py-3.5 transition-colors"
                              onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                              onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                              <Clock className="w-4 h-4 flex-shrink-0" style={{ color: "#D4BFA0" }} />
                              <span className="text-sm flex-1 min-w-0" style={{ color: "#5a4a3a" }}>
                                {task.room} — {task.dueAt ? task.dueAt.toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" }) : "—"}
                                <span style={{ color: "#8B6344" }}> · {task.floor}{task.guestCount ? ` · ${task.guestCount}` : ""}</span>
                              </span>
                              <span className="text-xs font-semibold px-2.5 py-1 rounded-full flex-shrink-0" style={{ backgroundColor: st.bg, color: st.color }}>{st.label}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    ))}
                  </>)}
                </div>
              </div>
            </div>
          )}

          {/* ── Room Stock — count room supplies and ask for what's low ── */}
          {activeNav === "Room Stock" && (
            <div className="max-w-3xl">
              <RoomStockCleaner lang={checklistLang} />
            </div>
          )}

          {/* ── User Guide ── */}
          {activeNav === "User Guide" && (
            <div className="space-y-4">
              <div className="mb-6">
                <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>User Guide</h2>
                <p className="text-sm mt-0.5" style={{ color: "#8B6344" }}>Click a topic to see the steps. Each one has a button that takes you to the right page.</p>
              </div>
              {cleanerId && <GuideAssessment key={cleanerId} cleanerId={cleanerId} lang={checklistLang} onLangChange={setChecklistLang} />}
              <p className="text-xs font-semibold uppercase tracking-wider pt-2" style={{ color: "#8a6a2f" }}>How to use the portal</p>
              <div className="flex flex-col gap-3">
                {guideTopics.map((topic) => {
                  const Icon = topic.icon;
                  const open = openGuideTopic === topic.title;
                  return (
                    <div key={topic.title} className="border" style={{ borderColor: open ? "#D4BFA0" : "#ece5d4", backgroundColor: "#ffffff" }}>
                      <button type="button" aria-expanded={open}
                        onClick={() => setOpenGuideTopic(open ? null : topic.title)}
                        className="w-full flex items-center gap-4 p-4 text-left cursor-pointer"
                        style={{ backgroundColor: open ? "#FDFBF7" : "transparent" }}>
                        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: "#F7F0E3" }}>
                          <Icon className="w-5 h-5" strokeWidth={1.75} style={{ color: "#8a6a2f" }} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-sm" style={{ color: "#1a1a1a" }}>{topic.title}</p>
                          <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{topic.desc}</p>
                        </div>
                        {open ? <ChevronDown className="w-5 h-5 flex-shrink-0" style={{ color: "#8a6a2f" }} /> : <ChevronRight className="w-5 h-5 flex-shrink-0" style={{ color: "#D4BFA0" }} />}
                      </button>
                      {open && (
                        <div className="px-4 pb-4" style={{ paddingLeft: 72 }}>
                          <ol className="flex flex-col gap-2.5">
                            {topic.steps.map((step, i) => (
                              <li key={i} className="flex items-start gap-2.5 text-sm" style={{ color: "#3d3328" }}>
                                <span className="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center flex-shrink-0 mt-px" style={{ backgroundColor: "#B07848", color: "#ffffff" }}>{i + 1}</span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ol>
                          <button type="button"
                            onClick={() => { setActiveNav(topic.goTo); setSidebarOpen(false); }}
                            className="inline-flex items-center gap-1.5 mt-4 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
                            style={{ backgroundColor: "#1f1b16" }}>
                            {topic.goLabel} <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Team Chat — every cleaner + the office in one room ── */}
          {activeNav === "Team Chat" && (
            <div>
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16", marginBottom: 4 }}>Team Chat</h2>
              <p className="text-sm mb-4" style={{ color: "#8B6344" }}>
                Talk with the other cleaners and the office — tell everyone what the unit needs, post stock updates, and mark needs handled once sorted.
              </p>
              <TeamChat lang={checklistLang === "tl" ? "tl" : "en"} onOpenStock={() => setActiveNav("Room Stock")} />
            </div>
          )}

          {/* ── Messages — chat with the office (Owner/CSR) ── */}
          {activeNav === "Messages" && (
            <div className="max-w-2xl">
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16", marginBottom: 4 }}>Messages</h2>
              <p className="text-sm mb-4" style={{ color: "#8B6344" }}>
                Chat with the D&apos;Lux office. Everyone in the office (Owner and CSR) can see and answer your messages.
              </p>
              <div className="border flex flex-col" style={{ borderColor: "#ece5d4", height: 560 }}>
                <div className="px-4 py-3 border-b" style={{ borderColor: "#ece5d4" }}>
                  <p className="text-sm font-semibold" style={{ color: "#1f1b16" }}>D&apos;Lux Office</p>
                  <p className="text-xs" style={{ color: "#8B6344" }}>Owner &amp; CSR</p>
                </div>
                {officeThread?.conversation_id ? (
                  <StaffChatThread
                    className="flex-1"
                    conversationId={officeThread.conversation_id}
                    emptyHint="No messages yet. Ask the office anything — supplies, access, a problem in a room."
                  />
                ) : (
                  <p className="p-4 text-sm" style={{ color: "#8B6344" }}>
                    {cleanerId ? "Opening your conversation with the office…" : "Sign in with a cleaner account to message the office."}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ── Profile ── */}
          {activeNav === "Profile" && (
            <div className="max-w-2xl">
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16", marginBottom: 24 }}>My Profile</h2>
              <div className="border p-6 mb-4" style={{ borderColor: "#ece5d4" }}>
                <div className="flex items-center gap-4 mb-6">
                  <div className="w-16 h-16 rounded-2xl flex items-center justify-center text-lg font-bold" style={{ backgroundColor: "#D4A96A", color: "#2C1F14" }}>{me.initials}</div>
                  <div>
                    <p style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>{me.name}</p>
                    <p className="text-sm" style={{ color: "#8B6344" }}>Housekeeping Staff</p>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full mt-1" style={{ backgroundColor: "#d1fae5", color: "#065f46" }}>
                      <span className="w-1.5 h-1.5 rounded-full bg-current" />Active
                    </span>
                  </div>
                </div>
                <div className="space-y-3">
                  {[
                    { icon: Mail,   label: "Email", value: me.email || "—" },
                    { icon: Shield, label: "Role",  value: "Cleaner — Housekeeping Staff" },
                  ].map((row) => {
                    const Icon = row.icon;
                    return (
                      <div key={row.label} className="flex items-center gap-3 py-2 border-t" style={{ borderColor: "#F7F0E3" }}>
                        <Icon className="w-4 h-4 flex-shrink-0" style={{ color: "#D4BFA0" }} />
                        <span className="text-xs font-semibold w-16 flex-shrink-0" style={{ color: "#8B6344" }}>{row.label}</span>
                        <span className="text-sm" style={{ color: "#1a1a1a" }}>{row.value}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
              {/* The account itself is created by the Owner/CSR; the cleaner
                  edits their own contact details and password from here. */}
              <StaffAccountPanel size="desktop" />
            </div>
          )}

        </main>
      </div>
    </div>
  );
}
