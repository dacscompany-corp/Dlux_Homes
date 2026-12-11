"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { confirmSignOut } from "@/components/SignOutConfirm";
import Link from "next/link";
import DluxMark from "@/components/brand/DluxMark";
import toast from "react-hot-toast";
import ImageThumb from "@/components/ImageThumb";
import { imageFileError } from "@/lib/validateImageFile";
import { securityDepositFor, DEPOSIT_DEFAULT } from "@/lib/pricing";
import { useGetBookingsQuery, useUpdateBookingStatusMutation } from "@/redux/api/bookingsApi";
import { useGetHavensQuery } from "@/redux/api/roomApi";
import { useGetBookingPaymentsQuery, useUpdateBookingPaymentMutation } from "@/redux/api/bookingPaymentsApi";
import { useGetActivityLogsQuery } from "@/redux/api/activityLogApi";
import { useGetCleaningTasksQuery } from "@/redux/api/cleanersApi";
import { useGetNotificationsQuery, useUpdateNotificationsMutation, useGetGuestInquiriesQuery } from "@/redux/api/notificationsApi";
import { useGetStaffThreadsQuery, useGetTeamChatSummaryQuery } from "@/redux/api/messagesApi";
import OfficeStaffInbox from "@/components/admin/messages/OfficeStaffInbox";
import TeamChat from "@/components/admin/messages/TeamChat";
import { RoomStockAdmin } from "@/components/admin/owners/RoomStockAdmin";
import { useGetRestockRequestsQuery } from "@/redux/api/cleanersApi";
import GuestInquiriesPanel from "@/components/admin/GuestInquiriesPanel";
import StaffAccountPanel from "@/components/admin/cleaners/StaffAccountPanel";
import RealtimeAlerts, { GUEST_INQUIRY_TYPE } from "@/components/admin/RealtimeAlerts";
import PromotionModal, { type PromotionFormState } from "@/components/admin/PromotionModal";
import {
  getDeposits, getDeliverables, getDiscounts,
  updateDepositStatus, markBookingDeliverablesDelivered,
  createDiscount, toggleDiscountStatus, deleteDiscount,
  approveDownPaymentByBookingId, updateDepositStatusByBookingId,
  getPromotions, createPromotion, updatePromotion, deletePromotion, togglePromotionStatus,
  type PromotionRecord,
} from "@/app/admin/csr/actions";
import NewBookingWizard from "@/components/admin/NewBookingWizard";
import CsrCleaningBoard from "@/components/admin/CsrCleaningBoard";
import { stayKind, fmt12h, COLOR as STAY_COLOR, type StayKind } from "@/lib/ownerCalendarDay";

// Stay-type chips on the booking calendar — same colours as the Owner calendar.
const STAY_STYLE: Record<StayKind, { label: string; short: string; bg: string; fg: string; icon: string }> = {
  daycation:   { label: "Daycation",   short: "Day",       bg: STAY_COLOR.day,   fg: "#2c1f14", icon: "☀" },
  nightcation: { label: "Nightcation", short: "Night",     bg: STAY_COLOR.night, fg: "#faf7f1", icon: "☾" },
  overnight:   { label: "Overnight",   short: "Overnight", bg: STAY_COLOR.full,  fg: "#ffffff", icon: "★" },
};
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  LayoutDashboard, CalendarDays, MessageSquare, Bell,
  Menu, X, LogOut, Check, XCircle, Eye, UserCheck, UserMinus,
  Clock, Users, ChevronDown, CreditCard, Package, Wrench,
  BarChart2, MapPin, Plus, FileText, AlertCircle,
  Mail, Shield, PhilippinePeso, CheckCircle2, Trash2,
  Pencil, ImageIcon, MessageCircleQuestion, Sparkles, PackageSearch, Boxes,
} from "lucide-react";
import { useSignedInStaff } from "@/components/admin/useSignedInStaff";

// PromotionRecord types start_date/end_date as string, but server actions return
// raw pg rows where TIMESTAMP columns are Date objects (no JSON serialization
// in between) — normalize either shape to a yyyy-mm-dd <input type="date"> value.
function toDateInputValue(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return d.toISOString().slice(0, 10);
}

const navItems = [
  { icon: LayoutDashboard, label: "Overview" },
  { icon: CalendarDays,    label: "Bookings" },
  { icon: CreditCard,      label: "Payments" },
  { icon: Package,         label: "Operations" },
  { icon: MessageCircleQuestion, label: "Guest Inquiries" },
  { icon: MessageSquare,   label: "Messages" },
  { icon: BarChart2,       label: "Activity" },
];

const statusConfig: Record<string, { label: string; color: string; bg: string; dot: string }> = {
  pending:       { label: "Pending",     color: "#92400e", bg: "#fef3c7", dot: "#f59e0b" },
  cancelled:     { label: "Cancelled",  color: "#6b7280", bg: "#f3f4f6", dot: "#9ca3af" },
  "awaiting-payment": { label: "Awaiting Payment", color: "#9a3412", bg: "#ffedd5", dot: "#f97316" },
  "down-paid":   { label: "Down Paid",   color: "#3730a3", bg: "#e0e7ff", dot: "#6366f1" },
  confirmed:     { label: "Confirmed",   color: "#B07848", bg: "#F7F0E3", dot: "#B07848" },
  "checked-in":  { label: "Checked In", color: "#065f46", bg: "#d1fae5", dot: "#10b981" },
  "checked-out": { label: "Checked Out",color: "#374151", bg: "#f3f4f6", dot: "#9ca3af" },
  rejected:      { label: "Rejected",   color: "#991b1b", bg: "#fee2e2", dot: "#ef4444" },
};

const calendarDays = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

// Normalize an RTK/fetch result to an array of rows, whether it arrives as a
// bare array, a { data: [...] } envelope, or undefined/error object.
function toRows(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v as Record<string, unknown>[];
  const d = (v as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(d) ? (d as Record<string, unknown>[]) : [];
}

export default function CSRDashboard() {
  // The signed-in account — shown in the sidebar, header and Profile.
  const me = useSignedInStaff("CSR");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeNav, setActiveNav] = useState("Overview");
  const [bkTab, setBkTab] = useState<"all" | "calendar">("all");
  const [payTab, setPayTab] = useState<"payments" | "deposits" | "discounts" | "promotions">("payments");
  const [opsTab, setOpsTab] = useState<"deliverables" | "cleaning" | "roomstock" | "inventory">("cleaning");
  const [msgTab, setMsgTab] = useState<"team" | "private">("team");
  const [filterStatus, setFilterStatus] = useState("all");

  // Live clock for the header (Manila time — the property's timezone). Was a
  // hardcoded "10:09" next to a made-up "29° · Sunny" weather chip.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Booking calendar month (was hardcoded to April 2026).
  const [calMonth, setCalMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [calSelected, setCalSelected] = useState<number | null>(null);

  // Sub-tab bar (design: active = ink, inactive = outlined)
  const SubTabs = ({ tabs, active, onPick }: { tabs: { id: string; label: string }[]; active: string; onPick: (id: string) => void }) => (
    <div className="flex flex-wrap" style={{ gap: 6, marginBottom: 24 }}>
      {tabs.map((t) => {
        const on = active === t.id;
        return (
          <button key={t.id} type="button" onClick={() => onPick(t.id)}
            style={{ padding: "9px 16px", border: `1px solid ${on ? "#1f1b16" : "#e0d8c8"}`, fontFamily: "inherit", fontSize: 13, cursor: "pointer", background: on ? "#1f1b16" : "transparent", color: on ? "#faf7f1" : "#6b6358" }}>
            {t.label}
          </button>
        );
      })}
    </div>
  );
  const PanelHead = ({ title, sub }: { title: string; sub: string }) => (
    <div style={{ marginBottom: 22 }}>
      <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 26, lineHeight: 1, letterSpacing: "-0.01em", color: "#1f1b16", margin: 0 }}>{title}</h2>
      <p style={{ fontSize: 13, color: "#8a8276", margin: "10px 0 0" }}>{sub}</p>
    </div>
  );

  // ── Live bookings + status workflow ──
  const { data: session } = useSession();
  const { data: bookingsData, refetch: refetchBookings } = useGetBookingsQuery();
  // Owner-configured security deposit tiers, for securityDepositFor() in the
  // check-in modal below. Single-property app, so this is just the one haven.
  const { data: havensData } = useGetHavensQuery({});
  const h0 = ((havensData as Record<string, unknown>[] | undefined)?.[0] as Record<string, unknown>) || {};
  const depositRates = {
    securityDeposit: h0.security_deposit != null ? Number(h0.security_deposit) : undefined,
    depositTier1Amount: h0.deposit_tier1_amount != null ? Number(h0.deposit_tier1_amount) : undefined,
    depositTier2Amount: h0.deposit_tier2_amount != null ? Number(h0.deposit_tier2_amount) : undefined,
    depositTier3Amount: h0.deposit_tier3_amount != null ? Number(h0.deposit_tier3_amount) : undefined,
    depositTier4Amount: h0.deposit_tier4_amount != null ? Number(h0.deposit_tier4_amount) : undefined,
  };
  const [newBookingOpen, setNewBookingOpen] = useState(false);
  const [updateBookingStatus, { isLoading: bookingUpdating }] = useUpdateBookingStatusMutation();
  const [rejectModal, setRejectModal] = useState<{ open: boolean; id: string; reason: string }>({ open: false, id: "", reason: "" });
  const [viewBooking, setViewBooking] = useState<{ displayId: string; guest: string; email: string; room: string; checkIn: string; stayType: string; amount: number; status: string } | null>(null);

  // Backend statuses → UI statuses the design expects
  // "on-going" = down payment approved, awaiting final approval — NOT yet checked in.
  // "approved" is only "confirmed" once the down payment is approved; until then
  // it's "awaiting-payment" (host pre-approved, guest hasn't paid yet).
  const normalizeStatus = (s: string, ps = "") =>
    s === "completed" ? "checked-out"
      : s === "on-going" ? "down-paid"
      : s === "approved" ? (ps.startsWith("approved") ? "confirmed" : "awaiting-payment")
      : s;

  const rawBookings = toRows(bookingsData);
  const bookings = rawBookings.map((b) => ({
    id: String(b.id || b.booking_id || ""),            // UUID — used by status mutations
    displayId: String(b.booking_id || b.id || ""),     // friendly BK-… id for display
    guest: `${b.guest_first_name ?? ""} ${b.guest_last_name ?? ""}`.trim() || "Guest",
    room: String(b.room_name ?? "—"),
    checkIn: b.check_in_date ? new Date(String(b.check_in_date)).toLocaleDateString() : "—",
    stayType: b.check_in_time && b.check_out_time ? `${b.check_in_time}–${b.check_out_time}` : "Stay",
    amount: Number(b.total_amount ?? b.down_payment ?? 0),
    downPayment: Number(b.down_payment ?? 0),
    remaining: Number(b.remaining_balance ?? 0),
    deposit: Number(b.security_deposit ?? 0),         // stored at booking time; the server splits on this
    paymentStatus: String(b.payment_status ?? ""),
    status: normalizeStatus(String(b.status ?? "pending"), String(b.payment_status ?? "")),
    email: String(b.guest_email ?? ""),
    rawCheckIn: b.check_in_date,
    rawCheckOut: b.check_out_date,
    checkInTime: String(b.check_in_time ?? ""),
    checkOutTime: String(b.check_out_time ?? ""),
  }));

  const setStatus = async (id: string, status: string, okMsg: string, rejection_reason?: string) => {
    try {
      await updateBookingStatus({ id, status, ...(rejection_reason ? { rejection_reason } : {}) }).unwrap();
      toast.success(okMsg);
    } catch { toast.error("Action failed. Please try again."); }
  };
  // Two-step approval: 1) approve the down payment, 2) approve the booking.
  const [approval, setApproval] = useState<{ open: boolean; step: 1 | 2; id: string; displayId: string; guest: string; amount: number; downPayment: number; busy: boolean }>(
    { open: false, step: 1, id: "", displayId: "", guest: "", amount: 0, downPayment: 0, busy: false }
  );
  const openApproval = (b: { id: string; displayId: string; guest: string; amount: number; downPayment: number }) =>
    setApproval({ open: true, step: 1, id: b.id, displayId: b.displayId, guest: b.guest, amount: b.amount, downPayment: b.downPayment, busy: false });
  // Resume a down-paid booking straight at step 2 (down payment already approved).
  const openApprovalFinal = (b: { id: string; displayId: string; guest: string; amount: number; downPayment: number }) =>
    setApproval({ open: true, step: 2, id: b.id, displayId: b.displayId, guest: b.guest, amount: b.amount, downPayment: b.downPayment, busy: false });
  const approveDownStep = async () => {
    setApproval((a) => ({ ...a, busy: true }));
    try {
      await approveDownPaymentByBookingId(approval.id);
      toast.success("Down payment approved");
      setApproval((a) => ({ ...a, step: 2, busy: false }));
    } catch { toast.error("Could not approve down payment"); setApproval((a) => ({ ...a, busy: false })); }
  };
  const approveFinalStep = async () => {
    setApproval((a) => ({ ...a, busy: true }));
    try {
      await updateBookingStatus({ id: approval.id, status: "approved" }).unwrap();
      toast.success("Booking approved");
      setApproval({ open: false, step: 1, id: "", displayId: "", guest: "", amount: 0, downPayment: 0, busy: false });
    } catch { toast.error("Could not approve booking"); setApproval((a) => ({ ...a, busy: false })); }
  };
  const rejectBooking   = (id: string) => setRejectModal({ open: true, id, reason: "" });
  const submitReject    = async () => {
    await setStatus(rejectModal.id, "rejected", "Booking rejected", rejectModal.reason.trim() || "Rejected by CSR");
    setRejectModal({ open: false, id: "", reason: "" });
  };
  const checkOutBooking = (id: string) => setStatus(id, "completed", "Guest checked out");

  // Check-in collects the remaining balance + refundable deposit, then
  // flips the booking to checked-in. updateDepositStatusByBookingId settles the
  // balance on booking_payments and records the deposit as held. Deposit
  // scales with nights booked (securityDepositFor()) — carried in state so
  // confirmCheckIn and the modal display don't need to re-derive it.
  const [checkIn, setCheckIn] = useState<{ open: boolean; id: string; displayId: string; guest: string; remaining: number; deposit: number; method: string; busy: boolean }>(
    { open: false, id: "", displayId: "", guest: "", remaining: 0, deposit: DEPOSIT_DEFAULT, method: "Cash", busy: false }
  );
  const nightsBetween = (a: unknown, b: unknown) => {
    if (!a || !b) return 0;
    const ms = new Date(String(b)).getTime() - new Date(String(a)).getTime();
    return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86400000)) : 0;
  };
  const openCheckIn = (b: { id: string; displayId: string; guest: string; remaining: number; deposit: number; rawCheckIn?: unknown; rawCheckOut?: unknown }) =>
    setCheckIn({ open: true, id: b.id, displayId: b.displayId, guest: b.guest, remaining: Math.max(0, b.remaining), deposit: b.deposit > 0 ? b.deposit : securityDepositFor(nightsBetween(b.rawCheckIn, b.rawCheckOut), undefined, depositRates), method: "Cash", busy: false });
  const confirmCheckIn = async () => {
    if (checkIn.busy) return;
    setCheckIn((c) => ({ ...c, busy: true }));
    try {
      const collected = checkIn.remaining + checkIn.deposit;
      // Records the deposit as held and settles any outstanding balance.
      await updateDepositStatusByBookingId(checkIn.id, "Paid", undefined, undefined, collected, checkIn.method, "csr");
      await updateBookingStatus({ id: checkIn.id, status: "checked-in" }).unwrap();
      toast.success("Checked in — balance & deposit collected");
      setCheckIn({ open: false, id: "", displayId: "", guest: "", remaining: 0, deposit: DEPOSIT_DEFAULT, method: "Cash", busy: false });
      refetchBookings();
    } catch {
      toast.error("Could not complete check-in");
      setCheckIn((c) => ({ ...c, busy: false }));
    }
  };

  const filteredBookings = bookings.filter((b) => filterStatus === "all" || b.status === filterStatus);

  const todayStr = new Date().toDateString();
  const sameDay = (d: unknown) => !!d && new Date(String(d)).toDateString() === todayStr;
  const stats = {
    todayCheckIns:  bookings.filter((b) => sameDay(b.rawCheckIn) && ["confirmed", "checked-in"].includes(b.status)).length,
    todayCheckOuts: bookings.filter((b) => sameDay(b.rawCheckOut) && ["checked-in", "checked-out"].includes(b.status)).length,
    pending: bookings.filter((b) => b.status === "pending").length,
    activeGuests: bookings.filter((b) => b.status === "checked-in").length,
  };

  // Activity Logs — live employee activity feed
  const { data: activityRes } = useGetActivityLogsQuery({});
  const activityLogs = toRows(activityRes).map((l, i) => ({
    id: String(l.id ?? i),
    action: String(l.description || l.activity_type || "Activity"),
    time: l.created_at ? new Date(String(l.created_at)).toLocaleString() : "",
    type: String(l.activity_type || "booking").toLowerCase(),
  }));

  // Inventory — live stock list (full CRUD via /api/inventory)
  const [inventory, setInventory] = useState<{ id: string; item: string; haven: string; qty: number; minQty: number; unit: string; price: number; status: string }[]>([]);
  const reloadInventory = () =>
    fetch("/api/inventory")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => {
        setInventory(toRows(j.data).map((it) => {
          const qty = Number(it.current_stock ?? 0);
          const min = Number(it.minimum_stock ?? 0);
          return {
            id: String(it.item_id ?? ""),
            item: String(it.item_name ?? "Item"),
            haven: String(it.category ?? "—"),
            qty,
            minQty: min,
            unit: String(it.unit_type ?? "pcs"),
            price: Number(it.price_per_unit ?? 0),
            status: qty <= 0 ? "out" : qty < min ? "low" : "ok",
          };
        }));
      })
      .catch(() => {});
  useEffect(() => { reloadInventory(); }, []);

  // Inventory — Add Item + Restock
  const INVENTORY_CATEGORIES = ["Guest Amenities", "Bathroom Supplies", "Cleaning Supplies", "Linens & Bedding", "Kitchen Supplies", "Add ons"];
  const [invModal, setInvModal] = useState(false);
  const [invSaving, setInvSaving] = useState(false);
  const emptyInv = { item_name: "", category: "Guest Amenities", current_stock: "", minimum_stock: "", unit_type: "pcs", price_per_unit: "" };
  const [invForm, setInvForm] = useState(emptyInv);
  const submitInventory = async () => {
    if (!invForm.item_name.trim() || invForm.current_stock === "" || invForm.minimum_stock === "") {
      toast.error("Please fill in item name, stock, and minimum stock."); return;
    }
    setInvSaving(true);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_name: invForm.item_name.trim(),
          category: invForm.category,
          current_stock: Number(invForm.current_stock),
          minimum_stock: Number(invForm.minimum_stock),
          unit_type: invForm.unit_type.trim() || "pcs",
          price_per_unit: invForm.price_per_unit ? Number(invForm.price_per_unit) : 0,
        }),
      });
      if (!res.ok) throw new Error();
      toast.success("Inventory item added");
      setInvModal(false); setInvForm(emptyInv); reloadInventory();
    } catch { toast.error("Could not add item"); }
    finally { setInvSaving(false); }
  };
  const [restockModal, setRestockModal] = useState<{ open: boolean; item: typeof inventory[number] | null; qty: string }>({ open: false, item: null, qty: "" });
  const submitRestock = async () => {
    const it = restockModal.item;
    if (!it) return;
    const add = Number(restockModal.qty);
    if (!Number.isFinite(add) || add <= 0) { toast.error("Enter a quantity to add."); return; }
    try {
      const res = await fetch("/api/inventory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: it.id, item_name: it.item, category: it.haven,
          current_stock: it.qty + add, minimum_stock: it.minQty,
          unit_type: it.unit, price_per_unit: it.price,
        }),
      });
      if (!res.ok) throw new Error();
      toast.success(`Restocked +${add} ${it.unit}`);
      setRestockModal({ open: false, item: null, qty: "" }); reloadInventory();
    } catch { toast.error("Could not restock item"); }
  };

  // Payments — live payment submissions + verify/reject
  const { data: paymentsData } = useGetBookingPaymentsQuery();
  const [updateBookingPayment, { isLoading: paymentUpdating }] = useUpdateBookingPaymentMutation();
  const normalizePaymentStatus = (s: string) =>
    s.startsWith("approved") ? "verified" : s.startsWith("rejected") ? "rejected" : s.startsWith("pending") ? "pending" : s;
  const payments = toRows(paymentsData).map((p) => {
    const rawStatus = String(p.payment_status ?? "");
    const total = Number(p.total_amount ?? 0);
    const down = Number(p.down_payment ?? 0);
    // A down-payment submission is for the down payment, not the whole stay —
    // showing total_amount made every pending proof look like a full payment.
    const isDown = rawStatus.includes("down") || (!rawStatus.includes("full") && down > 0 && down < total);
    return {
    id: String(p.id ?? ""),
    booking: String(p.booking_id ?? "—"),
    guest: `${p.guest_first_name ?? ""} ${p.guest_last_name ?? ""}`.trim() || "Guest",
    amount: isDown ? down : total,
    total,
    kind: isDown ? "Down payment" : "Full payment",
    method: String(p.payment_method ?? "—"),
    proof: p.payment_proof_url ? "View proof" : "—",
    proofUrl: String(p.payment_proof_url ?? ""),
    rawStatus: String(p.payment_status ?? ""),
    status: normalizePaymentStatus(String(p.payment_status ?? "pending")),
    date: p.created_at ? new Date(String(p.created_at)).toLocaleDateString() : "—",
    };
  });
  // The DB constraint requires approved_down_payment / approved_full_payment, not a bare "approved".
  const verifyPayment = async (id: string, rawStatus: string) => {
    const target = rawStatus.includes("full") ? "approved_full_payment" : "approved_down_payment";
    try { await updateBookingPayment({ id, payment_status: target }).unwrap(); toast.success("Payment verified"); }
    catch { toast.error("Could not verify payment"); }
  };
  const rejectPayment = async (id: string) => {
    try { await updateBookingPayment({ id, payment_status: "rejected" }).unwrap(); toast.success("Payment rejected"); }
    catch { toast.error("Could not reject payment"); }
  };

  // Deposits / Deliverables / Discounts — CSR server actions
  const [deposits, setDeposits] = useState<{ id: string; uuid: string; booking: string; guest: string; amount: number; status: string; released: string | null }[]>([]);
  const [deliverables, setDeliverables] = useState<{ id: string; bookingUuid: string; booking: string; guest: string; item: string; status: string; date: string }[]>([]);
  const [discounts, setDiscounts] = useState<{ id: string; code: string; type: string; value: number; uses: number; limit: number; status: string; expires: string }[]>([]);
  const reloadDeposits = () => getDeposits().then((rows) => setDeposits(rows.map((d) => ({
    id: d.deposit_id || d.id, uuid: d.id, booking: d.booking_id, guest: d.guest,
    amount: Number(d.deposit_amount || 0),
    status: d.status === "Paid" ? "held" : d.status === "Returned" ? "released" : d.status.toLowerCase(),
    released: d.returned_at ? new Date(d.returned_at).toLocaleDateString() : null,
  })))).catch(() => {});
  const reloadDeliverables = () => getDeliverables().then((rows) => setDeliverables(rows.map((d) => ({
    id: d.deliverable_id || d.id, bookingUuid: d.booking_uuid, booking: d.booking_id, guest: d.guest,
    item: d.items?.length ? (d.items.length === 1 ? d.items[0].name : `${d.items.length} items`) : "—",
    status: (d.overall_status || "pending").toLowerCase(), date: d.checkin_date,
  })))).catch(() => {});
  const reloadDiscounts = () => getDiscounts().then((rows) => setDiscounts(rows.map((d) => ({
    id: d.id, code: d.discount_code, type: d.discount_type === "percentage" ? "percent" : "flat",
    value: Number(d.discount_value || 0), uses: Number(d.used_count || 0), limit: Number(d.max_uses || 0),
    status: d.active ? "active" : "inactive", expires: d.expires_at ? new Date(d.expires_at).toLocaleDateString() : "—",
  })))).catch(() => {});
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const reloadPromotions = () => getPromotions().then(setPromotions).catch(() => {});
  useEffect(() => { reloadDeposits(); reloadDeliverables(); reloadDiscounts(); reloadPromotions(); }, []);

  const employeeId = (session?.user as { id?: string } | undefined)?.id;
  const releaseDeposit = async (uuid: string) => {
    try { await updateDepositStatus(uuid, "Returned", employeeId); toast.success("Deposit released"); reloadDeposits(); }
    catch { toast.error("Could not release deposit"); }
  };
  const markDelivered = async (bookingUuid: string) => {
    try { await markBookingDeliverablesDelivered(bookingUuid); toast.success("Marked as delivered"); reloadDeliverables(); }
    catch { toast.error("Could not update deliverable"); }
  };
  const toggleDiscount = async (id: string, currentlyActive: boolean) => {
    try { await toggleDiscountStatus(id, !currentlyActive, employeeId); toast.success(currentlyActive ? "Discount deactivated" : "Discount activated"); reloadDiscounts(); }
    catch { toast.error("Could not update discount"); }
  };
  const removeDiscount = async (id: string) => {
    try { await deleteDiscount(id, employeeId); toast.success("Discount deleted"); reloadDiscounts(); }
    catch { toast.error("Could not delete discount"); }
  };

  // Discount create modal
  const [discountModal, setDiscountModal] = useState(false);
  const [discountSaving, setDiscountSaving] = useState(false);
  const emptyDiscount = { code: "", name: "", discount_type: "percentage" as "percentage" | "fixed", discount_value: "", max_uses: "", start_date: "", end_date: "" };
  const [discountForm, setDiscountForm] = useState(emptyDiscount);
  const submitDiscount = async () => {
    if (!discountForm.code.trim() || !discountForm.name.trim() || !discountForm.discount_value || !discountForm.start_date || !discountForm.end_date) {
      toast.error("Please fill in code, name, value, and the date range."); return;
    }
    setDiscountSaving(true);
    try {
      await createDiscount({
        code: discountForm.code.trim().toUpperCase(),
        name: discountForm.name.trim(),
        discount_type: discountForm.discount_type,
        discount_value: Number(discountForm.discount_value),
        max_uses: discountForm.max_uses ? Number(discountForm.max_uses) : undefined,
        start_date: discountForm.start_date,
        end_date: discountForm.end_date,
        employeeId,
      });
      toast.success("Discount code created");
      setDiscountModal(false); setDiscountForm(emptyDiscount); reloadDiscounts();
    } catch { toast.error("Could not create discount"); }
    finally { setDiscountSaving(false); }
  };

  // Promotions (auto-displayed banners — separate from Discount Codes above)
  const togglePromotion = async (id: string, currentlyActive: boolean) => {
    try { await togglePromotionStatus(id, !currentlyActive); toast.success(currentlyActive ? "Promotion deactivated" : "Promotion activated"); reloadPromotions(); }
    catch { toast.error("Could not update promotion"); }
  };
  const removePromotion = async (id: string) => {
    try { await deletePromotion(id); toast.success("Promotion deleted"); reloadPromotions(); }
    catch { toast.error("Could not delete promotion"); }
  };

  // Promotion create/edit modal
  const [promotionModal, setPromotionModal] = useState(false);
  const [promotionSaving, setPromotionSaving] = useState(false);
  const [editingPromotionId, setEditingPromotionId] = useState<string | null>(null);
  const emptyPromotion: PromotionFormState = { title: "", description: "", discount_type: "", discount_value: "", start_date: "", end_date: "", applies_to: [], redemption: "automatic", discount_code: "", per_night: false, max_discount: "" };
  const [promotionForm, setPromotionForm] = useState<PromotionFormState>(emptyPromotion);
  const [promotionImage, setPromotionImage] = useState<File | null>(null);
  const openCreatePromotion = () => { setEditingPromotionId(null); setPromotionForm(emptyPromotion); setPromotionImage(null); setPromotionModal(true); };
  const openEditPromotion = (p: PromotionRecord) => {
    setEditingPromotionId(p.id);
    setPromotionForm({
      title: p.title, description: p.description || "",
      discount_type: p.discount_type || "", discount_value: p.discount_value != null ? String(p.discount_value) : "",
      start_date: toDateInputValue(p.start_date), end_date: toDateInputValue(p.end_date),
      applies_to: p.applies_to ?? [],
      redemption: p.redemption ?? "automatic",
      discount_code: p.discount_code ?? "",
      per_night: p.per_night ?? false,
      max_discount: p.max_discount != null ? String(p.max_discount) : "",
    });
    setPromotionImage(null);
    setPromotionModal(true);
  };
  const submitPromotion = async () => {
    if (!promotionForm.title.trim() || !promotionForm.start_date || !promotionForm.end_date) {
      toast.error("Please fill in the title and the date range."); return;
    }
    if (promotionImage) {
      const err = imageFileError(promotionImage);
      if (err) { toast.error(err); return; }
    }
    setPromotionSaving(true);
    try {
      const fd = new FormData();
      fd.set("title", promotionForm.title.trim());
      fd.set("description", promotionForm.description.trim());
      fd.set("discount_type", promotionForm.discount_type);
      fd.set("discount_value", promotionForm.discount_value);
      fd.set("start_date", promotionForm.start_date);
      fd.set("end_date", promotionForm.end_date);
      // Repeated entries — the server reads these with formData.getAll().
      promotionForm.applies_to.forEach((t) => fd.append("applies_to", t));
      fd.set("redemption", promotionForm.redemption);
      fd.set("discount_code", promotionForm.discount_code);
      fd.set("per_night", promotionForm.per_night ? "true" : "false");
      fd.set("max_discount", promotionForm.max_discount);
      if (promotionImage) fd.set("image", promotionImage);

      if (editingPromotionId) await updatePromotion(editingPromotionId, fd);
      else await createPromotion(fd);

      toast.success(editingPromotionId ? "Promotion updated" : "Promotion created");
      setPromotionModal(false); setPromotionForm(emptyPromotion); setPromotionImage(null); setEditingPromotionId(null);
      reloadPromotions();
    } catch (err) {
      // Surface the real reason — a bare "Could not save promotion" hid a
      // framework-level body-size rejection here for a long time.
      toast.error(err instanceof Error && err.message ? err.message : "Could not save promotion");
    }
    finally { setPromotionSaving(false); }
  };

  // Notifications + Messages (live, session-scoped)
  const { data: notifList = [] } = useGetNotificationsQuery({});
  const [markNotificationsRead] = useUpdateNotificationsMutation();
  const notifications = notifList.map((n) => {
    const raw = (n.rawType ?? "").toLowerCase();
    const type = raw.includes("inquiry") ? "inquiry"
      : raw === "team_message" ? "team"
      : raw === "staff_message" ? "message"
      : raw.includes("restock") || raw.includes("stock") ? "stock"
      : raw.includes("payment") ? "payment"
      : raw.includes("clean") ? "cleaning"
      : raw.includes("report") || raw.includes("issue") ? "issue"
      : "booking";
    return { id: n.id, title: n.title || "Notification", desc: n.description || "", time: n.timestamp || "", read: n.read, type };
  });
  const { data: openInquiries = [] } = useGetGuestInquiriesQuery("open");
  const newInquiries = openInquiries.filter((q) => q.status === "new").length;
  const csrUserId = (session?.user as { id?: string } | undefined)?.id;
  // Cleaner ↔ office chat threads (shared by every Owner/CSR). Polled so the
  // unread count on the dashboard keeps up without opening Messages.
  const { data: staffThreads = [] } = useGetStaffThreadsQuery(undefined, { skip: !csrUserId, pollingInterval: 30000 });
  const unreadStaffMessages = staffThreads.reduce((n, t) => n + t.unread_count, 0);
  // Team Chat (all cleaners + office) — unread + open "need" posts for badges.
  const { data: teamSummary } = useGetTeamChatSummaryQuery(undefined, { skip: !csrUserId, pollingInterval: 30000 });
  const teamUnread = teamSummary?.unread_count ?? 0;
  const teamOpenNeeds = teamSummary?.open_needs ?? 0;
  // Cleaners' Room Stock requests waiting on the office.
  const { data: restockReqs = [] } = useGetRestockRequestsQuery(undefined, { skip: !csrUserId, pollingInterval: 60000 });
  const openRestock = restockReqs.filter((r) => r.status !== "completed").length;

  // Calendar — check-ins / check-outs for the month being viewed, from live
  // bookings (rejected/cancelled stays don't occupy the unit, so they're left out).
  const calY = calMonth.getFullYear();
  const calM = calMonth.getMonth();
  const daysInMonth = new Date(calY, calM + 1, 0).getDate();
  const calOffset = new Date(calY, calM, 1).getDay();
  const liveBookings = bookings.filter((b) => b.status !== "rejected" && b.status !== "cancelled");
  // Every booking touching each date, tagged with its stay type (from the
  // check-in/out clock times — the booking table has no stay_type column; same
  // rule as the Owner calendar) and whether the date is its check-in, check-out
  // or a middle day of a multi-night stay.
  type CalEntry = { b: typeof bookings[number]; kind: StayKind; isCheckIn: boolean; isCheckOut: boolean; isMiddle: boolean };
  const dayEntries: Record<number, CalEntry[]> = {};
  for (const b of liveBookings) {
    if (!b.rawCheckIn) continue;
    const start = new Date(String(b.rawCheckIn)); start.setHours(0, 0, 0, 0);
    const endRaw = b.rawCheckOut ? new Date(String(b.rawCheckOut)) : start;
    const end = isNaN(endRaw.getTime()) ? start : endRaw; end.setHours(0, 0, 0, 0);
    if (isNaN(start.getTime())) continue;
    const kind = stayKind(b.checkInTime, b.checkOutTime);
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      if (d.getFullYear() !== calY || d.getMonth() !== calM) continue;
      const isCheckIn = d.getTime() === start.getTime();
      const isCheckOut = d.getTime() === end.getTime() && end.getTime() !== start.getTime();
      (dayEntries[d.getDate()] = dayEntries[d.getDate()] || []).push({ b, kind, isCheckIn, isCheckOut, isMiddle: !isCheckIn && !isCheckOut });
    }
  }
  // Daytime first, then night — the order the stays happen in.
  const KIND_ORDER: Record<StayKind, number> = { daycation: 0, overnight: 1, nightcation: 2 };
  const calendarData = Array.from({ length: daysInMonth }, (_, i) => {
    const day = i + 1;
    const all = (dayEntries[day] || []).slice().sort((a, b) =>
      (a.isCheckOut === b.isCheckOut ? 0 : a.isCheckOut ? -1 : 1) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
    // What occupies the unit that date (a 5AM Nightcation checkout doesn't).
    const shown = all.filter((e) => !(e.kind === "nightcation" && e.isCheckOut));
    return { day, all, shown };
  });
  const isToday = (day: number) => { const t = new Date(); return t.getDate() === day && t.getMonth() === calM && t.getFullYear() === calY; };

  // Cleaning tasks — only for the counts on Overview and the Operations cards;
  // the Cleaning tab itself is CsrCleaningBoard. Same rules as the board
  // (tasks for not-yet-confirmed bookings aren't work yet) so numbers agree.
  const DONE_CLEANING = new Set(["ready", "cleaned", "inspected"]);
  const { data: cleaningTasksData } = useGetCleaningTasksQuery(undefined, { pollingInterval: 30000 });
  const cleanerAssignments = toRows(cleaningTasksData)
    .filter((t) => t.booking_status !== "pending")
    .map((t) => ({
      id: String(t.cleaning_id ?? ""),
      cleaner: `${t.cleaner_first_name ?? ""} ${t.cleaner_last_name ?? ""}`.trim() || "Unassigned",
      status: String(t.cleaning_status ?? "pending"),
    }));

  return (
    <div className="min-h-screen" style={{ backgroundColor: "#ffffff", zoom: "1.1" }}>
      <RealtimeAlerts onOpen={(n) => setActiveNav(n.type === GUEST_INQUIRY_TYPE ? "Guest Inquiries" : "Notifications")} />
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist+Mono:wght@400;500&display=swap');`}</style>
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
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden" style={{ color: "#6b5040" }}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-3 border-b" style={{ borderColor: "rgba(250,247,241,0.1)" }}>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full" style={{ backgroundColor: "rgba(47,157,107,0.18)", color: "#5cc08c" }}>
            <span className="w-1.5 h-1.5 rounded-full bg-current" />
            CSR Portal
          </span>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.label;
            return (
              <button
                key={item.label}
                onClick={() => { setActiveNav(item.label); setSidebarOpen(false); }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm cursor-pointer"
                style={{ backgroundColor: isActive ? "rgba(47,157,107,0.16)" : "transparent", color: isActive ? "#faf7f1" : "rgba(250,247,241,0.6)", fontWeight: isActive ? 600 : 500 }}
                onMouseEnter={(e) => { if (!isActive) (e.currentTarget as HTMLElement).style.backgroundColor = "rgba(250,247,241,0.06)"; }}
                onMouseLeave={(e) => { if (!isActive) (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}
              >
                <Icon className="w-[18px] h-[18px] flex-shrink-0" strokeWidth={isActive ? 2 : 1.5} style={{ color: isActive ? "#5cc08c" : "rgba(250,247,241,0.45)" }} />
                {item.label}
                {(() => {
                  const badge = item.label === "Guest Inquiries" ? newInquiries
                    : item.label === "Messages" ? unreadStaffMessages + teamUnread
                    : item.label === "Operations" ? openRestock
                    : 0;
                  return badge > 0 ? (
                    <span className="ml-auto" title={item.label === "Operations" ? "Open supply requests from cleaners" : undefined}
                      style={{ minWidth: 20, height: 20, padding: "0 6px", borderRadius: 10, background: item.label === "Messages" ? "#2f9e6b" : "#ea580c", color: "#fff", fontSize: 11, fontWeight: 700, display: "grid", placeItems: "center" }}>{badge}</span>
                  ) : isActive ? <span className="ml-auto w-1.5 h-1.5 rounded-full" style={{ backgroundColor: "#5cc08c" }} /> : null;
                })()}
              </button>
            );
          })}
        </nav>

        <div className="px-3 py-4 border-t" style={{ borderColor: "rgba(250,247,241,0.1)" }}>
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl" style={{ backgroundColor: "rgba(250,247,241,0.1)" }}>
            <Avatar className="w-8 h-8 flex-shrink-0">
              <AvatarFallback className="text-white text-xs font-bold" style={{ backgroundColor: "#059669" }}>{me.initials}</AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-white text-sm font-medium truncate">{me.name}</p>
              <p className="text-xs truncate" style={{ color: "#6b5040" }}>{me.email}</p>
            </div>
            <button type="button" onClick={() => confirmSignOut("/admin/login")} aria-label="Sign out" className="cursor-pointer">
              <LogOut className="w-4 h-4 flex-shrink-0" style={{ color: "#6b5040" }} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <div className="lg:pl-64 flex flex-col min-h-screen">
        {/* Header */}
        <header className="px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30 border-b"
          style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4", height: 72, fontFamily: "'Geist', system-ui, sans-serif" }}>
          <div className="flex items-center gap-4">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg cursor-pointer" style={{ color: "#6b6358" }}>
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2" style={{ fontSize: 12, color: "#8a8276" }}>
                <span className="inline-flex items-center gap-1.5" style={{ padding: "2px 8px", background: "rgba(47,157,107,0.14)", color: "#2f7d56", fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                  <span style={{ width: 5, height: 5, background: "#3a9d68", borderRadius: "50%" }} />
                  CSR
                </span>
                <span>Customer Service Representative</span>
              </div>
              <h1 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 24, lineHeight: 1, letterSpacing: "-0.01em", margin: 0, color: "#1f1b16" }}>{activeNav}</h1>
            </div>
          </div>
          <div className="flex items-center" style={{ gap: 6 }}>
            <div className="hidden md:flex items-center" style={{ gap: 6 }}>
              <div className="flex items-center gap-1.5" title="Manila time" style={{ padding: "8px 12px", border: "1px solid #ece5d4", fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 12, color: "#6b6358" }}>
                <CalendarDays className="w-3.5 h-3.5" />
                <span>{now ? now.toLocaleDateString("en-US", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric" }) : "—"}</span>
              </div>
              <div className="flex items-center gap-1.5" title="Manila time" style={{ padding: "8px 12px", border: "1px solid #ece5d4", fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 12, color: "#6b6358" }}>
                <Clock className="w-3.5 h-3.5" />
                <span>{now ? now.toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" }) : "—"}</span>
              </div>
            </div>
            <span style={{ width: 1, height: 24, background: "#e8e1d2", margin: "0 8px" }} />
            <button onClick={() => setActiveNav("Notifications")} title="Notifications" className="relative p-2.5 rounded-lg cursor-pointer transition-colors" style={{ color: "#6b6358" }}
              onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#f3eee2"} onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
              <Bell className="w-[18px] h-[18px]" />
              {notifications.some((n) => !n.read) && (
                <span style={{ position: "absolute", top: 4, right: 4, minWidth: 16, height: 16, padding: "0 4px", background: "#2f9e6b", color: "#faf7f1", fontSize: 10, fontWeight: 500, display: "grid", placeItems: "center", borderRadius: 8, border: "2px solid #fff", fontFamily: "'Geist Mono', ui-monospace, monospace" }}>{notifications.filter(n=>!n.read).length}</span>
              )}
            </button>
            <button type="button" onClick={() => setActiveNav("Profile")} title="Profile & settings" className="flex items-center gap-2.5 rounded-lg cursor-pointer transition-colors" style={{ padding: "6px 12px 6px 6px", background: "transparent", border: 0 }}
              onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#f3eee2"} onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
              <span style={{ width: 28, height: 28, borderRadius: "50%", background: "#2f9e6b", color: "#faf7f1", display: "grid", placeItems: "center", fontFamily: "'Instrument Serif', Georgia, serif", fontSize: 14 }}>{me.initials.slice(0, 1)}</span>
              <span className="flex flex-col items-start" style={{ lineHeight: 1.2 }}>
                <span style={{ fontSize: 13, color: "#1f1b16" }}>{me.name}</span>
                <span style={{ fontSize: 11, color: "#8a8276" }}>{me.role || "CSR"}</span>
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 overflow-auto">

          {/* ── Dashboard ── */}
          {activeNav === "Overview" && (() => {
            const paymentsToVerify = payments.filter((p) => p.status === "pending").length;
            const unreadMessages = unreadStaffMessages + teamUnread;
            const cleaningInProgress = cleanerAssignments.filter((t) => t.status === "in-progress").length;
            const awaitingInspection = cleanerAssignments.filter((t) => t.status === "awaiting-inspection").length;
            const kpis = [
              { label: "Check-ins today",   value: stats.todayCheckIns,  icon: UserCheck },
              { label: "Check-outs today",  value: stats.todayCheckOuts, icon: UserMinus },
              { label: "Pending approval",  value: stats.pending,        icon: Clock },
              { label: "Active guests",     value: stats.activeGuests,   icon: Users },
              { label: "Payments to verify", value: paymentsToVerify,    icon: CreditCard },
              { label: "New guest inquiries", value: newInquiries,       icon: MessageCircleQuestion },
            ];
            const snapshot: { label: string; value: number; dot: string; go?: () => void }[] = [
              { label: "Awaiting approval",      value: stats.pending + bookings.filter((b) => b.status === "down-paid").length, dot: "#d4a96a", go: () => setActiveNav("Bookings") },
              { label: "Payments to verify",     value: paymentsToVerify,   dot: "#2f7d55", go: () => { setActiveNav("Payments"); setPayTab("payments"); } },
              { label: "Checked-in now",         value: stats.activeGuests, dot: "#1f1b16" },
              { label: "Cleaning in progress",   value: cleaningInProgress, dot: "#5aa57c", go: () => { setActiveNav("Operations"); setOpsTab("cleaning"); } },
              { label: "Rooms to inspect",       value: awaitingInspection, dot: "#8b5cf6", go: () => { setActiveNav("Operations"); setOpsTab("cleaning"); } },
              { label: "Cleaner supply requests", value: openRestock,       dot: "#ea580c", go: () => { setActiveNav("Operations"); setOpsTab("roomstock"); } },
              { label: "Team chat — open needs", value: teamOpenNeeds,      dot: "#c2410c", go: () => { setActiveNav("Messages"); setMsgTab("team"); } },
              { label: "Unread messages",        value: unreadMessages,     dot: "#b8754a", go: () => setActiveNav("Messages") },
            ];
            const arrDep = [
              ...bookings.filter((b) => sameDay(b.rawCheckIn) && ["confirmed", "checked-in"].includes(b.status)).map((b) => ({ ...b, kind: "Arrival", isIn: true, at: b.checkInTime })),
              ...bookings.filter((b) => sameDay(b.rawCheckOut) && ["checked-in", "checked-out"].includes(b.status)).map((b) => ({ ...b, kind: "Departure", isIn: false, at: b.checkOutTime })),
            ];
            // Every booking that needs a CSR action. "down-paid" was missing, so a
            // booking whose down payment was approved but not the booking itself
            // vanished from the queue even though the row has an Approve button.
            const queue = bookings.filter((b) => ["pending", "down-paid", "confirmed", "checked-in"].includes(b.status)).slice(0, 8);
            const btnEm: React.CSSProperties = { padding: "7px 14px", background: "#2f7d55", color: "#fff", border: 0, fontSize: 12, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap" };
            const btnNeutral: React.CSSProperties = { padding: "7px 14px", background: "transparent", color: "#1f1b16", border: "1px solid #d9d1c2", fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" };
            const btnDanger: React.CSSProperties = { padding: "7px 14px", background: "transparent", color: "#9a4a3a", border: "1px solid #e0b8ad", fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" };
            return (
              <div>
                {newInquiries > 0 && (
                  <button type="button" onClick={() => setActiveNav("Guest Inquiries")}
                    className="w-full flex items-center text-left mb-6"
                    style={{ gap: 12, padding: "14px 18px", background: "#fff7ed", border: "1px solid #fdba74", cursor: "pointer", fontFamily: "inherit" }}>
                    <MessageCircleQuestion className="w-5 h-5 flex-shrink-0" style={{ color: "#ea580c" }} />
                    <span style={{ flex: 1, fontSize: 14, color: "#7c2d12" }}>
                      <strong>{newInquiries} guest {newInquiries === 1 ? "inquiry is" : "inquiries are"} waiting</strong> for a reply.
                    </span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: "#c2410c", whiteSpace: "nowrap" }}>Open inquiries →</span>
                  </button>
                )}
                {/* KPI grid — 6 cells */}
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 mb-6" style={{ gap: 1, background: "#ece5d4", border: "1px solid #ece5d4" }}>
                  {kpis.map((k) => {
                    const Icon = k.icon;
                    return (
                      <div key={k.label} style={{ background: "#fff", padding: "20px 22px" }}>
                        <Icon className="w-[18px] h-[18px]" strokeWidth={1.6} style={{ color: "#2f7d55", marginBottom: 16 }} />
                        <div style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 24, fontWeight: 500, letterSpacing: "-0.02em", lineHeight: 1, color: "#1f1b16" }}>{k.value}</div>
                        <div style={{ fontSize: 12, color: "#8a8276", marginTop: 6 }}>{k.label}</div>
                      </div>
                    );
                  })}
                </div>

                {/* arrivals & departures + snapshot */}
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-6">
                  <div className="xl:col-span-2" style={{ background: "#fff", border: "1px solid #ece5d4" }}>
                    <div style={{ padding: "22px 24px 16px", borderBottom: "1px solid #ece5d4" }}>
                      <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, margin: 0, lineHeight: 1, color: "#1f1b16" }}>Arrivals &amp; departures</h3>
                      <p style={{ fontSize: 12, color: "#8a8276", margin: "8px 0 0" }}>Today</p>
                    </div>
                    {arrDep.length === 0 ? (
                      <div style={{ padding: "22px 24px", fontSize: 13, color: "#8a8276" }}>No arrivals or departures today.</div>
                    ) : arrDep.map((a, i) => (
                      <div key={a.id + a.kind + i} className="flex items-center" style={{ gap: 16, padding: "15px 24px", borderBottom: "1px solid #f3eee2" }}>
                        <span className="inline-flex items-center" style={{ gap: 8, width: 104, flex: "none", fontSize: 11, letterSpacing: "0.04em", textTransform: "uppercase", color: a.isIn ? "#2f7d55" : "#8a6a2f" }}>
                          <span style={{ width: 6, height: 6, borderRadius: "50%", background: a.isIn ? "#5aa57c" : "#d4a96a" }} />{a.kind}
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 14, color: "#1f1b16", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.guest}</div>
                          <div style={{ fontSize: 12, color: "#8a8276", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.room}</div>
                        </div>
                        <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 12, color: "#6b6358", flex: "none" }}>{a.at || "—"}</span>
                        {/* Only offer the action that still applies — an arrival already
                            checked in, or a departure already checked out, is done. */}
                        {a.isIn && a.status === "confirmed" ? (
                          <button type="button" style={btnEm} onClick={() => openCheckIn(a)}>Check in</button>
                        ) : !a.isIn && a.status === "checked-in" ? (
                          <button type="button" style={btnNeutral} onClick={() => checkOutBooking(a.id)}>Check out</button>
                        ) : (
                          <span className="inline-flex items-center" style={{ gap: 5, fontSize: 12, color: "#2f7d55", whiteSpace: "nowrap", minWidth: 92 }}>
                            <CheckCircle2 className="w-3.5 h-3.5" />{a.isIn ? "Checked in" : "Checked out"}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  <div style={{ background: "#fff", border: "1px solid #ece5d4", padding: "22px 24px" }}>
                    <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, margin: "0 0 4px", lineHeight: 1, color: "#1f1b16" }}>Today&apos;s snapshot</h3>
                    <p style={{ fontSize: 12, color: "#8a8276", margin: "0 0 12px" }}>Live counts</p>
                    <div className="flex flex-col">
                      {snapshot.map((s) => (
                        <button key={s.label} type="button" onClick={s.go} disabled={!s.go}
                          className="flex items-center justify-between w-full text-left border-0 border-b disabled:cursor-default"
                          style={{ padding: "12px 0", borderColor: "#f3eee2", background: "transparent", cursor: s.go ? "pointer" : "default", fontFamily: "inherit" }}>
                          <span className="flex items-center" style={{ gap: 12 }}>
                            <span style={{ width: 7, height: 7, borderRadius: "50%", background: s.dot, flex: "none" }} />
                            <span style={{ fontSize: 13.5, color: "#4a4034" }}>{s.label}</span>
                          </span>
                          <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 15, fontWeight: 500, color: s.value > 0 && s.go ? "#1f1b16" : "#b8b1a6" }}>{s.value}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* bookings queue */}
                <div style={{ background: "#fff", border: "1px solid #ece5d4" }}>
                  <div className="flex items-center justify-between" style={{ padding: "18px 24px", borderBottom: "1px solid #ece5d4" }}>
                    <div>
                      <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, margin: 0, lineHeight: 1, color: "#1f1b16" }}>Bookings queue</h3>
                      <p style={{ fontSize: 12, color: "#8a8276", margin: "7px 0 0" }}>{queue.length} need action</p>
                    </div>
                    <button onClick={() => setActiveNav("Bookings")} className="inline-flex items-center transition-colors" style={{ gap: 8, padding: "9px 16px", background: "transparent", border: "1px solid #d9d1c2", fontSize: 13, color: "#1f1b16", cursor: "pointer" }}>
                      <span>All bookings</span>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>
                    </button>
                  </div>
                  {/* Action was 210px for at most "Approve" + "Reject" (~145px);
                      the spare width goes to Guest, which truncated names at
                      laptop widths. Keep header and rows in step. */}
                  <div className="grid" style={{ gridTemplateColumns: "130px minmax(0,1.6fr) 110px 120px 160px", gap: 16, padding: "12px 24px", background: "#faf7f1", borderBottom: "1px solid #ece5d4", fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "#8a8276" }}>
                    <span>Booking ID</span><span>Guest</span><span style={{ textAlign: "right" }}>Amount</span><span>Status</span><span>Action</span>
                  </div>
                  {queue.length === 0 ? (
                    <div style={{ padding: "22px 24px", fontSize: 13, color: "#8a8276" }}>No bookings need action.</div>
                  ) : queue.map((b) => {
                    const st = statusConfig[b.status] || statusConfig.pending;
                    return (
                      <div key={b.id} className="grid items-center" style={{ gridTemplateColumns: "130px minmax(0,1.6fr) 110px 120px 160px", gap: 16, padding: "14px 24px", borderBottom: "1px solid #f3eee2", fontSize: 13.5 }}>
                        <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 12, color: "#6b6358" }}>{b.displayId}</span>
                        <div className="flex items-center" style={{ gap: 10, minWidth: 0 }}>
                          <span style={{ width: 26, height: 26, borderRadius: "50%", flex: "none", background: "#e9f2ec", color: "#2f7d55", display: "grid", placeItems: "center", fontFamily: "'Instrument Serif', Georgia, serif", fontSize: 13 }}>{(b.guest[0] || "?").toUpperCase()}</span>
                          <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b.guest}</span>
                        </div>
                        <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 13, textAlign: "right" }}>₱{b.amount.toLocaleString()}</span>
                        <span className="inline-flex items-center" style={{ gap: 7, fontSize: 12, color: st.dot }}>
                          <span style={{ width: 6, height: 6, borderRadius: "50%", background: st.dot, flex: "none" }} />{st.label}
                        </span>
                        <div className="flex" style={{ gap: 6 }}>
                          {b.status === "pending" && (<>
                            <button type="button" style={btnEm} onClick={() => openApproval(b)}>Approve</button>
                            <button type="button" style={btnDanger} onClick={() => rejectBooking(b.id)}>Reject</button>
                          </>)}
                          {b.status === "down-paid" && (<>
                            <button type="button" style={btnEm} onClick={() => openApprovalFinal(b)}>Approve</button>
                            <button type="button" style={btnDanger} onClick={() => rejectBooking(b.id)}>Reject</button>
                          </>)}
                          {b.status === "confirmed" && <button type="button" style={btnEm} onClick={() => openCheckIn(b)}>Check in</button>}
                          {b.status === "checked-in" && <button type="button" style={btnNeutral} onClick={() => checkOutBooking(b.id)}>Check out</button>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* ── Bookings ── */}
          {activeNav === "Bookings" && (<>
            <SubTabs tabs={[{ id: "all", label: "All bookings" }, { id: "calendar", label: "Calendar" }]} active={bkTab} onPick={(id) => setBkTab(id as "all" | "calendar")} />
            {bkTab === "all" && (<>
            <PanelHead title="All bookings" sub="Every reservation for the unit" />
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "#ece5d4" }}>
                <div>
                  <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>All Bookings</h3>
                  <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{filteredBookings.length} records</p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}
                      className="appearance-none text-sm rounded-xl px-3 py-2 pr-8 outline-none border cursor-pointer"
                      style={{ backgroundColor: "#F7F0E3", borderColor: "#D4BFA0", color: "#5a4a3a" }}>
                      <option value="all">All Status</option>
                      <option value="pending">Pending</option>
                      <option value="awaiting-payment">Awaiting Payment</option>
                      <option value="down-paid">Down Paid</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="checked-in">Checked In</option>
                      <option value="checked-out">Checked Out</option>
                      <option value="rejected">Rejected</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none" style={{ color: "#8B6344" }} />
                  </div>
                  <button onClick={() => setNewBookingOpen(true)} className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#1f1b16" }}>
                    <Plus className="w-4 h-4" /> New Booking
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["Booking","Guest","Room","Check-in","Amount","Status","Actions"].map((h,i) => (
                      <th key={h} className={`px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em] ${i===2?"hidden 2xl:table-cell":i===3?"hidden md:table-cell":""}`} style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {filteredBookings.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>{bookings.length === 0 ? "No bookings yet." : "No bookings with this status."}</td></tr>
                    )}
                    {filteredBookings.map((b, idx) => {
                      const st = statusConfig[b.status] || statusConfig.pending;
                      return (
                        <tr key={b.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                          onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                          onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                          {/* IDs and emails may wrap, and Room (the same unit on
                              every row) only shows from 1536px: at laptop widths
                              their unbreakable text pushed Status and Actions
                              out of view behind a sideways scroll. */}
                          <td className="px-4 py-4"><span className="font-mono text-xs break-all" style={{ color: "#8B6344" }}>{b.displayId}</span></td>
                          <td className="px-4 py-4">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: "#f9fafb" }}>
                                <span className="text-xs font-bold" style={{ color: "#B07848" }}>{b.guest.split(" ").map((n)=>n[0]).join("")}</span>
                              </div>
                              <div>
                                <p className="font-medium text-sm" style={{ color: "#1a1a1a" }}>{b.guest}</p>
                                <p className="text-xs break-all" style={{ color: "#8B6344" }}>{b.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-4 hidden 2xl:table-cell"><p className="text-sm max-w-36 truncate" style={{ color: "#5a4a3a" }}>{b.room}</p></td>
                          <td className="px-4 py-4 hidden md:table-cell"><p className="text-sm" style={{ color: "#5a4a3a" }}>{b.checkIn}</p></td>
                          <td className="px-4 py-4"><span className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>₱{b.amount.toLocaleString()}</span></td>
                          <td className="px-4 py-4">
                            <div className="flex items-center gap-1.5">
                              <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: st.dot }} />
                              <span style={{ fontSize: 12, color: st.dot }}>{st.label}</span>
                            </div>
                          </td>
                          <td className="px-4 py-4">
                            <div className="flex items-center gap-1">
                              <button onClick={() => setViewBooking(b)} title="View booking" className="p-1.5 rounded-lg cursor-pointer" style={{ color: "#8B6344" }}
                                onMouseEnter={(e)=>{(e.currentTarget as HTMLElement).style.backgroundColor="#F7F0E3";}}
                                onMouseLeave={(e)=>{(e.currentTarget as HTMLElement).style.backgroundColor="transparent";}}>
                                <Eye className="w-4 h-4" />
                              </button>
                              {(b.status === "pending" || b.status === "down-paid") && (<>
                                <button onClick={() => b.status === "down-paid" ? openApprovalFinal(b) : openApproval(b)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}
                                  onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#a7f3d0"}
                                  onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#d1fae5"}>
                                  <Check className="w-3 h-3" /> Approve
                                </button>
                                <button onClick={() => rejectBooking(b.id)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#fee2e2", color: "#991b1b", borderColor: "#fca5a5" }}
                                  onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#fecaca"}
                                  onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#fee2e2"}>
                                  <XCircle className="w-3 h-3" /> Reject
                                </button>
                              </>)}
                              {b.status === "confirmed" && (
                                <button onClick={() => openCheckIn(b)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#F7F0E3", color: "#B07848", borderColor: "#D4BFA0" }}
                                  onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#EDE0CE"}
                                  onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#F7F0E3"}>
                                  <UserCheck className="w-3 h-3" /> Check In
                                </button>
                              )}
                              {b.status === "checked-in" && (
                                <button onClick={() => checkOutBooking(b.id)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#f3f4f6", color: "#374151", borderColor: "#d1d5db" }}
                                  onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#e5e7eb"}
                                  onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#f3f4f6"}>
                                  <UserMinus className="w-3 h-3" /> Check Out
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            </>)}
            {bkTab === "calendar" && (<>
            <PanelHead title="Booking calendar" sub="Every booking by stay type (Daycation, Nightcation, Overnight) and status — click a day for details" />
            <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6">
            <div className="border p-4 sm:p-6" style={{ borderColor: "#ece5d4" }}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                <div className="flex items-center gap-2">
                  <button type="button" aria-label="Previous month" onClick={() => { setCalMonth(new Date(calY, calM - 1, 1)); setCalSelected(null); }}
                    className="px-2.5 py-1 border cursor-pointer" style={{ borderColor: "#e0d8c8", color: "#6b6358" }}>‹</button>
                  <h3 className="min-w-[150px] text-center" style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>
                    {calMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                  </h3>
                  <button type="button" aria-label="Next month" onClick={() => { setCalMonth(new Date(calY, calM + 1, 1)); setCalSelected(null); }}
                    className="px-2.5 py-1 border cursor-pointer" style={{ borderColor: "#e0d8c8", color: "#6b6358" }}>›</button>
                  <button type="button" onClick={() => { const d = new Date(); setCalMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setCalSelected(d.getDate()); }}
                    className="px-3 py-1 text-xs border cursor-pointer" style={{ borderColor: "#e0d8c8", color: "#6b6358" }}>Today</button>
                </div>
              </div>

              {/* Legend — stay types (chip colour) and booking status (dot colour) */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-4 text-xs" style={{ color: "#5a4a3a" }}>
                {(Object.keys(STAY_STYLE) as StayKind[]).map((k) => (
                  <span key={k} className="inline-flex items-center gap-1.5">
                    <span className="inline-flex items-center justify-center rounded" style={{ width: 18, height: 14, background: STAY_STYLE[k].bg, color: STAY_STYLE[k].fg, fontSize: 9 }}>{STAY_STYLE[k].icon}</span>
                    {STAY_STYLE[k].label}
                  </span>
                ))}
                <span className="hidden sm:inline" style={{ width: 1, height: 14, background: "#e0d8c8" }} />
                {["pending", "awaiting-payment", "down-paid", "confirmed", "checked-in", "checked-out"].map((s) => (
                  <span key={s} className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ background: statusConfig[s].dot }} />{statusConfig[s].label}
                  </span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1 mb-1">
                {calendarDays.map((d) => (
                  <div key={d} className="text-center text-xs font-semibold py-2" style={{ color: "#8B6344" }}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: calOffset }).map((_, i) => <div key={`pad-${i}`} />)}
                {calendarData.map((cell) => {
                  const today = isToday(cell.day);
                  const selected = calSelected === cell.day;
                  const visible = cell.shown.slice(0, 3);
                  const more = cell.shown.length - visible.length;
                  return (
                    <button type="button" key={cell.day} onClick={() => setCalSelected(cell.day)}
                      aria-label={`${cell.day}: ${cell.shown.length ? cell.shown.map((e) => `${STAY_STYLE[e.kind].label} ${(statusConfig[e.b.status] || statusConfig.pending).label}`).join(", ") : "free"}`}
                      aria-pressed={selected}
                      className="flex flex-col items-stretch text-left cursor-pointer transition-colors min-h-[64px] sm:min-h-[96px] p-1 sm:p-1.5"
                      style={{
                        background: selected ? "#faf7f1" : "#ffffff",
                        border: `1px solid ${selected ? "#1f1b16" : "#ece5d4"}`,
                      }}>
                      <span className="flex items-center justify-between mb-1">
                        <span className="grid place-items-center text-xs font-semibold"
                          style={{ width: 22, height: 22, borderRadius: "50%", background: today ? "#B07848" : "transparent", color: today ? "#fff" : "#1a1a1a" }}>
                          {cell.day}
                        </span>
                      </span>
                      <span className="flex flex-col gap-0.5">
                        {visible.map((e) => {
                          const s = STAY_STYLE[e.kind];
                          const st = statusConfig[e.b.status] || statusConfig.pending;
                          const timing = e.isMiddle ? "cont." : e.isCheckOut ? `out ${fmt12h(e.b.checkOutTime)}` : fmt12h(e.b.checkInTime);
                          return (
                            <span key={`${e.b.id}-${cell.day}`}
                              title={`${s.label} · ${e.b.guest} · ${st.label}${timing ? ` · ${timing}` : ""}`}
                              className="flex items-center gap-1 rounded-sm overflow-hidden"
                              style={{ background: s.bg, color: s.fg, opacity: e.isMiddle ? 0.6 : 1, padding: "1px 4px", minHeight: 8 }}>
                              {/* Phones: just the coloured bar + status dot. */}
                              <span className="hidden sm:inline text-[10px] leading-4 truncate flex-1 min-w-0">
                                {s.icon} {s.short}{timing ? ` · ${timing}` : ""}
                              </span>
                              <span className="w-2 h-2 rounded-full flex-shrink-0 ml-auto" style={{ background: st.dot, boxShadow: "0 0 0 1.5px #fff" }} />
                            </span>
                          );
                        })}
                        {more > 0 && <span className="text-[10px]" style={{ color: "#8B6344" }}>+{more} more</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            {/* Day detail */}
            <div className="border p-5" style={{ borderColor: "#ece5d4" }}>
              {calSelected == null ? (
                <p className="text-sm" style={{ color: "#8B6344" }}>Pick a day to see its bookings — stay type, times and status.</p>
              ) : (() => {
                const cell = calendarData[calSelected - 1];
                const label = new Date(calY, calM, calSelected).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
                const kinds = new Set((cell?.shown ?? []).map((e) => e.kind));
                // Which halves of the day are taken: Daycation = 7AM–5PM; Nightcation
                // or an Overnight check-in/continuing = 7PM onward; an Overnight
                // checkout holds the daytime until it leaves.
                const dayTaken = (cell?.shown ?? []).some((e) => e.kind === "daycation" || (e.kind === "overnight" && !e.isCheckIn));
                const nightTaken = (cell?.shown ?? []).some((e) => e.kind === "nightcation" || (e.kind === "overnight" && !e.isCheckOut));
                const availability = dayTaken && nightTaken ? { text: "Fully booked", bg: "#faf7f1", fg: "#1f1b16" }
                  : dayTaken ? { text: "Night still free (Nightcation / Overnight check-in)", bg: "#F1F5EE", fg: "#4a6a3a" }
                  : nightTaken ? { text: "Daytime still free (Daycation)", bg: "#F1F5EE", fg: "#4a6a3a" }
                  : { text: "Free all day", bg: "#F1F5EE", fg: "#4a6a3a" };
                return (
                  <>
                    <h4 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 18, color: "#1f1b16", marginBottom: 8 }}>{label}</h4>
                    <div className="text-xs font-medium px-3 py-2 mb-3" style={{ background: availability.bg, color: availability.fg }}>
                      {availability.text}{kinds.size > 0 ? ` · ${[...kinds].map((k) => STAY_STYLE[k].label).join(" + ")}` : ""}
                    </div>
                    {!cell || cell.all.length === 0 ? (
                      <p className="text-sm" style={{ color: "#8B6344" }}>No bookings on this day.</p>
                    ) : cell.all.map((e) => {
                      const s = STAY_STYLE[e.kind];
                      const st = statusConfig[e.b.status] || statusConfig.pending;
                      const moment = e.isMiddle ? "Guest staying (continuing)"
                        : e.isCheckIn && e.isCheckOut ? "Check-in & check-out"
                        : e.isCheckIn ? `Check-in ${fmt12h(e.b.checkInTime)}`
                        : `Check-out ${fmt12h(e.b.checkOutTime)}`;
                      return (
                        <div key={`${e.b.id}-d`} className="py-3" style={{ borderBottom: "1px solid #f3eee2" }}>
                          <button type="button" onClick={() => setViewBooking(e.b)} className="w-full text-left cursor-pointer">
                            <span className="flex items-center gap-2 mb-1">
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-sm" style={{ background: s.bg, color: s.fg }}>{s.icon} {s.label}</span>
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: st.bg, color: st.color }}>
                                <span className="w-1.5 h-1.5 rounded-full" style={{ background: st.dot }} />{st.label}
                              </span>
                            </span>
                            <span className="block text-sm truncate" style={{ color: "#1a1a1a" }}>{e.b.guest}</span>
                            <span className="block text-xs" style={{ color: "#8B6344" }}>
                              {moment} · {fmt12h(e.b.checkInTime)}–{fmt12h(e.b.checkOutTime)} · {e.b.displayId}
                            </span>
                          </button>
                          {/* The next step for this booking, right from the calendar. */}
                          <div className="flex gap-1.5 mt-2">
                            {e.b.status === "pending" && <button type="button" onClick={() => openApproval(e.b)} className="px-2.5 py-1 text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}>Approve</button>}
                            {e.b.status === "down-paid" && <button type="button" onClick={() => openApprovalFinal(e.b)} className="px-2.5 py-1 text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}>Approve</button>}
                            {e.b.status === "confirmed" && e.isCheckIn && <button type="button" onClick={() => openCheckIn(e.b)} className="px-2.5 py-1 text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#F7F0E3", color: "#B07848", borderColor: "#D4BFA0" }}>Check in</button>}
                            {e.b.status === "checked-in" && (e.isCheckOut || (e.isCheckIn && e.kind !== "overnight")) && <button type="button" onClick={() => checkOutBooking(e.b.id)} className="px-2.5 py-1 text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#f3f4f6", color: "#374151", borderColor: "#d1d5db" }}>Check out</button>}
                          </div>
                        </div>
                      );
                    })}
                  </>
                );
              })()}
            </div>
            </div>
            </>)}
          </>)}

          {/* ── Payments ── */}
          {activeNav === "Payments" && (<>
            <SubTabs tabs={[{ id: "payments", label: "Payments" }, { id: "deposits", label: "Deposits" }, { id: "discounts", label: "Discounts" }, { id: "promotions", label: "Promotions" }]} active={payTab} onPick={(id) => setPayTab(id as "payments" | "deposits" | "discounts" | "promotions")} />
            {payTab === "payments" && (<>
            <PanelHead title="Payments" sub="Guest payments and uploaded proofs" />
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="px-6 py-4 border-b" style={{ borderColor: "#ece5d4" }}>
                <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Payment Submissions</h3>
                <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{payments.filter(p=>p.status==="pending").length} awaiting verification</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["Pay ID","Booking","Guest","Amount","Method","Proof Ref","Date","Status","Actions"].map((h) => (
                      <th key={h} className={`px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em]${h === "Pay ID" ? " hidden 2xl:table-cell" : ""}`} style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {payments.length === 0 && (
                      <tr><td colSpan={9} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No payment submissions yet.</td></tr>
                    )}
                    {payments.map((p, idx) => (
                      <tr key={p.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                        onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                        onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                        {/* Pay ID is an internal UUID — the Booking ID identifies the payment — so it only
                            shows on 2xl screens; that keeps Verify/Reject on-screen at 1280–1440px. */}
                        <td className="px-4 py-3.5 hidden 2xl:table-cell"><span className="font-mono text-xs" style={{ color: "#8B6344" }}>{p.id}</span></td>
                        <td className="px-4 py-3.5"><span className="font-mono text-xs break-all" style={{ color: "#D4BFA0" }}>{p.booking}</span></td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#1a1a1a" }}>{p.guest}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>₱{p.amount.toLocaleString()}</span>
                          <span className="block text-[11px]" style={{ color: "#8B6344" }}>{p.kind}{p.kind === "Down payment" && p.total > 0 ? ` · of ₱${p.total.toLocaleString()}` : ""}</span>
                        </td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#5a4a3a" }}>{p.method}</span></td>
                        <td className="px-4 py-3.5">{p.proofUrl ? (<ImageThumb src={p.proofUrl} alt="Payment proof" size={40} />) : (<span className="font-mono text-xs" style={{ color: "#8B6344" }}>{p.proof}</span>)}</td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#8B6344" }}>{p.date}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize"
                            style={{ backgroundColor: p.status === "verified" ? "#d1fae5" : p.status === "pending" ? "#fef3c7" : "#fee2e2", color: p.status === "verified" ? "#065f46" : p.status === "pending" ? "#92400e" : "#991b1b" }}>
                            {p.status}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          {p.status === "pending" && (
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => verifyPayment(p.id, p.rawStatus)} disabled={paymentUpdating} className="px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer disabled:opacity-50" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}>Verify</button>
                              <button type="button" onClick={() => rejectPayment(p.id)} disabled={paymentUpdating} className="px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer disabled:opacity-50" style={{ backgroundColor: "#fee2e2", color: "#991b1b", borderColor: "#fca5a5" }}>Reject</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </>)}
            {payTab === "deposits" && (<>
            <PanelHead title="Security deposits" sub="Held, released and forfeited" />
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="px-6 py-4 border-b" style={{ borderColor: "#ece5d4" }}>
                <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Security Deposits</h3>
                <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{deposits.filter(d=>d.status==="held").length} currently held</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["Deposit ID","Booking","Guest","Amount","Status","Released","Actions"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em]" style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {deposits.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No security deposits recorded yet.</td></tr>
                    )}
                    {deposits.map((d, idx) => (
                      <tr key={d.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                        onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                        onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                        <td className="px-4 py-3.5"><span className="font-mono text-xs" style={{ color: "#8B6344" }}>{d.id}</span></td>
                        <td className="px-4 py-3.5"><span className="font-mono text-xs" style={{ color: "#D4BFA0" }}>{d.booking}</span></td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#1a1a1a" }}>{d.guest}</span></td>
                        <td className="px-4 py-3.5"><span className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>₱{d.amount.toLocaleString()}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize"
                            style={{
                              backgroundColor: d.status === "held" ? "#fef3c7" : d.status === "released" ? "#d1fae5" : d.status === "pending" ? "#f3f4f6" : d.status === "partial" ? "#ffedd5" : "#fee2e2",
                              color: d.status === "held" ? "#92400e" : d.status === "released" ? "#065f46" : d.status === "pending" ? "#374151" : d.status === "partial" ? "#9a3412" : "#991b1b",
                            }}>
                            {d.status}
                          </span>
                        </td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#8B6344" }}>{d.released ?? "—"}</span></td>
                        <td className="px-4 py-3.5">
                          {d.status === "held" && (
                            <button onClick={() => releaseDeposit(d.uuid)} className="px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}>Release</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </>)}
            {payTab === "discounts" && (<>
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Discount Codes</h2>
                <p className="text-sm" style={{ color: "#8B6344" }}>{discounts.filter(d=>d.status==="active").length} active codes</p>
              </div>
              <button onClick={() => setDiscountModal(true)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#1f1b16" }}>
                <Plus className="w-4 h-4" /> New Code
              </button>
            </div>
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["Code","Type","Value","Usage","Expires","Status","Actions"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em]" style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {discounts.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No discount codes yet.</td></tr>
                    )}
                    {discounts.map((d, idx) => (
                      <tr key={d.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                        onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                        onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                        <td className="px-4 py-3.5"><span className="font-mono font-semibold text-sm" style={{ color: "#B07848" }}>{d.code}</span></td>
                        <td className="px-4 py-3.5"><span className="text-xs px-2.5 py-1 rounded-full capitalize" style={{ backgroundColor: "#F7F0E3", color: "#B07848" }}>{d.type}</span></td>
                        <td className="px-4 py-3.5"><span className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>{d.type === "percent" ? `${d.value}%` : `₱${d.value}`}</span></td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            {/* max_uses 0/null = unlimited — dividing by it drew a broken bar. */}
                            <span className="text-sm" style={{ color: "#5a4a3a" }}>{d.uses}/{d.limit > 0 ? d.limit : "∞"}</span>
                            {d.limit > 0 && (
                              <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "#E0CEB8", width: "48px" }}>
                                <div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, (d.uses / d.limit) * 100)}%`, backgroundColor: "#B07848" }} />
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#8B6344" }}>{d.expires}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize"
                            style={{ backgroundColor: d.status === "active" ? "#d1fae5" : "#f3f4f6", color: d.status === "active" ? "#065f46" : "#374151" }}>
                            {d.status}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1">
                            <button onClick={() => toggleDiscount(d.id, d.status === "active")} title={d.status === "active" ? "Deactivate" : "Activate"} className="p-1.5 rounded-lg cursor-pointer" style={{ color: d.status === "active" ? "#92400e" : "#065f46" }}
                              onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#F7F0E3"}
                              onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="transparent"}>
                              {d.status === "active" ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            </button>
                            <button onClick={() => removeDiscount(d.id)} title="Delete" className="p-1.5 rounded-lg cursor-pointer" style={{ color: "#991b1b" }}
                              onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#fee2e2"}
                              onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="transparent"}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </>)}
            {payTab === "promotions" && (<>
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Promotions</h2>
                <p className="text-sm" style={{ color: "#8B6344" }}>{promotions.filter(p=>p.status==="Active").length} active on the site</p>
              </div>
              <button onClick={openCreatePromotion} className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#1f1b16" }}>
                <Plus className="w-4 h-4" /> New Promotion
              </button>
            </div>
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["Banner","Title","Discount","Dates","Status","Actions"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em]" style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {promotions.length === 0 && (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No promotions yet.</td></tr>
                    )}
                    {promotions.map((p, idx) => (
                      <tr key={p.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                        onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                        onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                        <td className="px-4 py-3.5">
                          {p.image_url
                            ? <ImageThumb src={p.image_url} alt={p.title} />
                            : <span className="flex items-center justify-center" style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: "#F7F0E3", color: "#B07848" }}><ImageIcon className="w-4 h-4" /></span>}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>{p.title}</div>
                          {p.description && <div className="text-xs mt-0.5 max-w-xs truncate" style={{ color: "#8B6344" }}>{p.description}</div>}
                        </td>
                        <td className="px-4 py-3.5">
                          {p.discount_value != null
                            ? <span className="text-sm font-semibold" style={{ color: "#1a1a1a" }}>{p.discount_type === "percentage" ? `${p.discount_value}%` : `₱${p.discount_value}`}</span>
                            : <span className="text-sm" style={{ color: "#8B6344" }}>—</span>}
                        </td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#8B6344" }}>{new Date(p.start_date).toLocaleDateString()} – {new Date(p.end_date).toLocaleDateString()}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize"
                            style={{
                              backgroundColor: p.status === "Active" ? "#d1fae5" : p.status === "Scheduled" ? "#dbeafe" : p.status === "Expired" ? "#f3f4f6" : "#fef3c7",
                              color: p.status === "Active" ? "#065f46" : p.status === "Scheduled" ? "#1e40af" : p.status === "Expired" ? "#374151" : "#92400e",
                            }}>
                            {p.status}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1">
                            <button onClick={() => openEditPromotion(p)} title="Edit" className="p-1.5 rounded-lg cursor-pointer" style={{ color: "#1f1b16" }}
                              onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#F7F0E3"}
                              onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="transparent"}>
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => togglePromotion(p.id, p.active)} title={p.active ? "Deactivate" : "Activate"} className="p-1.5 rounded-lg cursor-pointer" style={{ color: p.active ? "#92400e" : "#065f46" }}
                              onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#F7F0E3"}
                              onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="transparent"}>
                              {p.active ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            </button>
                            <button onClick={() => removePromotion(p.id)} title="Delete" className="p-1.5 rounded-lg cursor-pointer" style={{ color: "#991b1b" }}
                              onMouseEnter={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="#fee2e2"}
                              onMouseLeave={(e)=>(e.currentTarget as HTMLElement).style.backgroundColor="transparent"}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </>)}
          </>)}

          {/* ── Operations ── */}
          {activeNav === "Operations" && (<>
            {(() => {
              // At-a-glance: what needs doing across the unit's operations.
              // Each card opens the tab where you act on it.
              const openTasks = cleanerAssignments.filter((t) => !DONE_CLEANING.has(t.status));
              const needCleaner = openTasks.filter((t) => t.cleaner === "Unassigned").length;
              const toInspect = cleanerAssignments.filter((t) => t.status === "awaiting-inspection").length;
              const pendingDeliv = deliverables.filter((d) => d.status !== "delivered").length;
              const lowStock = inventory.filter((i) => i.status !== "ok").length;
              const cards: { id: typeof opsTab; label: string; value: number; note: string; Icon: React.ElementType; alert: boolean }[] = [
                { id: "cleaning", label: "Rooms to clean", value: openTasks.length, note: needCleaner > 0 ? `${needCleaner} need a cleaner` : toInspect > 0 ? `${toInspect} to check & approve` : "All have a cleaner", Icon: Sparkles, alert: needCleaner > 0 || toInspect > 0 },
                { id: "roomstock", label: "Supply requests", value: openRestock, note: openRestock > 0 ? "From cleaners — waiting on you" : "Nothing requested", Icon: PackageSearch, alert: openRestock > 0 },
                { id: "deliverables", label: "Deliverables", value: pendingDeliv, note: pendingDeliv > 0 ? "Not delivered yet" : "All delivered", Icon: Package, alert: pendingDeliv > 0 },
                { id: "inventory", label: "Low stock", value: lowStock, note: lowStock > 0 ? "Items to reorder" : "Stockroom OK", Icon: Boxes, alert: lowStock > 0 },
              ];
              return (
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-6">
                  {cards.map((c) => {
                    const on = opsTab === c.id;
                    return (
                      <button key={c.id} type="button" onClick={() => setOpsTab(c.id)} aria-pressed={on}
                        className="text-left p-4 cursor-pointer transition-colors"
                        style={{ border: `1px solid ${on ? "#1f1b16" : c.alert ? "#fdba74" : "#ece5d4"}`, background: on ? "#faf7f1" : "#ffffff", boxShadow: on ? "inset 0 -3px 0 #1f1b16" : "none" }}>
                        <span className="flex items-center justify-between mb-3">
                          <c.Icon className="w-[18px] h-[18px]" strokeWidth={1.7} style={{ color: c.alert ? "#c2410c" : "#2f7d55" }} />
                          {c.alert && <span className="w-2 h-2 rounded-full" style={{ background: "#ea580c" }} />}
                        </span>
                        <span className="block" style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 24, fontWeight: 500, lineHeight: 1, color: "#1f1b16" }}>{c.value}</span>
                        <span className="block text-sm mt-1.5" style={{ color: "#1f1b16" }}>{c.label}</span>
                        <span className="block text-xs mt-0.5" style={{ color: c.alert ? "#c2410c" : "#8a8276" }}>{c.note}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}
            <SubTabs tabs={[
              { id: "cleaning", label: "Cleaning & cleaners" },
              { id: "roomstock", label: openRestock > 0 ? `Room supplies · ${openRestock}` : "Room supplies" },
              { id: "deliverables", label: "Guest deliverables" },
              { id: "inventory", label: "Stockroom inventory" },
            ]} active={opsTab} onPick={(id) => setOpsTab(id as typeof opsTab)} />
            {opsTab === "roomstock" && (<>
              <PanelHead title="Room Stock" sub="Supplies in the unit and what cleaners have asked for — move requests Pending → Processing → Completed" />
              <RoomStockAdmin />
            </>)}
            {opsTab === "deliverables" && (<>
            <PanelHead title="Deliverables" sub="Welcome kits and guest add-ons" />
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="px-6 py-4 border-b" style={{ borderColor: "#ece5d4" }}>
                <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Guest Deliverables</h3>
                <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{deliverables.filter(d=>d.status==="pending").length} pending</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["ID","Booking","Guest","Item","Date","Status","Actions"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em]" style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {deliverables.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No guest deliverables yet.</td></tr>
                    )}
                    {deliverables.map((d, idx) => (
                      <tr key={d.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                        onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                        onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                        <td className="px-4 py-3.5"><span className="font-mono text-xs" style={{ color: "#8B6344" }}>{d.id}</span></td>
                        <td className="px-4 py-3.5"><span className="font-mono text-xs" style={{ color: "#D4BFA0" }}>{d.booking}</span></td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#1a1a1a" }}>{d.guest}</span></td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#5a4a3a" }}>{d.item}</span></td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#8B6344" }}>{d.date}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize"
                            style={{ backgroundColor: d.status === "delivered" ? "#d1fae5" : d.status === "in-transit" ? "#F7F0E3" : "#fef3c7", color: d.status === "delivered" ? "#065f46" : d.status === "in-transit" ? "#B07848" : "#92400e" }}>
                            {d.status}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          {d.status !== "delivered" && (
                            <button onClick={() => markDelivered(d.bookingUuid)} className="px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer" style={{ backgroundColor: "#d1fae5", color: "#065f46", borderColor: "#6ee7b7" }}>
                              <CheckCircle2 className="w-3 h-3 inline mr-1" />Mark Delivered
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </>)}
            {opsTab === "cleaning" && (<>
            <PanelHead title="Cleaning & cleaners" sub="Who is attending each room after checkout — assign or swap a cleaner, then check and approve their work" />
            <CsrCleaningBoard />
            </>)}
            {opsTab === "inventory" && (<>
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Inventory</h2>
                <p className="text-sm" style={{ color: "#8B6344" }}>{inventory.filter(i=>i.status !== "ok").length} items need restocking</p>
              </div>
              <button onClick={() => setInvModal(true)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#1f1b16" }}>
                <Plus className="w-4 h-4" /> Add Item
              </button>
            </div>
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr style={{ backgroundColor: "#faf7f1", borderBottom: "1px solid #ece5d4" }}>
                    {["Item","Category","Qty","Min Qty","Status","Actions"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left text-[11px] uppercase tracking-[0.08em]" style={{ color: "#8B6344" }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {inventory.length === 0 && (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No inventory items yet. Use “Add Item” to start tracking supplies.</td></tr>
                    )}
                    {inventory.map((item, idx) => (
                      <tr key={item.id} className="transition-colors" style={{ borderTop: idx > 0 ? "1px solid #F7F0E3" : "none" }}
                        onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                        onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                        <td className="px-4 py-3.5"><p className="font-medium text-sm" style={{ color: "#1a1a1a" }}>{item.item}</p></td>
                        <td className="px-4 py-3.5"><span className="text-xs px-2.5 py-1 rounded-full" style={{ backgroundColor: "#F7F0E3", color: "#8B6344" }}>{item.haven}</span></td>
                        <td className="px-4 py-3.5"><span className="font-semibold text-sm" style={{ color: item.qty === 0 ? "#dc2626" : "#1a1a1a" }}>{item.qty}</span> <span className="text-xs" style={{ color: "#8B6344" }}>{item.unit}</span></td>
                        <td className="px-4 py-3.5"><span className="text-sm" style={{ color: "#8B6344" }}>{item.minQty}</span></td>
                        <td className="px-4 py-3.5">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize"
                            style={{ backgroundColor: item.status === "ok" ? "#d1fae5" : item.status === "low" ? "#fef3c7" : "#fee2e2", color: item.status === "ok" ? "#065f46" : item.status === "low" ? "#92400e" : "#991b1b" }}>
                            {item.status === "out" ? "Out of Stock" : item.status === "low" ? "Low Stock" : "OK"}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          {/* Restock is useful any time stock arrives, not only once it's low. */}
                          <button onClick={() => setRestockModal({ open: true, item, qty: "" })} className="px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer"
                            style={item.status !== "ok" ? { backgroundColor: "#F7F0E3", color: "#B07848", borderColor: "#D4BFA0" } : { backgroundColor: "#ffffff", color: "#6b6358", borderColor: "#e0d8c8" }}>Restock</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>)}
          </>)}

          {/* ── Guest Inquiries — questions and problems from guests ── */}
          {activeNav === "Guest Inquiries" && (
            <div className="max-w-3xl">
              <PanelHead title="Guest Inquiries" sub={`Questions and problems from guests (website chat + Messenger) · ${newInquiries} new`} />
              <GuestInquiriesPanel />
            </div>
          )}

          {/* ── Messages — team channel (all cleaners) + private cleaner threads ── */}
          {activeNav === "Messages" && (
            <div>
              <SubTabs
                tabs={[
                  { id: "team", label: `Team Chat${teamUnread ? ` · ${teamUnread} new` : ""}${teamOpenNeeds ? ` · ${teamOpenNeeds} needed` : ""}` },
                  { id: "private", label: `Private (1-on-1)${unreadStaffMessages ? ` · ${unreadStaffMessages} unread` : ""}` },
                ]}
                active={msgTab}
                onPick={(id) => setMsgTab(id as "team" | "private")}
              />
              {msgTab === "team" ? (
                <>
                  <PanelHead title="Team Chat" sub="One room for every cleaner and the office — supplies needed, stock updates, quick coordination" />
                  <TeamChat />
                </>
              ) : (
                <>
                  <PanelHead title="Private messages" sub={`One-on-one with a cleaner · ${unreadStaffMessages} unread`} />
                  <OfficeStaffInbox />
                </>
              )}
            </div>
          )}

          {/* ── Activity Logs ── */}
          {activeNav === "Activity" && (
            <div className="border overflow-hidden" style={{ borderColor: "#ece5d4" }}>
              <div className="px-6 py-4 border-b" style={{ borderColor: "#ece5d4" }}>
                <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Activity Logs</h3>
                <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>Your recent actions in the portal</p>
              </div>
              <div className="divide-y" style={{ borderColor: "#F7F0E3" }}>
                {activityLogs.length === 0 && (
                  <p className="px-6 py-8 text-center text-sm" style={{ color: "#8B6344" }}>No activity recorded yet.</p>
                )}
                {activityLogs.map((log) => {
                  const typeColor: Record<string,{color:string;bg:string}> = {
                    booking:   { color: "#B07848", bg: "#F7F0E3" },
                    payment:   { color: "#059669", bg: "#d1fae5" },
                    "check-in": { color: "#065f46", bg: "#d1fae5" },
                    "check-out":{ color: "#374151", bg: "#f3f4f6" },
                    discount:  { color: "#7c3aed", bg: "#ede9fe" },
                  };
                  const tc = typeColor[log.type] || typeColor.booking;
                  return (
                    <div key={log.id} className="flex items-center gap-4 px-6 py-4 transition-colors"
                      onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                      onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}>
                      <div className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: tc.bg }}>
                        <FileText className="w-4 h-4" style={{ color: tc.color }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm" style={{ color: "#1a1a1a" }}>{log.action}</p>
                        <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{log.time}</p>
                      </div>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-full capitalize flex-shrink-0" style={{ backgroundColor: tc.bg, color: tc.color }}>{log.type}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Notifications ── */}
          {activeNav === "Notifications" && (
            <div className="space-y-3 max-w-2xl">
              <div className="flex items-center justify-between" style={{ marginBottom: 16 }}>
                <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16" }}>Notifications</h2>
                {notifications.some((n) => !n.read) && (
                  <button type="button" onClick={() => markNotificationsRead({ notificationIds: notifications.filter((n) => !n.read).map((n) => n.id), markAs: "read" }).catch(() => {})}
                    className="text-xs font-semibold cursor-pointer underline" style={{ color: "#8a6a2f" }}>Mark all as read</button>
                )}
              </div>
              {notifications.length === 0 && (
                <div className="border p-8 text-center text-sm" style={{ borderColor: "#ece5d4", color: "#8B6344" }}>You&apos;re all caught up — no notifications.</div>
              )}
              {notifications.map((n) => {
                const iconMap: Record<string,{ icon: React.ElementType; color: string; bg: string }> = {
                  booking:  { icon: CalendarDays, color: "#B07848", bg: "#F7F0E3" },
                  payment:  { icon: CreditCard,   color: "#059669", bg: "#d1fae5" },
                  cleaning: { icon: Wrench,        color: "#0d9488", bg: "#ccfbf1" },
                  issue:    { icon: AlertCircle,   color: "#ea580c", bg: "#ffedd5" },
                  inquiry:  { icon: MessageCircleQuestion, color: "#B07848", bg: "#F7F0E3" },
                  team:     { icon: Users,         color: "#2f7d55", bg: "#e9f2ec" },
                  message:  { icon: MessageSquare, color: "#2f7d55", bg: "#e9f2ec" },
                  stock:    { icon: Package,       color: "#ea580c", bg: "#ffedd5" },
                };
                const ic = iconMap[n.type] || iconMap.booking;
                const Icon = ic.icon;
                return (
                  <div key={n.id} className="flex items-start gap-4 p-4 rounded-2xl border cursor-pointer transition-colors"
                    onClick={() => {
                      if (!n.read) markNotificationsRead({ notificationIds: [n.id], markAs: "read" }).catch(() => {});
                      if (n.type === "inquiry") setActiveNav("Guest Inquiries");
                      else if (n.type === "team") { setActiveNav("Messages"); setMsgTab("team"); }
                      else if (n.type === "message") { setActiveNav("Messages"); setMsgTab("private"); }
                      else if (n.type === "stock") { setActiveNav("Operations"); setOpsTab("roomstock"); }
                      else if (n.type === "cleaning") { setActiveNav("Operations"); setOpsTab("cleaning"); }
                    }}
                    style={{ backgroundColor: !n.read ? "#FDF8F3" : "#ffffff", borderColor: !n.read ? "#D4BFA0" : "#E0CEB8" }}
                    onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F7F0E3"}
                    onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = !n.read ? "#FDF8F3" : "#ffffff"}>
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: ic.bg }}>
                      <Icon className="w-5 h-5" strokeWidth={1.75} style={{ color: ic.color }} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <p className="font-semibold text-sm" style={{ color: "#1a1a1a" }}>{n.title}</p>
                        <div className="flex items-center gap-2">
                          <span className="text-xs flex-shrink-0" style={{ color: "#D4BFA0" }}>{n.time}</span>
                          {!n.read && <span className="w-2 h-2 rounded-full bg-amber-500 flex-shrink-0" />}
                        </div>
                      </div>
                      <p className="text-sm" style={{ color: "#8B6344" }}>{n.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── Profile ── */}
          {activeNav === "Profile" && (
            <div className="max-w-lg">
              <h2 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 20, lineHeight: 1, color: "#1f1b16", marginBottom: 24 }}>My Profile</h2>
              <StaffAccountPanel size="desktop" />
            </div>
          )}

        </main>
      </div>

      {/* ── Reject Booking modal ── */}
      {/* Two-step booking approval */}
      {approval.open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => !approval.busy && setApproval((a) => ({ ...a, open: false }))}>
          <div className="w-full max-w-md border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Approve Booking</h3>
            <p className="text-sm mt-0.5" style={{ color: "#8B6344" }}>Step {approval.step} of 2 · {approval.step === 1 ? "Approve down payment" : "Final approval"}</p>

            {/* Stepper */}
            <div className="flex items-center gap-2 mt-4 mb-5">
              {[1, 2].map((n, i) => {
                const active = approval.step === n;
                const done = approval.step > n;
                return (
                  <div key={n} className="flex items-center gap-2 flex-1">
                    <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold" style={{ backgroundColor: done ? "#059669" : active ? "#d1fae5" : "#F3EEE4", color: done ? "#fff" : active ? "#065f46" : "#C9B79E", border: active ? "1.5px solid #059669" : "none" }}>
                      {done ? <Check className="w-3.5 h-3.5" /> : n}
                    </div>
                    <span className="text-xs font-semibold" style={{ color: active || done ? "#065f46" : "#C9B79E" }}>{n === 1 ? "Down Payment" : "Approve"}</span>
                    {i < 1 && <div className="flex-1 h-0.5 rounded-full" style={{ backgroundColor: done ? "#059669" : "#EDE3D2" }} />}
                  </div>
                );
              })}
            </div>

            <div className="border p-4 mb-4" style={{ backgroundColor: "#FAFAF7", borderColor: "#ece5d4" }}>
              <div className="flex items-center justify-between text-sm"><span style={{ color: "#8B6344" }}>Booking</span><span className="font-mono text-xs" style={{ color: "#1a1a1a" }}>{approval.displayId}</span></div>
              <div className="flex items-center justify-between text-sm mt-2"><span style={{ color: "#8B6344" }}>Guest</span><span style={{ color: "#1a1a1a" }}>{approval.guest}</span></div>
              <div className="flex items-center justify-between text-sm mt-2"><span style={{ color: "#8B6344" }}>Booking total</span><span className="font-semibold" style={{ color: "#1a1a1a" }}>₱{approval.amount.toLocaleString()}</span></div>
              {approval.downPayment > 0 && (
                <div className="flex items-center justify-between text-sm mt-2"><span style={{ color: "#8B6344" }}>Down payment</span><span className="font-semibold" style={{ color: "#065f46" }}>₱{approval.downPayment.toLocaleString()}</span></div>
              )}
            </div>

            <p className="text-sm leading-relaxed" style={{ color: "#5a4a3a" }}>
              {approval.step === 1
                ? "Confirm the guest's down payment has been received and verified. This marks the payment approved."
                : "Down payment approved. Approve the booking to confirm the reservation — the guest will be notified."}
            </p>

            <div className="flex justify-between gap-2 mt-6">
              <button type="button" onClick={() => setApproval((a) => ({ ...a, open: false }))} disabled={approval.busy} className="px-4 py-2 text-sm font-medium border cursor-pointer disabled:opacity-60" style={{ color: "#8B6344", borderColor: "#ece5d4", backgroundColor: "#ffffff" }}>Cancel</button>
              {approval.step === 1 ? (
                <button type="button" onClick={approveDownStep} disabled={approval.busy} className="px-5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#059669" }}>{approval.busy ? "Approving…" : "Approve Down Payment"}</button>
              ) : (
                <button type="button" onClick={approveFinalStep} disabled={approval.busy} className="px-5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#059669" }}>{approval.busy ? "Approving…" : "Approve Booking"}</button>
              )}
            </div>
          </div>
        </div>
      )}

      {rejectModal.open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setRejectModal({ open: false, id: "", reason: "" })}>
          <div className="w-full max-w-md border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Reject Booking</h3>
            <p className="text-sm mt-1 mb-4" style={{ color: "#8B6344" }}>Add a reason for the rejection. The guest will be notified.</p>
            <textarea
              value={rejectModal.reason}
              onChange={(e) => setRejectModal((m) => ({ ...m, reason: e.target.value }))}
              placeholder="e.g. Payment proof could not be verified"
              rows={3}
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none resize-none"
              style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }}
            />
            <div className="flex justify-end gap-2 mt-5">
              <button type="button" onClick={() => setRejectModal({ open: false, id: "", reason: "" })} className="px-4 py-2 text-sm font-medium border cursor-pointer" style={{ color: "#8B6344", borderColor: "#ece5d4", backgroundColor: "#ffffff" }}>Cancel</button>
              <button type="button" onClick={submitReject} disabled={bookingUpdating} className="px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#dc2626" }}>{bookingUpdating ? "Rejecting…" : "Reject Booking"}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Check-in: collect balance + refundable deposit ── */}
      {checkIn.open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => !checkIn.busy && setCheckIn((c) => ({ ...c, open: false }))}>
          <div className="w-full max-w-md border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Check In Guest</h3>
            <p className="text-sm mt-0.5" style={{ color: "#8B6344" }}>Collect the remaining balance and refundable deposit.</p>

            <div className="border p-4 mt-4 mb-4" style={{ backgroundColor: "#FAFAF7", borderColor: "#ece5d4" }}>
              <div className="flex items-center justify-between text-sm"><span style={{ color: "#8B6344" }}>Booking</span><span className="font-mono text-xs" style={{ color: "#1a1a1a" }}>{checkIn.displayId}</span></div>
              <div className="flex items-center justify-between text-sm mt-2"><span style={{ color: "#8B6344" }}>Guest</span><span style={{ color: "#1a1a1a" }}>{checkIn.guest}</span></div>
              <div className="flex items-center justify-between text-sm mt-3 pt-3 border-t" style={{ borderColor: "#ece5d4" }}><span style={{ color: "#8B6344" }}>Remaining balance</span><span style={{ color: "#1a1a1a" }}>₱{checkIn.remaining.toLocaleString()}</span></div>
              <div className="flex items-center justify-between text-sm mt-2"><span style={{ color: "#8B6344" }}>Security deposit (refundable)</span><span style={{ color: "#1a1a1a" }}>₱{checkIn.deposit.toLocaleString()}</span></div>
              <div className="flex items-center justify-between text-sm mt-2 pt-2 border-t font-bold" style={{ borderColor: "#ece5d4" }}><span style={{ color: "#1a1a1a" }}>Total to collect</span><span style={{ color: "#B07848" }}>₱{(checkIn.remaining + checkIn.deposit).toLocaleString()}</span></div>
            </div>

            <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Payment method</label>
            <select aria-label="Payment method" value={checkIn.method} onChange={(e) => setCheckIn((c) => ({ ...c, method: e.target.value }))} className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none cursor-pointer" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }}>
              <option value="Cash">Cash</option>
              <option value="GCash">GCash</option>
              <option value="Bank">BPI bank transfer</option>
            </select>

            <p className="text-xs mt-3 leading-relaxed" style={{ color: "#8B6344" }}>The ₱{checkIn.deposit.toLocaleString()} deposit is refundable on checkout. Confirming marks the balance fully paid and checks the guest in.</p>

            <div className="flex justify-between gap-2 mt-5">
              <button type="button" onClick={() => setCheckIn((c) => ({ ...c, open: false }))} disabled={checkIn.busy} className="px-4 py-2 text-sm font-medium border cursor-pointer disabled:opacity-60" style={{ color: "#8B6344", borderColor: "#ece5d4", backgroundColor: "#ffffff" }}>Cancel</button>
              <button type="button" onClick={confirmCheckIn} disabled={checkIn.busy} className="px-5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#B07848" }}>{checkIn.busy ? "Checking in…" : `Collect ₱${(checkIn.remaining + checkIn.deposit).toLocaleString()} & Check In`}</button>
            </div>
          </div>
        </div>
      )}

      {/* Create discount code modal */}
      {discountModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setDiscountModal(false)}>
          <div className="w-full max-w-md border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>New Discount Code</h3>
            <p className="text-sm mt-1 mb-4" style={{ color: "#8B6344" }}>Create a promo code guests can apply at checkout.</p>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Code</label>
                  <input value={discountForm.code} onChange={(e) => setDiscountForm((f) => ({ ...f, code: e.target.value }))} placeholder="SUMMER20" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none uppercase" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Name</label>
                  <input value={discountForm.name} onChange={(e) => setDiscountForm((f) => ({ ...f, name: e.target.value }))} placeholder="Summer Sale" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Type</label>
                  <select aria-label="Discount type" value={discountForm.discount_type} onChange={(e) => setDiscountForm((f) => ({ ...f, discount_type: e.target.value as "percentage" | "fixed" }))} className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }}>
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed (₱)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Value</label>
                  <input type="number" value={discountForm.discount_value} onChange={(e) => setDiscountForm((f) => ({ ...f, discount_value: e.target.value }))} placeholder={discountForm.discount_type === "percentage" ? "20" : "500"} className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Start date</label>
                  <input aria-label="Start date" type="date" value={discountForm.start_date} onChange={(e) => setDiscountForm((f) => ({ ...f, start_date: e.target.value }))} className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>End date</label>
                  <input aria-label="End date" type="date" value={discountForm.end_date} onChange={(e) => setDiscountForm((f) => ({ ...f, end_date: e.target.value }))} className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Max uses (optional)</label>
                <input type="number" value={discountForm.max_uses} onChange={(e) => setDiscountForm((f) => ({ ...f, max_uses: e.target.value }))} placeholder="Unlimited" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button type="button" onClick={() => setDiscountModal(false)} className="px-4 py-2 text-sm font-medium border cursor-pointer" style={{ color: "#8B6344", borderColor: "#ece5d4", backgroundColor: "#ffffff" }}>Cancel</button>
              <button type="button" onClick={submitDiscount} disabled={discountSaving} className="px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#1f1b16" }}>{discountSaving ? "Creating…" : "Create Code"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Create/edit promotion modal */}
      <PromotionModal
        open={promotionModal}
        editing={!!editingPromotionId}
        form={promotionForm}
        setForm={setPromotionForm}
        image={promotionImage}
        setImage={setPromotionImage}
        saving={promotionSaving}
        onCancel={() => setPromotionModal(false)}
        onSubmit={submitPromotion}
      />

      {/* Add inventory item modal */}
      {invModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setInvModal(false)}>
          <div className="w-full max-w-md border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Add Inventory Item</h3>
            <p className="text-sm mt-1 mb-4" style={{ color: "#8B6344" }}>Track a new supply or amenity.</p>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Item name</label>
                <input value={invForm.item_name} onChange={(e) => setInvForm((f) => ({ ...f, item_name: e.target.value }))} placeholder="Bath towels" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
              </div>
              <div>
                <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Category</label>
                <select aria-label="Category" value={invForm.category} onChange={(e) => setInvForm((f) => ({ ...f, category: e.target.value }))} className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }}>
                  {INVENTORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Current stock</label>
                  <input type="number" value={invForm.current_stock} onChange={(e) => setInvForm((f) => ({ ...f, current_stock: e.target.value }))} placeholder="50" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Minimum stock</label>
                  <input type="number" value={invForm.minimum_stock} onChange={(e) => setInvForm((f) => ({ ...f, minimum_stock: e.target.value }))} placeholder="10" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Unit</label>
                  <input value={invForm.unit_type} onChange={(e) => setInvForm((f) => ({ ...f, unit_type: e.target.value }))} placeholder="pcs" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
                <div>
                  <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Price/unit (₱)</label>
                  <input type="number" value={invForm.price_per_unit} onChange={(e) => setInvForm((f) => ({ ...f, price_per_unit: e.target.value }))} placeholder="0" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button type="button" onClick={() => setInvModal(false)} className="px-4 py-2 text-sm font-medium border cursor-pointer" style={{ color: "#8B6344", borderColor: "#ece5d4", backgroundColor: "#ffffff" }}>Cancel</button>
              <button type="button" onClick={submitInventory} disabled={invSaving} className="px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60" style={{ backgroundColor: "#1f1b16" }}>{invSaving ? "Adding…" : "Add Item"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Restock modal */}
      {restockModal.open && restockModal.item && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setRestockModal({ open: false, item: null, qty: "" })}>
          <div className="w-full max-w-sm border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>Restock {restockModal.item.item}</h3>
            <p className="text-sm mt-1 mb-4" style={{ color: "#8B6344" }}>Current: {restockModal.item.qty} {restockModal.item.unit} · min {restockModal.item.minQty}</p>
            <label className="text-xs font-semibold" style={{ color: "#8B6344" }}>Quantity to add</label>
            <input type="number" value={restockModal.qty} onChange={(e) => setRestockModal((m) => ({ ...m, qty: e.target.value }))} placeholder="20" className="w-full mt-1 rounded-xl border px-3 py-2 text-sm outline-none" style={{ borderColor: "#ece5d4", backgroundColor: "#FAFAFA", color: "#1a1a1a" }} />
            <div className="flex justify-end gap-2 mt-5">
              <button type="button" onClick={() => setRestockModal({ open: false, item: null, qty: "" })} className="px-4 py-2 text-sm font-medium border cursor-pointer" style={{ color: "#8B6344", borderColor: "#ece5d4", backgroundColor: "#ffffff" }}>Cancel</button>
              <button type="button" onClick={submitRestock} className="px-4 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#1f1b16" }}>Restock</button>
            </div>
          </div>
        </div>
      )}

      <NewBookingWizard open={newBookingOpen} onClose={() => setNewBookingOpen(false)} onCreated={refetchBookings} />

      {/* Booking detail modal */}
      {viewBooking && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setViewBooking(null)}>
          <div className="w-full max-w-md border p-6" style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontWeight: 400, fontSize: 19, lineHeight: 1, color: "#1f1b16" }}>{viewBooking.guest}</h3>
                <p className="font-mono text-xs mt-0.5" style={{ color: "#8B6344" }}>{viewBooking.displayId}</p>
              </div>
              <button type="button" onClick={() => setViewBooking(null)} title="Close" className="p-1.5 rounded-lg cursor-pointer" style={{ color: "#8B6344" }}><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2.5">
              {[
                { icon: Mail, label: "Email", value: viewBooking.email || "—" },
                { icon: MapPin, label: "Room", value: viewBooking.room },
                { icon: CalendarDays, label: "Check-in", value: viewBooking.checkIn },
                { icon: Clock, label: "Stay", value: viewBooking.stayType },
                { icon: PhilippinePeso, label: "Amount", value: `₱${viewBooking.amount.toLocaleString()}` },
              ].map((row) => (
                <div key={row.label} className="flex items-center gap-3 px-3 py-2.5 rounded-xl" style={{ backgroundColor: "#FAFAF7" }}>
                  <row.icon className="w-4 h-4 flex-shrink-0" style={{ color: "#B07848" }} strokeWidth={1.75} />
                  <span className="text-xs font-medium w-20" style={{ color: "#8B6344" }}>{row.label}</span>
                  <span className="text-sm flex-1 text-right truncate" style={{ color: "#1a1a1a" }}>{row.value}</span>
                </div>
              ))}
              <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl" style={{ backgroundColor: "#FAFAF7" }}>
                <Shield className="w-4 h-4 flex-shrink-0" style={{ color: "#B07848" }} strokeWidth={1.75} />
                <span className="text-xs font-medium w-20" style={{ color: "#8B6344" }}>Status</span>
                <span className="ml-auto" style={{ fontSize: 12, color: (statusConfig[viewBooking.status] || statusConfig.pending).dot }}>{(statusConfig[viewBooking.status] || statusConfig.pending).label}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
