"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { MessageCircleQuestion, AlertTriangle } from "lucide-react";
import { useAppDispatch } from "@/redux/hooks";
import { notificationsApi } from "@/redux/api/notificationsApi";

export const GUEST_INQUIRY_TYPE = "GuestInquiry";

type StreamNotification = { id: string; title: string; message: string; type: string };

let audioCtx: AudioContext | null = null;

// Two-note chime synthesized on the fly, so there is no sound file to ship.
// Browsers only allow audio after the page has had a click, so this can stay
// silent on a tab nobody has touched yet — the toast still shows.
function playChime() {
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    void ctx.resume();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.16;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  } catch { /* audio unavailable */ }
}

export function desktopAlertsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

// How often to ask /api/notifications/live for news. Fast while someone is
// looking at the portal, slower in a background tab (still fast enough for the
// desktop notification to matter), and immediately when the tab is reopened.
const VISIBLE_MS = 8000;
const HIDDEN_MS = 30000;
const ERROR_MS = 30000;

/**
 * Live alerts for the staff portals. Checks /api/notifications/live on a short
 * loop; each new notification refreshes the bell and, for guest
 * questions/problems, pops a toast with a chime (plus a desktop notification
 * when the tab is in the background). Renders nothing itself.
 */
export default function RealtimeAlerts({ onOpen }: { onOpen?: (n: StreamNotification) => void }) {
  const dispatch = useAppDispatch();
  const onOpenRef = useRef(onOpen);
  useEffect(() => { onOpenRef.current = onOpen; }, [onOpen]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cursor: string | null = null;
    let inFlight = false;
    const seen = new Set<string>();

    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(check, ms);
    };

    async function check() {
      if (stopped || inFlight) return;
      inFlight = true;
      let next = document.hidden ? HIDDEN_MS : VISIBLE_MS;
      try {
        const res = await fetch(`/api/notifications/live${cursor ? `?since=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" });
        // Signed out or not staff: nothing to watch.
        if (res.status === 401 || res.status === 403) { stopped = true; return; }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { cursor: string; items: StreamNotification[] };
        const firstCheck = cursor === null;
        cursor = data.cursor;
        for (const n of data.items) {
          if (seen.has(n.id)) continue;
          seen.add(n.id);
          // Whatever already existed when the page opened isn't news.
          if (!firstCheck) handle(n);
        }
      } catch {
        next = ERROR_MS;
      } finally {
        inFlight = false;
        schedule(next);
      }
    }

    const onVisible = () => { if (!document.hidden) schedule(0); };
    document.addEventListener("visibilitychange", onVisible);

    const handle = (n: StreamNotification) => {
      const isInquiry = n.type === GUEST_INQUIRY_TYPE;
      dispatch(notificationsApi.util.invalidateTags(isInquiry ? ["Notification", "GuestInquiry"] : ["Notification"]));
      if (!isInquiry) return;

      const problem = /problem/i.test(n.title);
      const Icon = problem ? AlertTriangle : MessageCircleQuestion;
      playChime();
      toast.custom(
        (t) => (
          <button
            type="button"
            onClick={() => { toast.dismiss(t.id); onOpenRef.current?.(n); }}
            style={{
              display: "flex", gap: 12, alignItems: "flex-start", width: 360, maxWidth: "calc(100vw - 32px)",
              padding: "14px 16px", textAlign: "left", cursor: "pointer", fontFamily: "inherit",
              background: "#ffffff", border: `1px solid ${problem ? "#fdba74" : "#D4BFA0"}`, borderRadius: 10,
              boxShadow: "0 18px 40px -16px rgba(40,30,18,.35)",
              opacity: t.visible ? 1 : 0, transition: "opacity .2s",
            }}
          >
            <span style={{ width: 34, height: 34, flex: "none", borderRadius: "50%", display: "grid", placeItems: "center", background: problem ? "#ffedd5" : "#F7F0E3" }}>
              <Icon className="w-4 h-4" style={{ color: problem ? "#ea580c" : "#B07848" }} />
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13.5, fontWeight: 700, color: "#1f1b16" }}>{n.title}</span>
              <span style={{ display: "block", fontSize: 12.5, color: "#6b6358", marginTop: 3, lineHeight: 1.4 }}>{n.message}</span>
              <span style={{ display: "block", fontSize: 11.5, color: "#B07848", marginTop: 6, fontWeight: 600 }}>Click to open Guest Inquiries</span>
            </span>
          </button>
        ),
        { id: `inquiry-${n.id}`, duration: 15000, position: "top-right" },
      );

      if (document.hidden && desktopAlertsSupported() && Notification.permission === "granted") {
        try {
          const desk = new Notification(n.title, { body: n.message, tag: `inquiry-${n.id}` });
          desk.onclick = () => { window.focus(); onOpenRef.current?.(n); desk.close(); };
        } catch { /* some mobile browsers only allow service-worker notifications */ }
      }
    };

    schedule(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [dispatch]);

  return null;
}
