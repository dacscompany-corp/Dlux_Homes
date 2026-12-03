"use client";

import { useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { Mail, Phone, MessageCircleQuestion, AlertTriangle, BellRing, CheckCircle2, RotateCcw, Hand } from "lucide-react";
import {
  useGetGuestInquiriesQuery,
  useUpdateGuestInquiryMutation,
  type GuestInquiry,
} from "@/redux/api/notificationsApi";
import { desktopAlertsSupported } from "@/components/admin/RealtimeAlerts";

type Filter = "open" | "resolved" | "all";

const STATUS_LOOK: Record<GuestInquiry["status"], { label: string; color: string; bg: string }> = {
  new: { label: "New", color: "#9a3412", bg: "#ffedd5" },
  "in-progress": { label: "In progress", color: "#3730a3", bg: "#e0e7ff" },
  resolved: { label: "Resolved", color: "#065f46", bg: "#d1fae5" },
};

function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs > 1 ? "s" : ""} ago`;
  return new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function usePermission(): NotificationPermission | "unsupported" {
  return useSyncExternalStore(
    (cb) => { window.addEventListener("focus", cb); return () => window.removeEventListener("focus", cb); },
    () => (desktopAlertsSupported() ? Notification.permission : "unsupported"),
    () => "unsupported",
  );
}

const chip = (color: string, bg: string): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", borderRadius: 999,
  fontSize: 11.5, fontWeight: 600, color, background: bg, whiteSpace: "nowrap",
});

const actionBtn = (primary: boolean): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 12.5,
  fontFamily: "inherit", cursor: "pointer", border: `1px solid ${primary ? "#1f1b16" : "#d9d1c2"}`,
  background: primary ? "#1f1b16" : "transparent", color: primary ? "#faf7f1" : "#1f1b16",
});

export default function GuestInquiriesPanel() {
  const [filter, setFilter] = useState<Filter>("open");
  // RealtimeAlerts refreshes this within seconds of a guest writing in; this
  // slower poll is only a safety net.
  const { data: inquiries = [], isLoading, isError, refetch } = useGetGuestInquiriesQuery(filter, { pollingInterval: 60000, refetchOnFocus: true });
  const [update, { isLoading: saving }] = useUpdateGuestInquiryMutation();
  const permission = usePermission();
  const [, force] = useState(0);

  const setStatus = async (inq: GuestInquiry, status: GuestInquiry["status"]) => {
    try {
      await update({ id: inq.id, status }).unwrap();
      toast.success(status === "resolved" ? "Marked as resolved" : status === "in-progress" ? "You're handling this one" : "Reopened");
    } catch {
      toast.error("Could not update this inquiry");
    }
  };

  const enableDesktop = async () => {
    try { await Notification.requestPermission(); } finally { force((n) => n + 1); }
  };

  const tabs: { id: Filter; label: string }[] = [
    { id: "open", label: "Open" },
    { id: "resolved", label: "Resolved" },
    { id: "all", label: "All" },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between" style={{ gap: 12, marginBottom: 20 }}>
        <div className="flex flex-wrap" style={{ gap: 6 }}>
          {tabs.map((t) => {
            const on = filter === t.id;
            return (
              <button key={t.id} type="button" onClick={() => setFilter(t.id)}
                style={{ padding: "9px 16px", border: `1px solid ${on ? "#1f1b16" : "#e0d8c8"}`, fontFamily: "inherit", fontSize: 13, cursor: "pointer", background: on ? "#1f1b16" : "transparent", color: on ? "#faf7f1" : "#6b6358" }}>
                {t.label}
              </button>
            );
          })}
        </div>
        {permission === "default" && (
          <button type="button" onClick={enableDesktop} style={actionBtn(false)}>
            <BellRing className="w-4 h-4" /> Turn on desktop alerts
          </button>
        )}
        {permission === "denied" && (
          <span style={{ fontSize: 12, color: "#8a8276" }}>Desktop alerts are blocked in this browser&apos;s site settings.</span>
        )}
      </div>

      {isLoading ? (
        <p style={{ fontSize: 13, color: "#8B6344" }}>Loading…</p>
      ) : isError ? (
        <p role="alert" style={{ fontSize: 13, color: "#92400e" }}>
          Couldn&apos;t load guest inquiries.{" "}
          <button type="button" onClick={() => refetch()} style={{ textDecoration: "underline", background: "none", border: 0, color: "inherit", cursor: "pointer", font: "inherit" }}>Try again</button>
        </p>
      ) : inquiries.length === 0 ? (
        <div className="border" style={{ borderColor: "#ece5d4", padding: "40px 16px", textAlign: "center", color: "#8a8276", fontSize: 13 }}>
          <MessageCircleQuestion className="w-7 h-7" style={{ color: "#D4BFA0", margin: "0 auto 10px" }} />
          {filter === "open" ? "No open guest inquiries. New ones will pop up here instantly." : "Nothing here yet."}
        </div>
      ) : (
        <div className="space-y-3">
          {inquiries.map((inq) => {
            const problem = inq.kind === "problem";
            const KindIcon = problem ? AlertTriangle : MessageCircleQuestion;
            const st = STATUS_LOOK[inq.status];
            const subject = encodeURIComponent(`Re: your ${problem ? "report" : "question"} to D'Lux Homes${inq.booking_ref ? ` (${inq.booking_ref})` : ""}`);
            return (
              <div key={inq.id} className="border" style={{ borderColor: inq.status === "new" ? "#e8c9a6" : "#ece5d4", background: inq.status === "new" ? "#FDF8F3" : "#ffffff", padding: 18 }}>
                <div className="flex flex-wrap items-center" style={{ gap: 8, marginBottom: 10 }}>
                  <span style={chip(problem ? "#c2410c" : "#8B6344", problem ? "#ffedd5" : "#F7F0E3")}>
                    <KindIcon className="w-3.5 h-3.5" /> {problem ? "Problem" : "Question"}
                  </span>
                  <span style={chip(st.color, st.bg)}>{st.label}</span>
                  <span style={chip("#4b5563", "#f3f4f6")}>{inq.source === "messenger" ? "Messenger" : "Website"}</span>
                  {inq.booking_ref && <span style={chip("#1f1b16", "#f3eee2")}>{inq.booking_ref}</span>}
                  <span style={{ marginLeft: "auto", fontSize: 12, color: "#a2957f" }} title={new Date(inq.created_at).toLocaleString()}>{timeAgo(inq.created_at)}</span>
                </div>

                <p style={{ fontSize: 14, fontWeight: 600, color: "#1f1b16", margin: 0 }}>
                  {inq.guest_name || (inq.source === "messenger" ? "Messenger guest" : "Guest")}
                </p>
                <p style={{ fontSize: 13.5, color: "#3f372e", margin: "6px 0 0", whiteSpace: "pre-wrap", lineHeight: 1.55, overflowWrap: "anywhere" }}>{inq.message}</p>

                <div className="flex flex-wrap items-center" style={{ gap: 14, marginTop: 12, fontSize: 12.5 }}>
                  {inq.guest_email && (
                    <span className="inline-flex items-center gap-1.5" style={{ color: "#5a4a3a" }}>
                      <Mail className="w-3.5 h-3.5" /> {inq.guest_email}
                    </span>
                  )}
                  {inq.guest_phone && (
                    <span className="inline-flex items-center gap-1.5" style={{ color: "#5a4a3a" }}>
                      <Phone className="w-3.5 h-3.5" /> {inq.guest_phone}
                    </span>
                  )}
                  {inq.source === "messenger" && (
                    <span style={{ color: "#8a8276" }}>Reply from the D&apos;Lux Homes Facebook Page inbox.</span>
                  )}
                  {inq.handled_by_name && inq.status !== "new" && (
                    <span style={{ color: "#8a8276" }}>Handled by {inq.handled_by_name}</span>
                  )}
                </div>

                <div className="flex flex-wrap" style={{ gap: 8, marginTop: 14 }}>
                  {inq.guest_email && (
                    <a href={`mailto:${inq.guest_email}?subject=${subject}`} style={{ ...actionBtn(false), textDecoration: "none" }}>
                      <Mail className="w-4 h-4" /> Reply by email
                    </a>
                  )}
                  {inq.guest_phone && (
                    <a href={`tel:${inq.guest_phone.replace(/[^\d+]/g, "")}`} style={{ ...actionBtn(false), textDecoration: "none" }}>
                      <Phone className="w-4 h-4" /> Call
                    </a>
                  )}
                  {inq.status === "new" && (
                    <button type="button" disabled={saving} onClick={() => setStatus(inq, "in-progress")} style={actionBtn(true)}>
                      <Hand className="w-4 h-4" /> I&apos;ll handle this
                    </button>
                  )}
                  {inq.status !== "resolved" && (
                    <button type="button" disabled={saving} onClick={() => setStatus(inq, "resolved")} style={actionBtn(inq.status !== "new")}>
                      <CheckCircle2 className="w-4 h-4" /> Mark resolved
                    </button>
                  )}
                  {inq.status === "resolved" && (
                    <button type="button" disabled={saving} onClick={() => setStatus(inq, "in-progress")} style={actionBtn(false)}>
                      <RotateCcw className="w-4 h-4" /> Reopen
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
