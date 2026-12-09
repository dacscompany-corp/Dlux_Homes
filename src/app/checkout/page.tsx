"use client";

import { useState, useRef, useEffect, useCallback, Suspense } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import DluxMark from "@/components/brand/DluxMark";
import { useSearchParams, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import { imageFileError, PHOTO_READ_ERROR } from "@/lib/validateImageFile";
import { fileToCompressedDataUrl } from "@/lib/compressImage";
import ImageThumb from "@/components/ImageThumb";
import { mockRooms } from "@/lib/mock-data";
import { generateBookingId, addMyBookingId } from "@/lib/booking-store";
import { useGetHavenByIdQuery, useGetHavensQuery } from "@/redux/api/roomApi";
import { havenToRoom } from "@/lib/haven-adapter";
import { isWeekendOrHoliday, isDaycation, addDaysISO, securityDepositFor, quoteStay, promoBlockingSeason } from "@/lib/pricing";
import { useCalendarRules } from "@/lib/useCalendarRules";
import { useSeasonalRates } from "@/lib/useSeasonalRates";
import { useGetActivePromotionsQuery } from "@/redux/api/promotionsApi";
import { autoDiscountAmount, pickAutoPromo } from "@/lib/promo-offer";
import { TERMS_VERSION } from "@/lib/terms";
import { DluxLoaderOverlay, DluxLoaderPage } from "@/components/brand/DluxLoader";
import PromoLoginGate from "@/components/PromoLoginGate";

// ── Helpers ────────────────────────────────────────────────────
function peso(n: number) { return "₱" + n.toLocaleString("en-PH"); }

// "10:00 AM" → "10:00" (24-hour HH:MM the booking API / TIME columns expect)
function to24h(t: string): string {
  const m = t.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return t;
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ap = m[3]?.toUpperCase();
  if (ap === "PM" && h !== 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${min}`;
}
function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  // Build from LOCAL parts — toISOString() shifts the date a day in +UTC zones (PH).
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Read a File as a DOWNSCALED base64 data URL — sent to the booking API, which
// uploads it to Cloudinary when configured (otherwise it's skipped gracefully).
// Compression is not cosmetic: raw phone photos blow past Vercel's 4.5 MB
// request-body limit once base64-encoded. See src/lib/compressImage.ts.
function fileToBase64(file: File): Promise<string> {
  // Converting a HEIC (or shrinking a 12MP shot on a slow phone) takes a beat.
  // Without feedback the guest thinks the tap did nothing and adds the photo
  // twice. Only shown if it's actually slow, so quick uploads don't flicker.
  let loadingId: string | undefined;
  const timer = setTimeout(() => { loadingId = toast.loading("Preparing photo…"); }, 500);
  return fileToCompressedDataUrl(file)
    .catch(() => {
      toast.error(PHOTO_READ_ERROR, { duration: 6000 });
      return "";
    })
    .finally(() => {
      clearTimeout(timer);
      if (loadingId) toast.dismiss(loadingId);
    });
}

// Decode photos ONE AT A TIME. Guests are ~99% on phones, and a mid-range
// Android webview can exhaust its memory decoding several 12-megapixel images
// at once — the tab reloads and the half-filled form is lost. Sequential is
// slightly slower but survives cheap hardware.
async function addFilesSequentially(files: FileList, onEach: (name: string, data: string) => void) {
  for (const file of Array.from(files)) {
    const err = imageFileError(file);
    if (err) { toast.error(err); continue; }
    const data = await fileToBase64(file); // resolves "" and toasts on failure
    if (data) onEach(file.name, data);
  }
}

function formatDate(iso: string) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function formatDateLong(iso: string) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

// ── Icons ──────────────────────────────────────────────────────
function IcoChevLeft() { return <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>; }
function IcoArrowRight() { return <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>; }
function IcoCheck() { return <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>; }
function IcoCheckLg() { return <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>; }
function IcoShield() { return <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>; }
function IcoTag() { return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>; }
function IcoPlus() { return <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>; }
function IcoMinus() { return <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /></svg>; }
function IcoPhone() { return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.37 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.33 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" /></svg>; }
function IcoCreditCard() { return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg>; }
function IcoHome() { return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>; }
function IcoUpload() { return <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>; }
function IcoStar() { return <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15 9 22 10 17 15 18 22 12 18.5 6 22 7 15 2 10 9 9 12 2" /></svg>; }

const STEPS = ["Your details", "Amenities", "Payment", "Confirm", "Review"];

// Brand marks for the payment options (see public/images). Matched against the
// method key, provider and display name together, so a method stored as "bank"
// with provider "BPI" still resolves to the BPI logo. Unknown providers return
// null and fall back to the coloured initial badge.
function methodLogo(m: { payment_method?: string | null; provider?: string | null; payment_name?: string | null }): string | null {
  const key = `${m.payment_method ?? ""} ${m.provider ?? ""} ${m.payment_name ?? ""}`.toLowerCase();
  if (key.includes("gcash")) return "/images/gcash.svg";
  if (key.includes("bpi")) return "/images/bpi.svg";
  return null;
}

// One uploaded ID photo: original filename + base64 data. Guests may attach several.
type IdDoc = { name: string; data: string };
// senior: qualifies for the RA 9994 / RA 10754 20% discount. birthday is
// captured for verification at check-in and is required while senior is on.
type Info = { firstName: string; lastName: string; age: string; gender: string; email: string; phone: string; facebook: string; notes: string; validIds: IdDoc[]; senior: boolean; birthday: string };
// Additional (non-main) guests collect only name, age, gender + valid ID(s).
type ExtraGuest = { firstName: string; lastName: string; age: string; gender: string; validIds: IdDoc[]; senior: boolean; birthday: string };
// A payment method configured by the owner (Admin → Payment methods).
type PayMethod = { id: string; payment_name: string; payment_method: string; provider: string; account_details: string; payment_qr_link: string | null; is_active: boolean };
type Payment = { methodId: string; method: string; reference: string; proofName: string | null; proofData: string | null; idName: string | null; idData: string | null };

// One guest row plus the popup that edits it. The row is all that lives in the
// page; the form opens in a modal.
//
// The modal is PORTALLED to <body> on purpose. Its ancestors here carry
// `overflow: hidden` and an animated `translateY` (.page-enter), and a
// transformed ancestor becomes the containing block for `position: fixed` —
// which would quietly break the overlay. Portalling avoids that whole class of
// bug. `children` is unchanged from the accordion version, so no form JSX moved.
function GuestCard({ index, title, subtitle, rowTitle, rowNote, badge, complete, hasErrors, open, onToggle, onDone, filled, total, missing, children }: {
  index: number; title: string; subtitle: string; rowTitle: string; rowNote: string; badge?: string;
  complete: boolean; hasErrors: boolean; open: boolean;
  onToggle: () => void; onDone: () => void;
  filled: number; total: number; missing: string[]; children: React.ReactNode;
}) {
  const accent = hasErrors ? G.err : complete ? G.green : G.accent;
  const pct = total > 0 ? Math.round((filled / total) * 100) : 0;
  // Esc closes, and the page behind must not scroll under the sheet. Mirrors the
  // scroll-lock pattern already used in the owner portal.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onToggle(); };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", onKey); };
  }, [open, onToggle]);
  return (
    <div style={{
      border: hasErrors ? `2px solid ${G.err}` : complete ? `1px solid #ECE5D4` : `1.5px solid ${G.accent}`,
      borderRadius: 16, background: hasErrors ? G.errField : G.white, marginBottom: 12,
    }}>
      {/* The row's action is a labelled button, not a bare chevron — "Fill in"
          says what tapping does; "Edit" says the guest is already finished. */}
      <button type="button" onClick={onToggle} aria-expanded={open}
        style={{ display: "flex", alignItems: "center", gap: 14, width: "100%", padding: 18, background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
        {/* A number, not a person glyph — it reads as "guest 1 of N" and makes
            the list feel like an ordered checklist rather than a set of icons. */}
        <span style={{ width: 40, height: 40, flex: "none", borderRadius: "50%", display: "grid", placeItems: "center", fontSize: 15, fontWeight: 700, background: hasErrors ? G.errBg : complete ? G.greenBg : "#F3EADA", color: accent }}>
          {complete
            ? <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
            : index}
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <span style={{ fontSize: 16, fontWeight: 600, color: G.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rowTitle}</span>
            {badge && <span style={{ flex: "none", fontSize: 10.5, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: G.accentInk, background: "#F3EADA", padding: "3px 8px", borderRadius: 999 }}>{badge}</span>}
          </span>
          <span style={{ display: "block", fontSize: 13.5, color: hasErrors ? G.err : complete ? G.green : G.muted, marginTop: 3 }}>{rowNote}</span>
        </span>
        <span style={{ flex: "none", fontSize: 13.5, fontWeight: 600, borderRadius: 999,
          ...(complete
            ? { color: G.accentInk, border: `1px solid ${G.line}`, padding: "10px 18px" }
            : { color: G.white, background: G.accent, padding: "11px 20px" }) }}>{complete ? "Edit" : "Fill in"}</span>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="gc-overlay" role="dialog" aria-modal="true" aria-label={title} onClick={onToggle}
          style={{ position: "fixed", inset: 0, zIndex: 120, display: "flex", justifyContent: "center", background: "rgba(20,15,10,0.5)" }}>
          {/* stopPropagation so clicks inside the form don't reach the backdrop */}
          <div className="gc-panel" onClick={(e) => e.stopPropagation()}
            style={{ background: G.white, width: "100%", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 -10px 44px rgba(20,15,10,.28)" }}>
            <div style={{ flex: "none", padding: "16px 20px 14px", borderBottom: "1px solid #F0E8D8", display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="gc-grab" style={{ width: 42, height: 4, borderRadius: 3, background: "#E1D8C6", margin: "0 auto 2px" }} />
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontFamily: "'Fraunces', Georgia, serif", fontSize: 21, fontWeight: 500, color: G.ink }}>{title}</span>
                  <span style={{ display: "block", fontSize: 13.5, color: G.muted, marginTop: 3 }}>{subtitle}</span>
                </span>
                <button type="button" onClick={onToggle} aria-label="Close"
                  style={{ flex: "none", width: 40, height: 40, borderRadius: "50%", border: "1px solid #E1D8C6", background: "transparent", display: "grid", placeItems: "center", cursor: "pointer", color: G.ink }}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                </button>
              </div>
              {/* Progress is measured in filled fields, so it moves as they type */}
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, height: 7, borderRadius: 4, background: "#EFE4CE", overflow: "hidden" }}>
                  <div style={{ width: `${pct}%`, height: "100%", background: complete ? G.green : G.accent, borderRadius: 4, transition: "width .25s ease" }} />
                </div>
                <span style={{ flex: "none", fontSize: 12.5, fontWeight: 600, color: complete ? G.green : G.muted, whiteSpace: "nowrap" }}>
                  {complete ? "All set" : `${filled} of ${total} filled`}
                </span>
              </div>
            </div>
            {/* the only scroller — keeps Save pinned no matter how tall the form is */}
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "20px 20px 22px", display: "flex", flexDirection: "column", gap: 20 }}>{children}</div>
            <div style={{ flex: "none", padding: "14px 20px calc(16px + env(safe-area-inset-bottom))", borderTop: "1px solid #F0E8D8", background: G.white, display: "flex", flexDirection: "column", gap: 10 }}>
              {/* A greyed button that says nothing is the thing we keep fixing —
                  print the reason above it instead of failing silently. */}
              {/* Tell them what is still below the fold, so the ID step is never
                  a surprise they scroll past. */}
              {!complete && missing.some((m) => m.includes("photo")) && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontSize: 12.5, color: G.muted }}>
                  <span style={{ color: G.accent, display: "inline-flex" }}><IcoShield /></span>
                  Next below: a photo of the valid ID
                </div>
              )}
              {!complete && missing.length > 0 && (
                <div style={{ fontSize: 13, color: G.muted, textAlign: "center" }}>
                  Fill the {missing.length} item{missing.length > 1 ? "s" : ""} above to save this guest
                </div>
              )}
              <button type="button" onClick={onDone}
                style={{ width: "100%", padding: 16, borderRadius: 14, border: "none", fontFamily: "inherit", fontSize: 16, fontWeight: 600, cursor: "pointer",
                  background: complete ? G.accent : G.offBg, color: complete ? G.white : G.offInk }}>Save this guest</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

// ── Guest form primitives (Claude Design: "Guest Details Modal") ──────────
// Plain-language labels, "required" spelled out, and every control clearing
// 48px so the sheet is usable one-handed on a phone.
const G = {
  ink: "#1F160E", muted: "#8B7458", line: "#E0CEB2", line2: "#D4BE9A",
  accent: "#B07848", accentInk: "#8C5A2E", white: "#FFFCF4", soft: "#FAF7F1",
  green: "#2F7D55", greenBg: "#E7F2EA", err: "#A8492F", errBg: "#FBEDE9",
  errLine: "#F0CFC6", errField: "#FFF8F6", offBg: "#E3D6C0", offInk: "#97866F",
};

// Before-you-pay gate. Its own small palette rather than entries in G: the
// gate is a dark-on-cream document sitting inside a cream form, so it needs a
// hairline and a green that read against #FFFDF8 rather than against the page.
// TG_GREEN is lighter than G.green (#2F7D55) on purpose — at 9% opacity behind
// the accepted checkbox, the darker one goes grey.
const TG_HAIR = "#E6DFCF";
const TG_GREEN = "#5B9E6B";
const TG_CRIT_TEXT: React.CSSProperties = { color: "#DCCFB8", textWrap: "pretty" };
const TG_NEUTRAL_TEXT: React.CSSProperties = { fontSize: 13.5, lineHeight: 1.5, color: "#5A4E3F", textWrap: "pretty" };
const TG_ICON_WELL: React.CSSProperties = {
  flex: "none", width: 28, height: 28, borderRadius: 9, background: "#F4EEE1",
  border: `1px solid ${TG_HAIR}`, display: "grid", placeItems: "center",
};

function AskLabel({ label, required, hint }: { label: string; required?: boolean; hint?: string }) {
  return (
    <>
      <div style={{ fontSize: 15, fontWeight: 600, color: G.ink, marginBottom: hint ? 6 : 9 }}>
        {label}{required && <span style={{ color: G.err, fontWeight: 600 }}> required</span>}
      </div>
      {hint && <div style={{ fontSize: 13, color: G.muted, lineHeight: 1.55, marginBottom: 10 }}>{hint}</div>}
    </>
  );
}

// Age as a stepper, but the number is also typeable — tapping + eleven times
// to reach 29 is nobody's idea of fast. Typed input is NOT clamped as you
// type ("1" on the way to "18" would jump to 18); the existing range check
// flags it, and the ± buttons still clamp, so a stray 200 self-corrects on the
// next tap. uid=197609(John Aerol Tapales) gid=197121 groups=197121 lands on the input so a failed Continue can actually focus it
// — it used to sit on the wrapping div, which cannot take focus.
function AgeStepper({ value, onChange, min, max, note, invalid, id }: {
  value: string; onChange: (v: string) => void; min: number; max: number; note: string; invalid?: boolean; id?: string;
}) {
  const n = parseInt(value, 10);
  const cur = isNaN(n) ? null : n;
  const step = (d: number) => onChange(String(Math.min(max, Math.max(min, (cur ?? (d > 0 ? min - 1 : max + 1)) + d))));
  const pad: React.CSSProperties = { width: 46, height: 46, flex: "none", borderRadius: 11, background: "#F3EADA", border: "none", display: "grid", placeItems: "center", color: G.accentInk, fontSize: 21, cursor: "pointer", fontFamily: "inherit", lineHeight: 1 };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 4, border: `1.5px solid ${invalid ? G.err : G.line2}`, borderRadius: 14, background: invalid ? G.errField : G.white, padding: 5 }}>
        <button type="button" aria-label="Younger" onClick={() => step(-1)} style={pad}>&minus;</button>
        <input id={id} type="text" inputMode="numeric" aria-label="Age" placeholder="–" value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
          style={{ width: 56, textAlign: "center", fontSize: 18, fontWeight: 600, color: G.ink, border: "none", background: "transparent", outline: "none", fontFamily: "inherit", padding: 0 }} />
        <button type="button" aria-label="Older" onClick={() => step(1)} style={pad}>+</button>
      </div>
      <div style={{ fontSize: 13, color: invalid ? G.err : G.muted, flex: 1, minWidth: 150, fontWeight: invalid ? 600 : 400 }}>{note}</div>
    </div>
  );
}

function GenderChips({ value, onChange, name }: { value: string; onChange: (v: string) => void; name: string }) {
  return (
    <div style={{ display: "flex", gap: 9 }}>
      {["Male", "Female", "Other"].map((g) => {
        const on = value === g;
        return (
          <button key={g} type="button" aria-pressed={on} aria-label={`${name}: ${g}`} onClick={() => onChange(g)}
            style={{ flex: 1, textAlign: "center", padding: "14px 8px", borderRadius: 14, fontFamily: "inherit", cursor: "pointer",
              border: `1.5px solid ${on ? G.accent : G.line}`, background: on ? "rgba(176,120,72,.08)" : G.white,
              fontSize: 15, fontWeight: on ? 600 : 400, color: G.ink }}>{g}</button>
        );
      })}
    </div>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Birthday as three dropdowns rather than <input type="date">. The native date
// picker is a calendar that opens on the current month — reaching 1958 from
// there is a lot of tapping, and this field is aimed squarely at people born
// 60+ years ago. Day options follow the chosen month so 31 February can't be
// entered. Emits "" until all three are chosen, so validation still catches a
// half-filled date.
function BirthdayPicker({ value, onChange, invalid }: {
  value: string; onChange: (v: string) => void; invalid: boolean;
}) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-") : ["", "", ""];
  const [year, setYear] = useState(parsed[0]);
  const [month, setMonth] = useState(parsed[1]);
  const [day, setDay] = useState(parsed[2]);
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: thisYear - 1899 }, (_, i) => String(thisYear - i));
  const daysInMonth = month
    ? new Date(Number(year) || 2000, Number(month), 0).getDate()
    : 31;
  const emit = (y: string, m: string, d: string) => {
    // Trim an out-of-range day when the month changes (e.g. Mar 31 → Feb).
    const max = m ? new Date(Number(y) || 2000, Number(m), 0).getDate() : 31;
    const dd = d && Number(d) > max ? "" : d;
    setYear(y); setMonth(m); setDay(dd);
    onChange(y && m && dd ? `${y}-${m}-${dd}` : "");
  };
  const sel: React.CSSProperties = {
    width: "100%", boxSizing: "border-box", padding: "12px 13px", borderRadius: 12,
    border: `1.5px solid ${invalid ? G.err : G.line2}`, background: invalid ? G.errField : G.white,
    fontFamily: "inherit", fontSize: 15, color: G.ink, appearance: "none", WebkitAppearance: "none",
  };
  const cap: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 600, color: "#6F5B43", marginBottom: 5 };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <label style={{ display: "block" }}>
        <span style={cap}>Month</span>
        <select value={month} onChange={(e) => emit(year, e.target.value, day)} style={sel}>
          <option value="">Choose month</option>
          {MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>)}
        </select>
      </label>
      <div style={{ display: "flex", gap: 12 }}>
        <label style={{ flex: 1, minWidth: 0 }}>
          <span style={cap}>Day</span>
          <select value={day} onChange={(e) => emit(year, month, e.target.value)} style={sel}>
            <option value="">Day</option>
            {Array.from({ length: daysInMonth }, (_, i) => String(i + 1).padStart(2, "0")).map((d) => <option key={d} value={d}>{Number(d)}</option>)}
          </select>
        </label>
        <label style={{ flex: 1, minWidth: 0 }}>
          <span style={cap}>Year</span>
          <select value={year} onChange={(e) => emit(e.target.value, month, day)} style={sel}>
            <option value="">Year</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}

// Senior citizen / PWD claim. A big tappable checkmark row rather than a switch
// — switches read as a setting, and this is a claim the guest is making. The
// eligibility card spells out who qualifies in plain words, because "senior or
// PWD" alone leaves people guessing and the wrong guess costs them 20%.
function SeniorPwdField({ on, birthday, onToggle, onBirthday, invalid, idPrefix, main }: {
  on: boolean; birthday: string; onToggle: (v: boolean) => void; onBirthday: (v: string) => void;
  invalid: boolean; idPrefix: string; main: boolean;
}) {
  return (
    <div>
      <div style={{ fontSize: 15, fontWeight: 600, color: G.ink, marginBottom: 5 }}>Discount</div>
      <div style={{ fontSize: 13, color: "#6F5B43", lineHeight: 1.55, marginBottom: 10 }}>
        Senior citizens and persons with disability get 20% off their share of the room.
      </div>

      <button type="button" role="checkbox" aria-checked={on} onClick={() => onToggle(!on)}
        style={{ display: "flex", alignItems: "flex-start", gap: 14, width: "100%", textAlign: "left", fontFamily: "inherit", cursor: "pointer", padding: 14, borderRadius: 14, boxSizing: "border-box",
          border: `2px solid ${on ? G.accent : G.line2}`, background: on ? "rgba(176,120,72,.08)" : G.white }}>
        <span style={{ flex: "none", width: 28, height: 28, borderRadius: 8, display: "grid", placeItems: "center", color: G.white,
          border: `2px solid ${on ? G.accent : "#C4B398"}`, background: on ? G.accent : G.white }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: on ? 1 : 0 }}><polyline points="20 6 9 17 4 12" /></svg>
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 15, fontWeight: 600, color: G.ink, lineHeight: 1.35 }}>
            {main ? "I am a senior citizen or a PWD" : "This guest is a senior citizen or a PWD"}
          </span>
          <span style={{ display: "block", fontSize: 12.5, color: "#6F5B43", marginTop: 4, lineHeight: 1.45 }}>Tap this box to claim the 20% discount.</span>
        </span>
      </button>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "12px 14px", marginTop: 10, borderRadius: 13, background: G.soft, border: "1px solid #ECE0CC" }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: G.ink }}>You can tick the box if either is true:</div>
        {[
          main
            ? <>You are <strong style={{ color: G.ink }}>60 years old or older</strong></>
            : <>This guest is <strong style={{ color: G.ink }}>60 years old or older</strong></>,
          main
            ? <>You have a <strong style={{ color: G.ink }}>PWD ID</strong> from your city or municipality</>
            : <>This guest has a <strong style={{ color: G.ink }}>PWD ID</strong> from their city or municipality</>,
        ].map((line, i) => (
          <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <span style={{ flex: "none", width: 5, height: 5, borderRadius: "50%", background: G.accent, marginTop: 8 }} />
            <span style={{ fontSize: 13, color: "#6F5B43", lineHeight: 1.5 }}>{line}</span>
          </div>
        ))}
        <div style={{ fontSize: 12.5, color: G.muted, lineHeight: 1.5, marginTop: 2 }}>
          {main ? "Bring that same ID with you at check-in." : "They must bring that same ID at check-in."} Not sure? Leave the box unticked.
        </div>
      </div>

      {on && (
        <div id={`f-${idPrefix}birthday`} style={{ marginTop: 12, padding: 14, borderRadius: 14, border: `2px solid ${invalid ? G.err : G.accent}`, background: invalid ? G.errField : "rgba(176,120,72,.06)" }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: G.ink, marginBottom: 4 }}>
            {main ? "What is your birthday?" : "What is their birthday?"}<span style={{ color: G.err }}> required</span>
          </div>
          <div style={{ fontSize: 12.5, color: "#6F5B43", lineHeight: 1.55, marginBottom: 12 }}>
            Use the date printed on {main ? "your" : "their"} senior citizen or PWD ID.
          </div>
          <BirthdayPicker value={birthday} onChange={onBirthday} invalid={invalid} />
          {invalid && <div style={{ fontSize: 12.5, color: G.err, fontWeight: 600, marginTop: 10 }}>Choose the month, day and year.</div>}
        </div>
      )}
    </div>
  );
}

// Numbered to-do shown once at the top of the popup body.
function MissingList({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  const head = items.length === 1 ? "One thing is still needed" : `${items.length} things are still needed`;
  return (
    <div style={{ display: "flex", gap: 12, padding: "14px 16px", borderRadius: 14, background: G.errBg, border: `1px solid ${G.errLine}` }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={G.err} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", marginTop: 1 }}><circle cx="12" cy="12" r="10" /><path d="M12 8v5M12 16h.01" /></svg>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14.5, fontWeight: 600, color: "#7E3320", marginBottom: 6 }}>{head}</div>
        <div style={{ fontSize: 13.5, color: "#7E3320", lineHeight: 1.7 }}>
          {items.map((t, i) => <div key={i}>{i + 1}. {t}</div>)}
        </div>
      </div>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "12px 14px", borderRadius: 12, borderWidth: 1, borderStyle: "solid", borderColor: "#D4BE9A", fontSize: 14, background: "#FFFCF4", color: "#1F160E", fontFamily: "inherit", outline: "none", boxSizing: "border-box",
};

function UploadField({ label, sub, value, onChange, invalid, id }: { label: string; sub: string; value: string | null; onChange: (name: string, data: string) => void; invalid?: boolean; id?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div id={id}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".12em", color: "#1F160E", marginBottom: 8 }}>{label}</div>
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/gif,image/webp" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) { const err = imageFileError(f); if (err) { toast.error(err); e.target.value = ""; return; } fileToBase64(f).then((data) => { if (data) onChange(f.name, data); }); } }} />
      <button onClick={() => ref.current?.click()}
        style={{ width: "100%", padding: 16, borderRadius: 14, border: invalid ? "1px solid #ef4444" : value ? "1px solid #B07848" : "1px dashed #D4BE9A", background: value ? "rgba(176,120,72,.06)" : "#FAF7F1", display: "flex", alignItems: "center", gap: 14, textAlign: "left", cursor: "pointer" }}>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: value ? "#22C55E" : "#EFE4CE", display: "grid", placeItems: "center", color: value ? "#fff" : "#A88E63", flex: "none" }}>
          {value ? <IcoCheckLg /> : <IcoUpload />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#1F160E" }}>{value || "Click to upload"}</div>
          <div style={{ fontSize: 11.5, color: "#8B7458", marginTop: 2 }}>{value ? "Uploaded — tap to replace" : sub}</div>
        </div>
      </button>
      {invalid && <div style={{ fontSize: 11, color: "#ef4444", marginTop: 6 }}>Required</div>}
    </div>
  );
}

function ReviewBlock({ title, onEdit, children }: { title: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <div style={{ padding: "18px 0", borderBottom: "1px solid #E0CEB2" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".12em", color: "#1F160E" }}>{title}</div>
        <button onClick={onEdit} style={{ fontSize: 12, fontWeight: 600, textDecoration: "underline", background: "transparent", border: "none", cursor: "pointer", color: "#1F160E" }}>Edit</button>
      </div>
      {children}
    </div>
  );
}

// Compact dark valid-ID uploader reused for each additional guest. Supports
// attaching several photos (e.g. front & back of an ID, or multiple IDs).
function GuestIdUpload({ values, onAdd, onRemove, invalid, id, title = "Photo of their valid ID", accepted, requiredMsg = "Please add a photo of this guest's ID." }: { values: IdDoc[]; onAdd: (name: string, data: string) => void; onRemove: (index: number) => void; invalid?: boolean; id?: string; title?: string; accepted?: string; requiredMsg?: string }) {
  const pick = (capture?: boolean) => {
    const f = document.createElement("input");
    f.type = "file";
    f.accept = "image/*";
    if (!capture) f.multiple = true; // file picker may select several at once
    if (capture) (f as unknown as { capture: string }).capture = "environment";
    f.onchange = (e) => { const files = (e.target as HTMLInputElement).files; if (files) addFilesSequentially(files, onAdd); };
    f.click();
  };
  // Camera first — most guests are on a phone and photographing the ID beats
  // hunting for a saved file.
  const tile = (primary: boolean): React.CSSProperties => ({
    flex: 1, minWidth: 0, padding: "20px 12px", borderRadius: 16, cursor: "pointer", fontFamily: "inherit",
    display: "flex", flexDirection: "column", alignItems: "center", gap: 8, textAlign: "center",
    border: primary
      ? `${invalid ? 2 : 1.5}px solid ${invalid ? G.err : G.accent}`
      : `1.5px dashed ${G.line2}`,
    background: primary ? (invalid ? G.errField : "rgba(176,120,72,.07)") : G.soft,
  });
  return (
    <div id={id}>
      <AskLabel label={title} required hint={accepted ?? "Take a picture of the driver's licence, passport, national ID or school ID. Make sure the name and photo are readable. Everyone aged 10 and above needs one."} />
      {invalid && <div style={{ fontSize: 13, color: G.err, fontWeight: 600, marginBottom: 10 }}>{requiredMsg}</div>}
      <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
        <button type="button" onClick={() => pick(true)} style={tile(true)}>
          <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={invalid ? G.err : G.accentInk} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          <span style={{ fontSize: 15, fontWeight: 600, color: G.ink }}>Take a photo</span>
          <span style={{ fontSize: 12, color: G.muted }}>Opens your camera</span>
        </button>
        <button type="button" onClick={() => pick(false)} style={tile(false)}>
          <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={G.accentInk} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          <span style={{ fontSize: 15, fontWeight: 600, color: G.ink }}>Choose a photo</span>
          <span style={{ fontSize: 12, color: G.muted }}>From your phone or computer</span>
        </button>
      </div>
      {values.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {values.map((doc, idx) => (
            <div key={idx} style={{ display: "flex", alignItems: "center", gap: 14, padding: 12, border: `1px solid ${G.line}`, borderRadius: 14, background: G.soft }}>
              <ImageThumb src={doc.data} alt={doc.name} size={62} rounded={11} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: G.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{doc.name}</div>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 600, color: "#15803D", background: "#DCFCE7", padding: "4px 10px", borderRadius: 999, marginTop: 6 }}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Added
                </span>
              </div>
              <button type="button" onClick={() => onRemove(idx)} style={{ flex: "none", fontSize: 13, fontWeight: 600, color: "#B4453C", background: "transparent", border: "none", cursor: "pointer", padding: 8, fontFamily: "inherit" }}>Remove</button>
            </div>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12.5, color: G.muted, marginTop: 10 }}>You can add more than one photo — front and back, for example.</div>
    </div>
  );
}

function CheckoutInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { data: session, status: authStatus } = useSession();

  const roomId = sp.get("roomId") || "1";
  const stayType = sp.get("stayType") || "21";
  const checkInTime = sp.get("checkIn") || "7:00 PM";
  const checkOutTime = sp.get("checkOut") || "4:00 PM";
  const windowLabel = sp.get("windowLabel") || "Full stay";
  const date = sp.get("date") || "";
  const adults = Number(sp.get("adults") || 2);
  const children = Number(sp.get("children") || 0);
  const infants = Number(sp.get("infants") || 0);
  // Overnight (21h) stays can span multiple nights; 10h sessions are always 1.
  const nights = stayType === "10" ? 1 : Math.max(1, Number(sp.get("nights") || 1));

  // Live haven by id; fall back to mock so the page renders while loading.
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId ?? "");
  const { data: havenRes } = useGetHavenByIdQuery(roomId, { skip: !roomId || !isUuid });
  const liveHaven = (havenRes as { data?: Record<string, unknown> } | undefined)?.data;
  const room = liveHaven ? havenToRoom(liveHaven) : (mockRooms.find((r) => r.id === roomId) || mockRooms[0]);
  // A non-uuid roomId ("mock-1" / legacy "1") means the guest started from the
  // placeholder room. Submitting it sends haven_id: null plus the mock's name,
  // which the server can't price ("We couldn't verify the price for this
  // room") — so swap in the live property's uuid before anything is quoted.
  const { data: havensList } = useGetHavensQuery({}, { skip: isUuid });
  const fallbackHavenId = (havensList as Record<string, unknown>[] | undefined)?.[0]?.uuid_id;
  useEffect(() => {
    if (isUuid || typeof fallbackHavenId !== "string" || !fallbackHavenId) return;
    const next = new URLSearchParams(sp.toString());
    next.set("roomId", fallbackHavenId);
    router.replace(`/checkout?${next.toString()}`);
  }, [isUuid, fallbackHavenId, sp, router]);

  const [step, setStep] = useState(0);
  // ALWAYS update this with the functional form — setInfo((prev) => ...) — never
  // setInfo({ ...info, ... }). Photo uploads write into `info.validIds` from an
  // async callback, and compressing a 12MP phone photo takes 1–3 seconds. A
  // handler that closes over a stale `info` and fires during that window
  // overwrites the finished upload with the older snapshot, silently emptying
  // validIds — the guest sees their ID thumbnail, submits, and the booking is
  // stored with no ID attached.
  const [info, setInfo] = useState<Info>({ firstName: "", lastName: "", age: "", gender: "Male", email: "", phone: "", facebook: "", notes: "", validIds: [], senior: false, birthday: "" });
  const [payment, setPayment] = useState<Payment>({ methodId: "", method: "", reference: "", proofName: null, proofData: null, idName: null, idData: null });
  // Amenities — optional. An amenity is only billed/saved once it's switched ON
  // AND has at least one booked guest selected for it (see fieldErrors step 1).
  // `guestKeys` holds keys like "main" or "x0"/"x1" (matching extraGuests index),
  // capped at the total number of guests in the booking (owner rule, 2026-09-22).
  // Fee is PER PERSON using the amenity: Amenity Total = users × rate.
  // Owner-editable per haven (Haven Management -> Add-ons); ₱150 is only the
  // fallback when the owner hasn't set one — see haven-adapter.ts.
  const DEFAULT_AMENITY_RATE = 150;
  // Mock rooms (fallback while a live haven loads) don't carry these fields —
  // cast rather than widen `room`'s shared type, which many other lines below
  // depend on structurally.
  const roomAmenityFees = room as { swimmingPoolAmenityFee?: number; basketballCourtAmenityFee?: number };
  const AMENITIES = [
    { key: "swimmingPool", name: "Swimming Pool", fee: roomAmenityFees.swimmingPoolAmenityFee ?? DEFAULT_AMENITY_RATE },
    { key: "basketballCourt", name: "Basketball Court", fee: roomAmenityFees.basketballCourtAmenityFee ?? DEFAULT_AMENITY_RATE },
  ] as const;
  type AmenityKey = typeof AMENITIES[number]["key"];
  const [amenities, setAmenities] = useState<Record<AmenityKey, { enabled: boolean; guestKeys: string[] }>>({
    swimmingPool: { enabled: false, guestKeys: [] },
    basketballCourt: { enabled: false, guestKeys: [] },
  });
  const toggleAmenity = (key: AmenityKey) =>
    setAmenities((prev) => ({ ...prev, [key]: { ...prev[key], enabled: !prev[key].enabled } }));
  // Number of amenity users can never exceed the total number of guests in the
  // booking (owner rule, 2026-09-22) — computed from the raw pax counts rather
  // than `extraGuests.length` so it's correct from first render, before that
  // state's resize effect runs.
  const totalBookingGuests = Math.max(1, adults + children + infants);
  const toggleAmenityGuest = (key: AmenityKey, guestKey: string) =>
    setAmenities((prev) => {
      const cur = prev[key].guestKeys;
      const has = cur.includes(guestKey);
      if (!has && cur.length >= totalBookingGuests) return prev; // cap: total guests in the booking
      return { ...prev, [key]: { ...prev[key], guestKeys: has ? cur.filter((k) => k !== guestKey) : [...cur, guestKey] } };
    });
  // Terms acceptance. Gated on step 0 -> 1, i.e. BEFORE the payment step reveals
  // the GCash/BPI details — never at the final Review step. The down payment is
  // a manual transfer the guest makes outside the app, so by the time they press
  // Submit the money is already gone and a no-refund term shown there would be
  // disclosed after the decision it governs. `termsAt` is the moment of the tick
  // and is stored on the booking alongside the version (see /lib/terms.ts).
  const [termsOk, setTermsOk] = useState(false);
  const [termsAt, setTermsAt] = useState<string | null>(null);
  // Phone-only: whether the two logistics facts are unfolded. Desktop shows
  // them unconditionally, so this never leaves `false` there.
  const [termsOpen, setTermsOpen] = useState(false);
  const acceptTerms = (on: boolean) => {
    setTermsOk(on);
    setTermsAt(on ? new Date().toISOString() : null);
  };
  // Active payment methods (with QR + account details) configured by the owner.
  const [methods, setMethods] = useState<PayMethod[]>([]);
  useEffect(() => {
    fetch("/api/payment-methods")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => {
        const active: PayMethod[] = (Array.isArray(j?.data) ? j.data : []).filter((m: PayMethod) => m.is_active);
        setMethods(active);
        setPayment((p) => (p.methodId || !active[0]) ? p : { ...p, methodId: active[0].id, method: active[0].payment_method });
      })
      .catch(() => {});
  }, []);
  const selectedMethod = methods.find((m) => m.id === payment.methodId) || null;
  const [copied, setCopied] = useState(false);
  const copyAccount = () => {
    try { if (selectedMethod && navigator.clipboard) navigator.clipboard.writeText(selectedMethod.account_details); } catch { /* ignore */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const [submitting, setSubmitting] = useState(false);
  // Show field markings only after a failed Continue/Confirm; clear on step change.
  const [showErrors, setShowErrors] = useState(false);
  useEffect(() => { setShowErrors(false); }, [step]);

  // Each booking covers every named guest (adults + children + infants); guest 1
  // is the main guest above, so collect reduced details for everyone beyond the first.
  const extraCount = Math.max(0, adults + children + infants - 1);
  const [extraGuests, setExtraGuests] = useState<ExtraGuest[]>([]);
  useEffect(() => {
    setExtraGuests((prev) => {
      const next = prev.slice(0, extraCount);
      while (next.length < extraCount) next.push({ firstName: "", lastName: "", age: "", gender: "Male", validIds: [], senior: false, birthday: "" });
      return next;
    });
  }, [extraCount]);
  const updateGuest = (i: number, patch: Partial<ExtraGuest>) =>
    setExtraGuests((prev) => prev.map((g, idx) => (idx === i ? { ...g, ...patch } : g)));
  // Guests are ordered adults → children → infants. The main guest is adult #1,
  // so an extra guest's type follows its overall position (i + 2, main = 1).
  const guestType = (i: number): "adult" | "child" | "infant" => {
    const pos = i + 2;
    if (pos <= adults) return "adult";
    if (pos <= adults + children) return "child";
    return "infant";
  };

  // Which guest card is expanded. 0 = main guest, 1..n = extraGuests[0..n-1].
  // Only one is open at a time, so a 4-pax booking reads as a short checklist
  // instead of four stacked forms. Clamped on read (below) because extraGuests
  // resizes by effect when the pax counts change.
  // Starts closed. It defaulted to 0 back when this was an inline accordion,
  // where an open first section was helpful; as a modal that same default threw
  // a popup over the page before the guest had done anything.
  const [openGuest, setOpenGuest] = useState<number | null>(null);

  // Owner-editable weekend/holiday calendar (System → Settings in the admin
  // portal); falls back to Fri/Sat + built-in PH holidays if unreachable.
  const calendarRules = useCalendarRules();
  // Weekday vs weekend/holiday rate based on the check-in date.
  // A Daycation follows the night before it (Sat/Sun weekend, Fri weekday).
  const daycation = isDaycation(stayType, checkInTime, checkOutTime);
  const isWeekendRate = isWeekendOrHoliday(date, calendarRules, daycation);
  // Amenities availability rule (owner spec, 2026-09-22): the "Choose your
  // amenities" step only shows for a Friday, Saturday or Sunday check-in date —
  // a plain calendar-day check, independent of the pricing weekend/holiday
  // calendar (`isWeekendRate` above also counts PH holidays and the owner's
  // editable weekend days, which is NOT what this rule keys off).
  const amenitiesAvailable = (() => {
    if (!date) return false;
    const dow = new Date(date + "T00:00:00").getDay(); // 0=Sun..6=Sat
    return dow === 0 || dow === 5 || dow === 6; // Sun, Fri, Sat
  })();
  // Step indicators render off THIS, not the raw STEPS array — it drops the
  // "Amenities" entry (and its underlying step index, 1) on a weekday booking
  // so the guest never sees a step for something they can't use.
  const visibleSteps = STEPS.map((label, index) => ({ label, index })).filter((s) => amenitiesAvailable || s.index !== 1);
  const visiblePos = visibleSteps.findIndex((s) => s.index === step); // this step's position among the ones actually shown
  // D'Lux pricing: base rate covers 2 pax; each extra adult/young adult adds a
  // per-pax fee CHARGED PER NIGHT. "Children (7 under)" are exempt from the fee.
  // No cleaning or service fee.
  const feePax = adults + children; // adults + young adults; excludes 7-under
  const extraPaxCount = Math.max(0, feePax - room.basePax);
  // Owner-set seasonal rates (Finance → Seasonal Rates). A night inside an
  // active season is charged the seasonal rate, overriding both the regular
  // and the long-term rate.
  const seasons = useSeasonalRates();
  // Senior citizen / PWD: 20% off each qualifying guest's share of the ROOM
  // (basePrice), never the pax fee. Comes off before any promo code, so a promo
  // lands on the already-reduced subtotal — the statutory discount is protected.
  const seniorCount = (info.senior ? 1 : 0) + extraGuests.filter((g) => g.senior).length;
  // Stay price: 10h single session, or 21h × nights (each night priced by its
  // own date) — UNLESS the stay is long enough to qualify for a long-term tier
  // (3/11/18/26+ nights), in which case a flat nightly rate applies to the
  // non-seasonal nights. A long-term stay charges its own per-pax-per-night fee
  // INSTEAD of the normal one. quoteStay() is the same helper createBooking
  // re-prices the booking with, so what's shown here is what the server accepts.
  const quote = quoteStay({ stayType, checkInISO: date, nights, rates: room, rules: calendarRules, seasons, feePax, seniorCount, daycation });
  const basePrice = quote.roomTotal;
  // "₱X/night · Long-term rate" only when one flat long-term rate (the haven's
  // or a season's) priced every night. Seasons are not named to the guest.
  const bundleRate = quote.flatLongTermRate;
  const bundleLabel = bundleRate != null ? "Long-term rate" : null;
  const paxFeeRate = quote.paxFeeRate;
  const paxFee = quote.paxFee;
  // The season (if any) that rules out promos on this stay.
  const blockingSeason = promoBlockingSeason(stayType, date, nights, seasons);
  // Refundable security deposit, collected at check-in — scales with nights
  // booked (owner spec, 2026-08-19): 3-10 nights ₱1,500, 11-17 ₱2,000,
  // 18-25 ₱3,000, 26+ ₱5,000, ₱1,000 otherwise (incl. Daycation/Nightcation).
  const SECURITY_DEPOSIT = securityDepositFor(nights, stayType, room as { securityDeposit?: number; depositTier1Amount?: number; depositTier2Amount?: number; depositTier3Amount?: number; depositTier4Amount?: number });
  const seniorDiscount = quote.seniorDiscount;
  const subtotal = quote.subtotal;
  // Passing the email lets the server drop promotions this guest has already
  // redeemed — otherwise a signed-out repeat guest sees the automatic offer in
  // the summary all the way to submit, and only then gets refused.
  const { data: activePromotions } = useGetActivePromotionsQuery({ email: info.email });

  // Promo code — validated against /api/discounts/validate as the guest types.
  // ?promo= arrives pre-filled from the home page's promo banner and auto-applies.
  type AppliedDiscount = { id: string; code: string; name: string; discount_type: "percentage" | "fixed"; discount_value: number; discount_amount: number };
  const [promoInput, setPromoInput] = useState(sp.get("promo") || "");
  const [appliedDiscount, setAppliedDiscount] = useState<AppliedDiscount | null>(null);
  const [promoStatus, setPromoStatus] = useState<"idle" | "checking" | "error">("idle");
  const [promoError, setPromoError] = useState("");
  // Claiming a promo (typing a code, or taking an automatic one) is
  // account-bound — see PromoLoginGate. A guest can still check out at full
  // price; only the discount itself waits on a session.
  const [promoGateOpen, setPromoGateOpen] = useState(false);
  const applyPromo = async (codeOverride?: string) => {
    const code = (codeOverride ?? promoInput).trim();
    if (!code) return;
    if (authStatus !== "authenticated") { setPromoGateOpen(true); return; }
    if (blockingSeason) {
      setAppliedDiscount(null);
      setPromoStatus("error");
      setPromoError(`Promos don't apply to ${blockingSeason.name} dates.`);
      return;
    }
    setPromoStatus("checking");
    setPromoError("");
    try {
      const res = await fetch("/api/discounts/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `nights` lets a per-night code quote its real value here; the server
        // re-derives it from the dates at submit, so this is a preview figure.
        // No user_id: the server reads the session itself now, since a field the
        // browser controls was a rule the browser could opt out of. `guest_email`
        // is the identity for a guest who never signs in — which is most of them.
        // `check_in_date` + `stay_type` let the server refuse a code on dates
        // covered by a season that doesn't allow promos.
        body: JSON.stringify({ code, haven_id: isUuid ? roomId : null, amount: subtotal, nights, guest_email: info.email, check_in_date: date, stay_type: stayType }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setAppliedDiscount(null);
        setPromoStatus("error");
        setPromoError(json.error || "This promo code is invalid or has expired.");
        return;
      }
      setAppliedDiscount(json.data);
      setPromoStatus("idle");
      toast.success(`"${json.data.code}" applied.`);
    } catch {
      setAppliedDiscount(null);
      setPromoStatus("error");
      setPromoError("Network error. Please try again.");
    }
  };
  const removePromo = () => { setAppliedDiscount(null); setPromoInput(""); setPromoStatus("idle"); setPromoError(""); };
  // Auto-apply a code carried over from the home page banner, once, on load.
  const autoAppliedRef = useRef(false);
  useEffect(() => {
    if (autoAppliedRef.current) return;
    const promo = sp.get("promo");
    if (promo) { autoAppliedRef.current = true; applyPromo(promo); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Re-validate whenever the subtotal changes (e.g. guest count changes the
  // pax fee) so a min-booking-amount code doesn't silently overcharge — and
  // whenever the email changes, since that is who the one-use-per-guest rule
  // is checked against. A code applied before the guest typed their address
  // was only ever a preview.
  // A season that forbids promos (e.g. switched ON, or loaded after the code
  // was applied) runs through the same path and drops the code with a reason.
  useEffect(() => {
    if (appliedDiscount) applyPromo(appliedDiscount.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal, info.email, blockingSeason?.id]);

  // Automatic promotion — no code to type. Resolved from the server's active
  // list rather than a URL param, so it can't be forged by editing the link,
  // and only applied when it covers the stay type being booked.
  // Seasonal rates don't stack with promos unless the owner allowed it.
  const autoPromo = blockingSeason ? undefined : pickAutoPromo(activePromotions, stayType === "10" ? "10" : "21");
  // Never stack: a code the guest entered wins over the automatic offer, since
  // they took a deliberate action to use it. Like the voucher box, this is
  // account-bound — an unauthenticated guest sees the offer (below) but the
  // discount itself doesn't fold into the total until they sign in.
  const autoDiscount = appliedDiscount || !autoPromo || authStatus !== "authenticated"
    ? 0
    : autoDiscountAmount(autoPromo, subtotal, nights);
  // The eligible automatic promo a guest hasn't unlocked yet, for the "Log in
  // to apply" nudge near the total.
  const lockedAutoPromo = !appliedDiscount && autoPromo && authStatus !== "authenticated" ? autoPromo : null;

  const discountAmount = (appliedDiscount?.discount_amount ?? 0) + autoDiscount;
  const total = Math.max(0, subtotal - discountAmount);
  const downPayment = Math.round(total * 0.5); // 50% reservation down payment

  // Amenities pricing — NOT discounted, NOT split into the 50% down payment.
  // Amenity Total = Number of Amenity Users × ₱150 (owner rule, 2026-09-22),
  // billed in full now. Never computed at all on a weekday booking, since
  // `amenities` state can't be changed without the step being reachable.
  const selectedAmenities = AMENITIES
    .map((a) => {
      const guestKeys = amenitiesAvailable && amenities[a.key].enabled ? amenities[a.key].guestKeys : [];
      return { ...a, guestKeys, fee: a.fee * guestKeys.length };
    })
    .filter((a) => a.guestKeys.length > 0);
  const amenitiesTotal = selectedAmenities.reduce((sum, a) => sum + a.fee, 0);
  // What the guest actually sends today: the 50% down payment plus any
  // amenities fee (amenities are billed in full up front, not split 50/50).
  const amountDueNow = downPayment + amenitiesTotal;

  const stepCaptionByIndex = [
    "tell us who's staying",
    "add optional amenities",
    "send your down payment to reserve",
    "confirm the payment you sent",
    "review and submit your request",
  ];
  const stepCaption = `Step ${visiblePos + 1} of ${visibleSteps.length} — ${stepCaptionByIndex[step]}`;

  // Per-field validation for the current step. Returns the set of invalid field
  // keys so the Continue button can stay clickable while we mark exactly what's
  // still missing (instead of silently disabling the button).
  const fieldErrors = ((): Set<string> => {
    const e = new Set<string>();
    if (step === 0) {
      const age = parseInt(info.age);
      if (!info.firstName) e.add("firstName");
      if (!info.lastName) e.add("lastName");
      // Main guest is Adult 1 — must be a realistic adult age (18–120).
      if (!info.age || isNaN(age) || age < 18 || age > 120) e.add("age");
      if (!info.gender) e.add("gender");
      if (!info.email || !/@/.test(info.email)) e.add("email");
      if (!/^\d{11}$/.test(info.phone)) e.add("phone");
      if (age >= 10 && info.validIds.length === 0) e.add("validId");
      // Only required while the senior/PWD toggle is on — no age gate, since
      // PWD status has no minimum age.
      if (info.senior && !info.birthday) e.add("birthday");
      extraGuests.forEach((g, i) => {
        const a = Number(g.age);
        const t = guestType(i);
        if (!g.firstName) e.add(`x${i}-firstName`);
        if (!g.lastName) e.add(`x${i}-lastName`);
        // Age range by type: adults 18–120, young adults 7–17, children 7 & under.
        const ageBad = g.age === "" || isNaN(a) ||
          (t === "adult" ? a < 18 || a > 120 : t === "child" ? a < 7 || a > 17 : a < 0 || a > 7);
        if (ageBad) e.add(`x${i}-age`);
        if (!g.gender) e.add(`x${i}-gender`);
        // Document: required when the guest is 10 or older.
        const needDoc = a >= 10;
        if (needDoc && g.validIds.length === 0) e.add(`x${i}-validId`);
        if (g.senior && !g.birthday) e.add(`x${i}-birthday`);
      });
      // Terms must be accepted before the payment step can be reached. Added
      // LAST so the guest is walked through the guest cards first and only meets
      // the Terms once their booking is otherwise complete — and so the "jump to
      // the first missing field" hop in tryAdvance never skips past a half-filled
      // guest card to land on the checkbox.
      if (!termsOk) e.add("terms");
    }
    // Step 1 (Amenities, optional): an enabled amenity needs at least one
    // selected guest before Continue is allowed — an amenity left OFF needs
    // nothing at all.
    if (step === 1) {
      AMENITIES.forEach((a) => {
        if (amenities[a.key].enabled && amenities[a.key].guestKeys.length === 0) e.add(`amenity-${a.key}`);
      });
    }
    // Step 2 (Payment): a payment method must be selected.
    if (step === 2 && !payment.methodId) e.add("method");
    // Step 3 (Confirm payment): reference number + receipt are required, since
    // the guest pays the down payment during checkout.
    if (step === 3) {
      if (!payment.reference.trim()) e.add("reference");
      if (!payment.proofData) e.add("receipt");
    }
    return e;
  })();

  // ── Guest card completion ────────────────────────────────────────────────
  // Derived from fieldErrors, never stored, so the "N/M Added" counter and the
  // Continue button can never disagree about who is finished.
  const totalGuests = 1 + extraGuests.length;
  const openGuestIdx = openGuest == null ? null : Math.min(openGuest, totalGuests - 1);
  // Error keys belonging to guest `gi` — 0 is the main guest, 1.. are the rest.
  const guestErrorKeys = (gi: number) =>
    gi === 0
      ? ["firstName", "lastName", "age", "gender", "email", "phone", "validId"].filter((k) => fieldErrors.has(k))
      : [...fieldErrors].filter((k) => k.startsWith(`x${gi - 1}-`));
  const guestComplete = (gi: number) => guestErrorKeys(gi).length === 0;
  // Fields counted by the popup's progress meter. The main guest carries the
  // contact block the others don't, hence the different totals (8 vs 5).
  const guestTotal = (gi: number) => (gi === 0 ? 8 : 5);
  const guestFilled = (gi: number) => {
    const some = (v: unknown) => String(v ?? "").trim().length > 0;
    if (gi === 0) return [info.firstName, info.lastName, info.age, info.gender, info.email, info.phone, info.facebook].filter(some).length + (info.validIds.length ? 1 : 0);
    const g = extraGuests[gi - 1];
    return g ? [g.firstName, g.lastName, g.age, g.gender].filter(some).length + (g.validIds.length ? 1 : 0) : 0;
  };
  // Plain-language name for each error key — the popup lists these as a numbered
  // to-do and the row repeats them, so "what is wrong" is never a red outline
  // the guest has to go hunting for.
  const guestMissing = (gi: number) => {
    const words: Record<string, string> = {
      firstName: "first name", lastName: "last name", age: "age", gender: "gender",
      email: "email address", phone: "phone number",
      validId: gi === 0 ? "a photo of your ID" : "a photo of their ID",
      birthday: "the birthday on the senior citizen or PWD ID",
    };
    return guestErrorKeys(gi).map((k) => words[k.replace(/^x\d+-/, "")]).filter(Boolean);
  };
  // ["a","b","c"] → "a, b and c"
  const listPhrase = (xs: string[]) => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  // First guest still missing something — drives the "not finished yet" banner
  // and the reason printed above a disabled Continue.
  const firstIncomplete = Array.from({ length: totalGuests }, (_, gi) => gi).find((gi) => !guestComplete(gi)) ?? null;
  // Terms panel turns from ink to the error treatment only after a blocked
  // Continue, matching every other field on the step: nothing is marked red
  // before the guest has actually tried to move on.
  const termsErr = showErrors && !termsOk;
  // Field chrome for the popup — 16px text and 48px targets per the design.
  const askStyle = (invalid: boolean): React.CSSProperties => ({
    width: "100%", padding: "15px 16px", borderRadius: 14, fontSize: 16, fontFamily: "inherit",
    color: G.ink, outline: "none", boxSizing: "border-box",
    border: `${invalid ? 2 : 1.5}px solid ${invalid ? G.err : G.line2}`,
    background: invalid ? G.errField : G.white,
  });
  const askRow = (invalid: boolean): React.CSSProperties => ({
    display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderRadius: 14,
    border: `${invalid ? 2 : 1.5}px solid ${invalid ? G.err : G.line2}`,
    background: invalid ? G.errField : G.white,
  });
  const bareInput: React.CSSProperties = { flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontSize: 16, fontFamily: "inherit", color: G.ink };
  // The row lists what a guest still needs as short grouped nouns
  // ("Name, age, contact, valid ID") rather than one phrase per field, which
  // ran to two lines and buried the point.
  const guestNeeds = (gi: number) => {
    const has = (k: string) => fieldErrors.has(gi === 0 ? k : `x${gi - 1}-${k}`);
    const needs: string[] = [];
    if (has("firstName") || has("lastName")) needs.push("Name");
    if (has("age")) needs.push("Age");
    if (gi === 0 && (has("email") || has("phone"))) needs.push("Contact");
    // fieldErrors only flags a missing ID once an age of 10+ has been typed, so
    // relying on it alone hid "Valid ID" from the row until the age was in —
    // exactly when the guest most needs to know it is coming. List it whenever
    // one is certain to be required: the booker is 18+ by definition, and so is
    // anyone counted as an adult.
    const docs = gi === 0 ? info.validIds : (extraGuests[gi - 1]?.validIds ?? []);
    const age = Number(gi === 0 ? info.age : extraGuests[gi - 1]?.age);
    const certain = gi === 0 || guestType(gi - 1) === "adult" || (!isNaN(age) && age >= 10);
    if (docs.length === 0 && (certain || has("validId"))) needs.push("Valid ID");
    return needs;
  };
  // "Main guest — you", then Second/Third/Fourth guest.
  const guestLabel = (gi: number) =>
    gi === 0 ? "Main guest — you" : `${["Second", "Third", "Fourth", "Fifth"][gi - 1] ?? `Guest ${gi + 1}`} guest`;
  // What the collapsed row says under the guest's name.
  const guestRowNote = (gi: number) => {
    const needs = guestNeeds(gi);
    if (needs.length === 0) return "All done";
    // Sentence-case the first, lower-case the rest: "Name, age, valid ID".
    return needs.map((n, i) => (i === 0 ? n : n.toLowerCase())).join(", ");
  };
  const addedCount = Array.from({ length: totalGuests }, (_, gi) => gi).filter(guestComplete).length;
  // Which card owns a given error key — used to open it before scrolling there.
  const guestOfKey = (key: string) => {
    const m = /^x(\d+)-/.exec(key);
    return m ? Number(m[1]) + 1 : 0;
  };
  // Collapse the finished card and move to the next one still missing details.
  // Pressing Done on a guest that still has gaps marks those fields instead of
  // doing nothing visible — the card stays open so they can be seen and fixed.
  const goToNextIncomplete = (from: number) => {
    if (!guestComplete(from)) { setShowErrors(true); return; }
    for (let gi = from + 1; gi < totalGuests; gi++) if (!guestComplete(gi)) return setOpenGuest(gi);
    for (let gi = 0; gi < from; gi++) if (!guestComplete(gi)) return setOpenGuest(gi);
    setOpenGuest(null);
  };

  // Run `action` only when the step is valid; otherwise surface the markings.
  const tryAdvance = (action: () => void) => {
    if (fieldErrors.size > 0) {
      setShowErrors(true);
      // The Terms checkbox is not a "field", so the generic count reads oddly
      // when it is the only thing left — and it is the one blocker whose reason
      // the guest most needs stated plainly.
      const onlyTerms = fieldErrors.size === 1 && fieldErrors.has("terms");
      // An amenity switched ON with no guest selected gets its own named
      // message ("...who will use the Swimming Pool.") instead of the generic
      // field count — there is no input to highlight, just a picker to open.
      const unfinishedAmenity = step === 1
        ? AMENITIES.find((a) => fieldErrors.has(`amenity-${a.key}`))
        : undefined;
      if (unfinishedAmenity) {
        toast.error(`Please select at least one booked guest who will use the ${unfinishedAmenity.name}.`);
      } else {
        toast.error(
          onlyTerms
            ? "Please read and accept the Terms & Conditions before you pay."
            : `Please complete the ${fieldErrors.size} highlighted field${fieldErrors.size > 1 ? "s" : ""} before continuing.`,
        );
      }
      // Jump to the first missing field (Set keeps form order).
      const firstKey = fieldErrors.values().next().value;
      // A collapsed card's inputs are NOT in the DOM, so the scroll/focus below
      // would silently do nothing. Open the offending guest first — the 60ms
      // timeout is what gives React the tick it needs to mount the fields.
      // `terms` belongs to no guest and lives outside the cards, so it must not
      // be routed through guestOfKey (which would fall through to guest 1 and
      // pop open a card the guest already finished).
      if (step === 0 && firstKey && firstKey !== "terms") setOpenGuest(guestOfKey(firstKey));
      setTimeout(() => {
        const el = document.getElementById(`f-${firstKey}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        if (el && "focus" in el) (el as HTMLElement).focus({ preventScroll: true });
      }, 60);
      return;
    }
    setShowErrors(false);
    action();
  };

  // Step 1 ("Choose your amenities") only exists on Fri/Sat/Sun bookings
  // (owner rule, 2026-09-22). On a weekday booking it's skipped entirely in
  // both directions so a guest never lands on it, sees it in the indicator,
  // or has to click past it — `step` itself stays a plain 0-4 index, these
  // just route around 1 when it isn't showable.
  const nextStepFrom = (s: number) => (s === 0 && !amenitiesAvailable ? 2 : s + 1);
  const prevStepFrom = (s: number) => (s === 2 && !amenitiesAvailable ? 0 : s - 1);
  const goNext = () => tryAdvance(() => setStep(nextStepFrom(step)));
  // Only ever called when step > 0 — callers still send step 0's Back to
  // router.back() themselves, same as before.
  const goBack = () => setStep(prevStepFrom(step));

  // Style/marking helpers driven by a failed Continue attempt.
  const fieldStyle = (key: string): React.CSSProperties =>
    showErrors && fieldErrors.has(key) ? { ...inputStyle, borderColor: "#ef4444" } : inputStyle;
  // The old Req / AgeNote / ageStyle helpers lived here. They are gone: the age
  // stepper cannot produce an out-of-range value, and per-field messages now
  // come from the popup's numbered to-do plus the label under each input.

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);

    const bookingId = generateBookingId();
    const ci = to24h(checkInTime);
    const co = to24h(checkOutTime);
    const now = new Date();
    const checkInDate = date || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    // Multi-night overnight stays check out `nights` days later. For a same-day
    // 10h session that ends earlier than it starts, roll to the next day.
    const checkOutDate = stayType === "10"
      ? (co <= ci ? addDays(checkInDate, 1) : checkInDate)
      : addDaysISO(checkInDate, nights);

    const payload = {
      booking_id: bookingId,
      user_id: session?.user?.id ?? null, // tie the booking to the signed-in account
      haven_id: isUuid ? roomId : null, // enables the blocked-dates check on the server; a non-UUID (mock/demo room) would 500 on the uuid columns below
      room_name: room.name,
      check_in_date: checkInDate,
      check_out_date: checkOutDate,
      check_in_time: ci,
      check_out_time: co,
      adults,
      children,
      infants,
      guest_first_name: info.firstName,
      guest_last_name: info.lastName,
      guest_email: info.email,
      guest_phone: info.phone,
      guest_age: parseInt(info.age, 10) || null,
      guest_gender: info.gender,
      guest_senior_pwd: info.senior,
      guest_birthdate: info.birthday || null,
      facebook_link: info.facebook || null,
      valid_ids: info.validIds.map((d) => d.data),       // base64[]; each uploaded to Cloudinary when configured
      additional_guests: extraGuests.map((g) => ({       // non-main guests: name, age, gender, ID(s)
        firstName: g.firstName,
        lastName: g.lastName,
        age: g.age,
        gender: g.gender,
        seniorPwd: g.senior,
        birthdate: g.birthday || null,
        validIds: g.validIds.map((d) => d.data),
      })),
      payment_proof: payment.proofData || undefined,     // base64; uploaded to Cloudinary when configured
      payment_method: payment.method,
      payment_reference: payment.reference || undefined, // guest-entered reference number
      room_rate: basePrice,
      add_ons_total: amenitiesTotal,
      total_amount: total + amenitiesTotal,
      down_payment: amountDueNow,
      // A normal add-on record makes selected amenities visible everywhere a
      // booking is read; the explicit selections let the server validate and
      // preserve the eligible guest list as well.
      add_ons: selectedAmenities.map((a) => ({ name: a.name, price: a.fee, quantity: 1 })),
      amenities: selectedAmenities.map((a) => ({ key: a.key, guestKeys: a.guestKeys })),
      discount_id: appliedDiscount?.id || undefined,
      discount_code: appliedDiscount?.code || undefined,
      discount_amount: discountAmount || undefined,
      // Statutory 20% (RA 9994 / RA 10754). Recorded separately from promo codes
      // so it can be audited and reconciled at check-in.
      senior_discount: seniorDiscount || undefined,
      // Only when an automatic promotion actually reduced this booking — the
      // server records it against the account so it can't be used a second time.
      promotion_id: autoDiscount > 0 ? autoPromo?.id : undefined,
      // Which Terms the guest accepted, and when. Captured on step 0 -> 1,
      // before the payment details were shown. §22 of the Terms binds a booking
      // to the version in force when it was submitted, so this is what makes
      // that promise checkable later.
      terms_version: TERMS_VERSION,
      terms_accepted_at: termsAt,
    };

    const body = JSON.stringify(payload);

    // Vercel rejects serverless request bodies over 4.5 MB before our code ever
    // runs, and its 413 is not JSON. Catch it here so the guest gets an
    // actionable message instead of a failure they can't diagnose. Photos are
    // already downscaled on upload, so this should be unreachable in practice.
    if (body.length > 4_000_000) {
      const photos = payload.valid_ids.length + payload.additional_guests.reduce((n, g) => n + g.validIds.length, 0) + (payload.payment_proof ? 1 : 0);
      toast.error(`Your ${photos} uploaded photos are too large to send together. Please remove a few, or re-upload smaller/clearer shots.`);
      setSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });

      // Error responses from the platform (413 too large, 502/504 timeout) are
      // HTML or plain text — parsing them as JSON used to throw and land in the
      // catch below, which wrongly blamed the guest's internet connection.
      const raw = await res.text();
      let json: { success?: boolean; error?: string; data?: { booking_id?: string } } = {};
      try { json = raw ? JSON.parse(raw) : {}; } catch { /* non-JSON error page */ }

      if (!res.ok || json.success === false) {
        const message =
          json.error ||
          (res.status === 413
            ? "Your uploaded photos are too large. Please remove a few or upload smaller ones."
            : res.status === 504 || res.status === 502
            ? "The booking took too long to process. Please check My Bookings before trying again — it may have gone through."
            : res.status === 401 || res.status === 403
            ? "Your session expired. Please sign in again and resubmit."
            : `Could not complete your booking (error ${res.status}). Please try again.`);
        toast.error(message);
        setSubmitting(false);
        return;
      }

      const confirmedId = json.data?.booking_id || bookingId;
      addMyBookingId(confirmedId);
      toast.success("Booking request submitted! The host will review your documents.");
      router.push(`/my-bookings/confirmed?id=${confirmedId}`);
    } catch {
      // Only a genuinely failed request (dropped connection, DNS, offline)
      // reaches here now.
      toast.error(
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "You appear to be offline. Reconnect and try again — your details are still filled in."
          : "Couldn't reach the server. Please try again in a moment — your details are still filled in.",
      );
      setSubmitting(false);
    }
  };

  const PriceRow = ({ label, value }: { label: string; value: string }) => (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", color: "var(--ink-2)", fontSize: 13 }}>
      <span>{label}</span><span>{value}</span>
    </div>
  );

  // The sidebar (summary + pay-now) is pinned while the form scrolls. It runs
  // ~660px+, so on most laptops a plain `top: 92` pin would hold the pay-now
  // amount below the window's bottom edge. Pin it by whichever edge fits: at
  // the top when the window is tall enough, otherwise with its bottom 16px off
  // the window's bottom — it scrolls with the page until pay-now is fully in
  // view, then holds. Re-measured when its contents or the window change.
  const [asideTop, setAsideTop] = useState(92);
  const asideInnerRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const fit = () => setAsideTop(Math.min(92, window.innerHeight - el.offsetHeight - 16));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); };
  }, []);

  // Gate: while the session is still resolving, don't render the form yet.
  if (authStatus === "loading") {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "var(--bg)", color: "var(--muted)", fontSize: 14 }}>
        Checking your session…
      </div>
    );
  }

  return (
    <div className="page-enter" style={{ backgroundColor: "#F6EFE2", color: "#1F160E", minHeight: "100vh", fontFamily: "'Geist', system-ui, -apple-system, sans-serif" }}>
      {/* Blocks the page while the request is in flight. The submit uploads
          every ID photo, so it can run for many seconds — a dimmed button
          alone let the guest scroll away or close the tab mid-upload. Stays up
          through the redirect on success: `submitting` is deliberately never
          reset there, so the overlay hands off to the confirmation page rather
          than flashing the form back for a frame. */}
      {submitting && (
        <DluxLoaderOverlay
          label={"Sending\nyour request"}
          note="Uploading your documents. This can take a moment on a slow connection — please keep this page open."
        />
      )}

      {/* HEADER — checkout step bar */}
      <header className="co-deskhdr" style={{ position: "sticky", top: 0, zIndex: 50, background: "#FAF7F1", borderBottom: "1px solid #ECE5D4", fontFamily: "'Geist', system-ui, -apple-system, sans-serif", color: "#1F160E" }}>
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400&family=Instrument+Serif:ital@0;1&family=Geist:wght@300;400;500;600;700&family=Geist+Mono:wght@400;500;600&display=swap');
          .co-exit { color: #1F160E; text-decoration: none; border-bottom: 1px solid #1F160E; padding-bottom: 1px; }
          @media (max-width: 860px) { .co-steps { display: none !important; } }
          @keyframes co-fade { from { transform: translateY(6px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
          @keyframes co-pulse { 0%,100% { box-shadow: 0 0 0 0 rgba(212,169,106,.45); } 50% { box-shadow: 0 0 0 6px rgba(212,169,106,0); } }
          .co-fade { animation: co-fade .28s cubic-bezier(.2,.7,.2,1); }
          .co-pay-now { animation: co-pulse 2.6s ease-in-out infinite; }
          .co-mobile-steps, .co-mobhdr { display: none; }
          /* Guest popup: centered dialog on desktop, bottom sheet on phones. */
          .gc-overlay { align-items: center; padding: 20px; animation: gc-fade .18s ease; }
          .gc-panel { max-width: 560px; max-height: 90vh; border-radius: 20px; animation: gc-pop .22s cubic-bezier(.2,.7,.2,1); }
          .gc-grab { display: none; }
          @media (max-width: 860px) { .gc-grab { display: block !important; } }
          @keyframes gc-fade { from { opacity: 0; } to { opacity: 1; } }
          @keyframes gc-pop { from { opacity: 0; transform: translateY(10px) scale(.985); } to { opacity: 1; transform: none; } }
          @keyframes gc-slide { from { transform: translateY(100%); } to { transform: none; } }
          @media (max-width: 860px) {
            .gc-overlay { align-items: flex-end; padding: 0; }
            .gc-panel { max-width: 100%; max-height: 92vh; border-radius: 20px 20px 0 0; animation: gc-slide .26s cubic-bezier(.2,.7,.2,1); }
          }
          @media (prefers-reduced-motion: reduce) {
            .gc-overlay, .gc-panel { animation: none !important; }
          }
          @media (max-width: 860px) {
            .co-wrap { padding: 14px 16px 48px !important; }
            .co-grid { grid-template-columns: 1fr !important; gap: 22px !important; }
            .co-form-grid { grid-template-columns: 1fr !important; }
            .co-aside-inner { position: static !important; top: auto !important; }
            .co-mobhdr { display: flex !important; }
            /* Below 860px the sidebar's two cards separate: display:contents
               drops the aside wrappers so both become grid items in their own
               right. The summary card (thumbnail, dates, price, promo) leads in
               place of the old cut-down strip, while the pay-now hero keeps its
               original spot at the very bottom, next to the action it prompts. */
            /* display:contents drops the aside wrappers so the summary card is a
               grid item in its own right. It keeps DOM order, so it sits below
               the form — the sticky bar carries the amount up top instead. */
            .co-aside, .co-aside-inner { display: contents !important; }
            /* The sticky bar takes over from the pay-now hero and the inline
               Back/Continue row; the settle-up figures move into the summary. */
            .co-pay-now, .co-nav { display: none !important; }
            .co-sum-settle { display: flex !important; }
            .co-stickybar { display: flex !important; }
            /* Clear the fixed bar so it never covers the last of the content. */
            .co-wrap { padding-bottom: 128px !important; }
            /* Same for the floating Messenger button, which sits above the bar
               at z-index 1000 and would otherwise cover the Submit action. */
            :root { --dlux-bottom-inset: calc(92px + env(safe-area-inset-bottom)); }
            .co-deskhdr { display: none !important; }
            .co-back-chip { display: none !important; }
            .co-h1 { font-size: 30px !important; }
            .co-qr { width: min(260px, 74vw) !important; }
          }
          @media (max-width: 420px) {
            .co-pay-amt { font-size: 42px !important; }
          }
          /* Before-you-pay gate ---------------------------------------
             The gate is the one block on step 0 whose padding rhythm is its
             own: it has to read as a document the guest is signing, not as
             another form card. Desktop figures first, phone overrides at
             620px (the width where the card stops having room for margins). */
          .tg-card { border-radius: 18px; }
          .tg-head { padding: 17px 22px 14px; }
          .tg-title { font-size: 23px; }
          .tg-critical { margin: 0 22px; padding: 14px 17px; }
          .tg-crit-text { font-size: 13.5px; line-height: 1.45; }
          .tg-disclose { display: none; }
          .tg-neutral { padding: 4px 22px 0; }
          .tg-row { padding: 12px 0; }
          .tg-row-last { padding: 12px 0 4px; }
          .tg-accept { margin-top: 6px; padding: 14px 22px 16px; }
          .tg-check { padding: 14px 16px; }
          .tg-check-text { font-size: 14px; }
          .tg-fine { font-size: 11.5px; line-height: 1.35; }
          @media (max-width: 620px) {
            .tg-card { border-radius: 16px; }
            .tg-head { padding: 14px 16px 12px; }
            .tg-title { font-size: 20px; }
            .tg-critical { margin: 0 16px; padding: 13px 15px; }
            .tg-crit-text { font-size: 13px; }
            /* On a phone the two logistics facts fold away so the panel that
               costs money is what fits on screen. Desktop never collapses:
               .tg-disclose and .tg-collapsed only do anything inside this
               query, so the button is unreachable and both rows stay open. */
            .tg-disclose { display: flex; }
            .tg-neutral { padding: 2px 16px 0; }
            .tg-neutral.tg-collapsed { display: none; }
            .tg-row { padding: 11px 0; }
            .tg-row-last { padding: 11px 0 2px; }
            .tg-accept { margin-top: 10px; padding: 12px 16px 13px; }
            .tg-check { padding: 13px 14px; }
            .tg-check-text { font-size: 13.5px; }
            .tg-fine { font-size: 11px; }
          }
        `}</style>
        <div style={{ maxWidth: 1320, margin: "0 auto", height: 72, padding: "0 32px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 24 }}>

          {/* wordmark */}
          <Link href="/rooms" style={{ display: "flex", alignItems: "center", minWidth: 0, textDecoration: "none", color: "inherit" }}>
            <DluxMark layout="compact" accent="clay" width={200} ambient={false} />
          </Link>

          {/* step indicator */}
          <div className="co-steps" style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 14 }}>
            {visibleSteps.map(({ label: s, index: i }, pos) => {
              const done = pos < visiblePos, current = i === step;
              const circle = done
                ? { background: "#1F160E", color: "#faf7f1", border: "none" as const }
                : current
                ? { background: "#B07848", color: "#FAF7F1", border: "none" as const }
                : { background: "transparent", color: "#A89B86", border: "1.5px solid #DDD2BF" };
              const labelColor = done ? "#1F160E" : current ? "#1F160E" : "#A89B86";
              return (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  {/* connector fills in once the previous step is done */}
                  {pos > 0 && <div style={{ width: 30, height: 2, borderRadius: 2, background: pos <= visiblePos ? "#C9B79A" : "#E6DCCB" }} />}
                  <button onClick={() => done && setStep(i)} style={{ display: "flex", alignItems: "center", gap: 9, background: "transparent", border: 0, padding: 0, font: "inherit", color: labelColor, fontWeight: current ? 700 : done ? 500 : 400, cursor: done ? "pointer" : "default" }}>
                    <span style={{ width: 26, height: 26, flex: "none", borderRadius: "50%", display: "grid", placeItems: "center", fontSize: 12.5, fontWeight: 600, fontFamily: "'Geist Mono', ui-monospace, monospace", ...circle }}>
                      {done ? <IcoCheckLg /> : pos + 1}
                    </span>
                    <span>{s}</span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* secure + exit */}
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 13, color: "var(--muted)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
              <span>Secure checkout</span>
            </div>
            <Link href={`/rooms/${room.id}`} className="co-exit">Exit</Link>
          </div>
        </div>
      </header>

      {/* MOBILE header — Guest Header 3b: centered step + progress bars */}
      <div className="co-mobhdr" style={{ position: "sticky", top: 0, zIndex: 50, background: "#FAF7F1", borderBottom: "1px solid #ECE5D4", padding: "14px 20px 16px", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
        <button onClick={() => (step === 0 ? router.back() : goBack())} aria-label="Back" style={{ position: "absolute", left: 14, top: 12, width: 40, height: 40, borderRadius: "50%", border: "1px solid #E1D8C6", background: "transparent", display: "grid", placeItems: "center", cursor: "pointer", color: "#1F160E" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>
        </button>
        <div style={{ fontFamily: "'Geist Mono', monospace", fontSize: 10.5, letterSpacing: 2, color: "#B07848", marginBottom: 2 }}>STEP {visiblePos + 1} OF {visibleSteps.length}</div>
        <div style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 22, color: "#1F160E" }}>{STEPS[step]}</div>
        <div style={{ display: "flex", gap: 6, marginTop: 14, justifyContent: "center" }}>
          {visibleSteps.map(({ index: i }, pos) => (
            <span key={i} style={{ width: 34, height: 5, borderRadius: 3, background: pos < visiblePos ? "#1F160E" : i === step ? "#B07848" : "#E6DCCB" }} />
          ))}
        </div>
      </div>

      <div className="co-wrap" style={{ maxWidth: 1180, margin: "0 auto", padding: "20px 28px 60px" }}>
        {/* Back */}
        <style>{`
          .back-btn {
            display: inline-flex;
            gap: 8px;
            align-items: center;
            font-size: 13px;
            font-weight: 600;
            color: #1F160E;
            text-decoration: none;
            margin-bottom: 18px;
            padding: 9px 16px;
            border-radius: 999px;
            background: #FFFCF4;
            border: 1.5px solid #D4BE9A;
            box-shadow: 0 1px 3px rgba(31,22,14,0.05);
            transition: background 0.22s ease, border-color 0.22s ease,
              color 0.22s ease, box-shadow 0.22s ease, transform 0.22s ease;
          }
          .back-btn:hover {
            background: #F6EFE2;
            border-color: #8C5A2E;
            color: #8C5A2E;
            box-shadow: 0 3px 10px rgba(31,22,14,0.08);
            transform: translateX(-3px);
          }
          .back-btn .back-btn__chev {
            display: inline-flex;
            transition: transform 0.22s ease;
          }
          .back-btn:hover .back-btn__chev {
            transform: translateX(-3px);
          }
          @media (prefers-reduced-motion: reduce) {
            .back-btn, .back-btn .back-btn__chev { transition: none; }
            .back-btn:hover { transform: none; }
            .back-btn:hover .back-btn__chev { transform: none; }
          }
        `}</style>
        <Link href={`/rooms/${room.id}`} className="back-btn co-back-chip">
          <span className="back-btn__chev"><IcoChevLeft /></span> Back to {room.name.split(/\s*[—–-]\s*/)[0]}
        </Link>

        <h1 className="co-h1" style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 46, fontWeight: 400, letterSpacing: "-.025em", margin: "0 0 4px" }}>Confirm and pay</h1>
        <p style={{ margin: "0 0 26px", fontSize: 14, color: "#8B7458" }}>{stepCaption}</p>

        {/* minWidth:0 on BOTH grid items is load-bearing, not tidying. Grid items
            default to min-width:auto, so a track can never be narrower than its
            content's min-content width — `1fr` becomes a maximum, not a floor.
            Long unbreakable content (an uploaded ID's filename, a payment
            account number) then widens the column past the viewport and scrolls
            the whole page sideways on mobile. Zeroing the minimum makes the
            track authoritative so the ellipsis/wrapping inside can do its job. */}
        <div className="co-grid" style={{ display: "grid", gridTemplateColumns: "1.45fr 1fr", gap: 44, alignItems: "start" }}>
          {/* STEP CONTENT */}
          <div style={{ minWidth: 0 }}>
            {/* Mobile-only step dots (the header step bar hides below 860px) */}
            <div className="co-mobile-steps" style={{ alignItems: "center", gap: 5, marginBottom: 22 }}>
              {visibleSteps.map(({ index: i }, pos) => {
                const done = pos < visiblePos, current = i === step;
                const shortLabel = ["Details", "Amenities", "Payment", "Confirm", "Review"][i];
                return (
                  <div key={i} style={{ display: "contents" }}>
                    {pos > 0 && <div style={{ height: 1.5, flex: "0 0 12px", background: "#D4BE9A", marginBottom: 18 }} />}
                    <div style={{ flex: 1, textAlign: "center" }}>
                      <div style={{ width: 28, height: 28, borderRadius: "50%", background: done ? "#1F160E" : current ? "#B07848" : "#EFE4CE", color: done || current ? "#fff" : "#8B7458", display: "grid", placeItems: "center", margin: "0 auto 6px", fontSize: 12, fontWeight: current ? 700 : 600 }}>
                        {done ? <IcoCheck /> : pos + 1}
                      </div>
                      <div style={{ fontSize: 10, color: current ? "#1F160E" : "#8B7458", fontWeight: current ? 600 : 400 }}>{shortLabel}</div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* MOBILE compact stay card */}
            {/* The cut-down mobile stay strip used to sit here. It duplicated the
                summary card's header while hiding the price, so below 860px the
                real summary card is ordered above this column instead. */}

            {/* reserve-now reminder banner — sets the pay-to-reserve expectation early */}
            <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", borderRadius: 16, background: "#2C2218", color: "#F6EFE2", marginBottom: 26 }}>
              <div style={{ width: 38, height: 38, flex: "none", borderRadius: 10, background: "#3a2e20", display: "grid", placeItems: "center", color: "#D4A96A" }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 12V8H6a2 2 0 0 1-2-2c0-1.1.9-2 2-2h12v4" /><path d="M4 6v12c0 1.1.9 2 2 2h14v-4" /><path d="M18 12a2 2 0 0 0 0 4h4v-4Z" /></svg>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Reserve today for just <span style={{ color: "#FBE9C8" }}>{peso(downPayment)}</span> — 50% down payment.</div>
                <div style={{ fontSize: 12.5, color: "#B8A68E", marginTop: 2 }}>The {peso(total - downPayment)} balance &amp; {peso(SECURITY_DEPOSIT)} refundable deposit are settled at check-in.</div>
              </div>
            </div>
            {/* Step 0: Guest info */}
            {step === 0 && (
              <div className="fade-in">
                <h2 style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 27, fontWeight: 500, margin: "0 0 4px", letterSpacing: "-.02em" }}>Who is staying?</h2>
                <p style={{ color: G.muted, fontSize: 15, margin: "0 0 14px" }}>
                  Details for each guest, exactly as printed on the ID they will show at check-in.
                </p>
                {/* Progress in guests, not a cryptic "1/2" tag */}
                <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "0 0 14px" }}>
                  <div style={{ flex: 1, height: 5, borderRadius: 4, background: "#EFE4CE", overflow: "hidden" }}>
                    <div style={{ width: `${totalGuests ? Math.round((addedCount / totalGuests) * 100) : 0}%`, height: "100%", background: addedCount === totalGuests ? G.green : G.accent, borderRadius: 4, transition: "width .25s ease" }} />
                  </div>
                  <span style={{ flex: "none", fontSize: 12.5, fontWeight: 600, color: addedCount === totalGuests ? G.green : G.muted }}>{addedCount} of {totalGuests} done</span>
                </div>

                {/* Name what is wrong and where, rather than leaving the guest to
                    hunt for a red outline somewhere below. */}
                {showErrors && firstIncomplete != null && (
                  <div style={{ display: "flex", gap: 12, padding: "16px 18px", borderRadius: 16, background: G.errBg, border: `1px solid ${G.errLine}`, marginBottom: 18 }}>
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={G.err} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", marginTop: 1 }}><circle cx="12" cy="12" r="10" /><path d="M12 8v5M12 16h.01" /></svg>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 600, color: "#7E3320", marginBottom: 4 }}>Guest {firstIncomplete + 1} is not finished yet</div>
                      <div style={{ fontSize: 13.5, color: "#7E3320", lineHeight: 1.6 }}>
                        {sentence(listPhrase(guestMissing(firstIncomplete)))} {guestMissing(firstIncomplete).length > 1 ? "are" : "is"} still missing. Tap <strong>Fill in</strong> to add {guestMissing(firstIncomplete).length > 1 ? "them" : "it"}.
                      </div>
                    </div>
                  </div>
                )}

                <GuestCard
                  index={1}
                  title={`Guest 1 of ${totalGuests}`}
                  subtitle="This is you, the person booking"
                  rowTitle={guestComplete(0) ? (`${info.firstName} ${info.lastName}`.trim() || guestLabel(0)) : guestLabel(0)}
                  rowNote={guestRowNote(0)}
                  badge={info.senior ? "Senior/PWD" : undefined}
                  complete={guestComplete(0)}
                  hasErrors={showErrors && guestErrorKeys(0).length > 0}
                  open={openGuestIdx === 0}
                  onToggle={() => setOpenGuest(openGuestIdx === 0 ? null : 0)}
                  onDone={() => goToNextIncomplete(0)}
                  filled={guestFilled(0)}
                  total={guestTotal(0)}
                  missing={guestMissing(0)}
                >
                  {showErrors && <MissingList items={guestMissing(0)} />}

                  <div>
                      <AskLabel label="Full name" required hint="Copy it letter for letter from the ID you will show at check-in." />
                      <div style={{ display: "flex", gap: 12 }}>
                        <input id="f-firstName" style={{ ...askStyle(showErrors && fieldErrors.has("firstName")), flex: 1, minWidth: 0 }} value={info.firstName} onChange={(e) => setInfo((prev) => ({ ...prev, firstName: e.target.value }))} placeholder="First name" />
                        <input id="f-lastName" style={{ ...askStyle(showErrors && fieldErrors.has("lastName")), flex: 1, minWidth: 0 }} value={info.lastName} onChange={(e) => setInfo((prev) => ({ ...prev, lastName: e.target.value }))} placeholder="Last name" />
                      </div>
                      <div style={{ display: "flex", gap: 12, marginTop: 7, fontSize: 12.5 }}>
                        <span style={{ flex: 1, color: showErrors && fieldErrors.has("firstName") ? G.err : G.muted, fontWeight: showErrors && fieldErrors.has("firstName") ? 600 : 400 }}>{showErrors && fieldErrors.has("firstName") ? "Please add your first name" : "First name"}</span>
                        <span style={{ flex: 1, color: showErrors && fieldErrors.has("lastName") ? G.err : G.muted, fontWeight: showErrors && fieldErrors.has("lastName") ? 600 : 400 }}>{showErrors && fieldErrors.has("lastName") ? "Please add your last name" : "Last name"}</span>
                      </div>
                    </div>

                    <div>
                      <AskLabel label="Age" required />
                      <AgeStepper id="f-age" value={info.age} min={18} max={120} invalid={showErrors && fieldErrors.has("age")}
                        note="You must be 18 or older to book."
                        onChange={(v) => setInfo((prev) => ({ ...prev, age: v }))} />
                    </div>

                    <div>
                      <AskLabel label="Gender" />
                      <GenderChips name="Your gender" value={info.gender} onChange={(v) => setInfo((prev) => ({ ...prev, gender: v }))} />
                    </div>

                    <SeniorPwdField
                      on={info.senior}
                      birthday={info.birthday}
                      main
                      idPrefix=""
                      invalid={showErrors && fieldErrors.has("birthday")}
                      onToggle={(v) => setInfo((prev) => ({ ...prev, senior: v }))}
                      onBirthday={(v) => setInfo((prev) => ({ ...prev, birthday: v }))}
                    />

                    <div>
                      <AskLabel label="How can we reach you?" required hint="Your booking confirmation and check-in code are sent here." />
                      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <div style={askRow(showErrors && fieldErrors.has("email"))}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={G.muted} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></svg>
                          <input id="f-email" type="email" placeholder="Email address" style={bareInput} value={info.email} onChange={(e) => setInfo((prev) => ({ ...prev, email: e.target.value }))} />
                        </div>
                        <div style={askRow(showErrors && fieldErrors.has("phone"))}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={G.muted} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.37 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.33 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" /></svg>
                          <input id="f-phone" type="tel" inputMode="numeric" maxLength={11} placeholder="Phone number (11 digits)" style={bareInput} value={info.phone} onChange={(e) => setInfo((prev) => ({ ...prev, phone: e.target.value.replace(/\D/g, "").slice(0, 11) }))} />
                        </div>
                        <div style={{ ...askRow(false), border: `1.5px dashed ${G.line2}`, background: G.soft }}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={G.muted} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" /></svg>
                          <input placeholder="Facebook name or link — optional" style={bareInput} value={info.facebook} onChange={(e) => setInfo((prev) => ({ ...prev, facebook: e.target.value }))} />
                        </div>
                      </div>
                      {showErrors && (fieldErrors.has("email") || fieldErrors.has("phone")) && (
                        <div style={{ fontSize: 12.5, color: G.err, fontWeight: 600, marginTop: 7 }}>
                          {fieldErrors.has("email") ? "Please add a valid email address. " : ""}{fieldErrors.has("phone") ? "Please add an 11-digit phone number." : ""}
                        </div>
                      )}
                    </div>

                  <GuestIdUpload
                    id="f-validId"
                    values={info.validIds}
                    invalid={showErrors && fieldErrors.has("validId")}
                    title="Photo of your valid ID"
                    requiredMsg="Please add a photo of your ID."
                    onAdd={(name, data) => setInfo((prev) => ({ ...prev, validIds: [...prev.validIds, { name, data }] }))}
                    onRemove={(idx) => setInfo((prev) => ({ ...prev, validIds: prev.validIds.filter((_, j) => j !== idx) }))}
                  />
                </GuestCard>

                {/* Additional guests — name, age, gender + valid ID only */}
                {extraGuests.map((g, i) => {
                  const t = guestType(i);
                  const typeLabel = t === "adult" ? "Adult (18+)" : t === "child" ? "Young Adult (7–17)" : "Child (7 & under)";
                  const ageMin = t === "adult" ? 18 : t === "child" ? 7 : 0;
                  const ageMax = t === "adult" ? 120 : t === "child" ? 17 : 7;
                  const ageNote = t === "adult" ? "Adults are 18 or older." : t === "child" ? "Young adults are 7 to 17." : "Children are 7 or under.";
                  const gi = i + 1; // card index — 0 is the main guest
                  const filledName = `${g.firstName} ${g.lastName}`.trim();
                  const bad = (k: string) => showErrors && fieldErrors.has(`x${i}-${k}`);
                  return (
                  <GuestCard
                    key={i}
                    index={i + 2}
                    title={`Guest ${i + 2} of ${totalGuests}`}
                    subtitle={typeLabel}
                    rowTitle={guestComplete(gi) && filledName ? filledName : guestLabel(gi)}
                    rowNote={guestRowNote(gi)}
                    badge={g.senior ? "Senior/PWD" : undefined}
                    complete={guestComplete(gi)}
                    hasErrors={showErrors && guestErrorKeys(gi).length > 0}
                    open={openGuestIdx === gi}
                    onToggle={() => setOpenGuest(openGuestIdx === gi ? null : gi)}
                    onDone={() => goToNextIncomplete(gi)}
                    filled={guestFilled(gi)}
                    total={guestTotal(gi)}
                    missing={guestMissing(gi)}
                  >
                    {showErrors && <MissingList items={guestMissing(gi)} />}

                    <div>
                        <AskLabel label="Full name" required hint="Copy it letter for letter from the ID they will show at check-in." />
                        <div style={{ display: "flex", gap: 12 }}>
                          <input id={`f-x${i}-firstName`} style={{ ...askStyle(bad("firstName")), flex: 1, minWidth: 0 }} value={g.firstName} onChange={(e) => updateGuest(i, { firstName: e.target.value })} placeholder="First name" />
                          <input id={`f-x${i}-lastName`} style={{ ...askStyle(bad("lastName")), flex: 1, minWidth: 0 }} value={g.lastName} onChange={(e) => updateGuest(i, { lastName: e.target.value })} placeholder="Last name" />
                        </div>
                        <div style={{ display: "flex", gap: 12, marginTop: 7, fontSize: 12.5 }}>
                          <span style={{ flex: 1, color: bad("firstName") ? G.err : G.muted, fontWeight: bad("firstName") ? 600 : 400 }}>{bad("firstName") ? "Please add their first name" : "First name"}</span>
                          <span style={{ flex: 1, color: bad("lastName") ? G.err : G.muted, fontWeight: bad("lastName") ? 600 : 400 }}>{bad("lastName") ? "Please add their last name" : "Last name"}</span>
                        </div>
                      </div>

                      <div>
                        <AskLabel label="Age" required />
                        <AgeStepper id={`f-x${i}-age`} value={g.age} min={ageMin} max={ageMax} invalid={bad("age")}
                          note={ageNote} onChange={(v) => updateGuest(i, { age: v })} />
                      </div>

                      <div>
                        <AskLabel label="Gender" />
                        <GenderChips name={`Guest ${i + 2} gender`} value={g.gender} onChange={(v) => updateGuest(i, { gender: v })} />
                      </div>

                        <SeniorPwdField
                          on={g.senior}
                          birthday={g.birthday}
                          main={false}
                          idPrefix={`x${i}-`}
                          invalid={bad("birthday")}
                          onToggle={(v) => updateGuest(i, { senior: v })}
                          onBirthday={(v) => updateGuest(i, { birthday: v })}
                        />

                    <GuestIdUpload
                      id={`f-x${i}-validId`}
                      values={g.validIds}
                      invalid={bad("validId")}
                      title="Photo of their valid ID"
                      requiredMsg="Please add a photo of this guest's ID."
                      onAdd={(name, data) => updateGuest(i, { validIds: [...g.validIds, { name, data }] })}
                      onRemove={(index) => updateGuest(i, { validIds: g.validIds.filter((_, j) => j !== index) })}
                    />
                  </GuestCard>
                  );
                })}

                {/* Says why the IDs are being asked for, right where they're asked. */}
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, fontSize: 12.5, color: G.muted }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
                  IDs are used only for check-in verification
                </div>

                {/* ── Terms gate ────────────────────────────────────────────────
                    LAST thing on step 0, so the next tap reveals the GCash/BPI
                    details and the guest transfers real money. The down payment
                    leaves their account outside this app and cannot be reversed,
                    so the no-cancellation terms have to be put in front of them
                    HERE — showing them on the Review step would disclose the rule
                    after the decision it governs. Do not move this later in the
                    flow.

                    The four facts are split by consequence, not by list order:
                    the two that cannot be undone sit in the dark panel, the two
                    that are only logistics sit as plain rows below it. A guest
                    who reads nothing but the dark panel has still read the part
                    that costs them money. */}
                <div
                  id="f-terms"
                  className="tg-card"
                  style={{
                    marginTop: 26, overflow: "hidden", background: "#FFFDF8",
                    border: `1px solid ${termsErr ? "#D2856D" : TG_HAIR}`,
                    boxShadow: "0 24px 60px -40px rgba(31,22,14,.45)",
                  }}
                >
                  {/* Header — title, the "required" flag, and the way out to the full document */}
                  <div className="tg-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
                      <h2 className="tg-title" style={{ margin: 0, fontFamily: "'Fraunces', Georgia, serif", fontWeight: 500, letterSpacing: "-.015em", color: G.ink, lineHeight: 1.15 }}>
                        Before you pay
                      </h2>
                      <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 9.5, letterSpacing: ".15em", textTransform: "uppercase", color: G.err }}>Required</span>
                    </div>
                    <Link href="/terms" target="_blank" rel="noopener" style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 7, padding: "8px 13px", border: `1px solid ${TG_HAIR}`, background: G.soft, color: "#9A6840", fontSize: 12.5, fontWeight: 600, textDecoration: "none", borderRadius: 99, whiteSpace: "nowrap" }}>
                      <span>Read the Terms</span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
                    </Link>
                  </div>

                  {/* The two irreversible facts. Dark panel = the money you cannot get back. */}
                  <div className="tg-critical" style={{ background: "#2C2218", borderRadius: 13, display: "flex", flexDirection: "column", gap: 9 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#E5B877" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12" y2="17" /></svg>
                      <span style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 9.5, letterSpacing: ".15em", textTransform: "uppercase", color: "#E5B877" }}>Cannot be undone</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                      <div className="tg-crit-text" style={TG_CRIT_TEXT}>Once your booking is confirmed it <strong style={{ color: "#FBE9C8", fontWeight: 700 }}>cannot be cancelled</strong> and your payment is <strong style={{ color: "#FBE9C8", fontWeight: 700 }}>not refundable</strong>.</div>
                      <div className="tg-crit-text" style={TG_CRIT_TEXT}>If you do not arrive, what you have paid is forfeited.</div>
                    </div>
                  </div>

                  {/* The two neutral facts — what still can change, and what is
                      still owed. Worth reading, but not worth pushing the accept
                      row off a small screen, so on a phone they fold behind this
                      button and the dark panel keeps the fold to itself. */}
                  <button
                    type="button"
                    className="tg-disclose"
                    aria-expanded={termsOpen}
                    aria-controls="tg-neutral-facts"
                    onClick={() => setTermsOpen((o) => !o)}
                    style={{ margin: "8px 16px 0", padding: "10px 13px", alignItems: "center", gap: 8, width: "calc(100% - 32px)", borderRadius: 11, background: G.soft, border: `1px solid ${TG_HAIR}`, fontFamily: "inherit", fontSize: 13, fontWeight: 600, color: "#6B5A44", cursor: "pointer" }}
                  >
                    <span style={{ flex: 1, textAlign: "left" }}>{termsOpen ? "Hide the other two" : "Two more things apply"}</span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", transition: "transform .2s ease", transform: `rotate(${termsOpen ? 180 : 0}deg)` }}><polyline points="6 9 12 15 18 9" /></svg>
                  </button>

                  <div id="tg-neutral-facts" className={`tg-neutral${termsOpen ? "" : " tg-collapsed"}`}>
                    <div className="tg-row" style={{ display: "flex", gap: 11, alignItems: "center", borderBottom: `1px solid ${TG_HAIR}` }}>
                      <span style={TG_ICON_WELL}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9A6840" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" /><polyline points="21 3 21 8 16 8" /><path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" /><polyline points="3 21 3 16 8 16" /></svg>
                      </span>
                      <div style={{ flex: 1 }}>
                        <div style={TG_NEUTRAL_TEXT}>If your plans change you may ask for <strong style={{ fontWeight: 700, color: "#2C2218" }}>one date change</strong>, at least <strong style={{ fontWeight: 700, color: "#2C2218" }}>7 days before check-in</strong>, for a new date within 1 month.</div>
                      </div>
                    </div>
                    <div className="tg-row-last" style={{ display: "flex", gap: 11, alignItems: "center" }}>
                      <span style={TG_ICON_WELL}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9A6840" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="13" rx="2" /><line x1="2" y1="11" x2="22" y2="11" /><line x1="6" y1="15" x2="10" y2="15" /></svg>
                      </span>
                      <div style={{ flex: 1 }}>
                        <div style={TG_NEUTRAL_TEXT}>The <strong style={{ fontWeight: 700, color: "#2C2218" }}>{peso(total - downPayment)}</strong> balance and the <strong style={{ fontWeight: 700, color: "#2C2218" }}>{peso(SECURITY_DEPOSIT)}</strong> refundable deposit are paid when you arrive.</div>
                      </div>
                    </div>
                  </div>

                  {/* Accept */}
                  <div className="tg-accept" style={{ background: G.soft, borderTop: `1px solid ${TG_HAIR}`, display: "flex", flexDirection: "column", gap: 10 }}>
                    {termsErr && (
                      <div style={{ display: "flex", alignItems: "center", gap: 9, padding: "10px 13px", borderRadius: 11, background: "rgba(168,73,47,.09)", border: "1px solid rgba(168,73,47,.32)", fontSize: 12.5, fontWeight: 600, color: G.err, lineHeight: 1.4 }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" style={{ flex: "none" }}><circle cx="12" cy="12" r="9" /><line x1="12" y1="8" x2="12" y2="13" /><line x1="12" y1="16.5" x2="12" y2="16.5" /></svg>
                        Please accept the Terms &amp; Conditions to continue to payment.
                      </div>
                    )}

                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={termsOk}
                      onClick={() => acceptTerms(!termsOk)}
                      className="tg-check"
                      style={{
                        display: "flex", alignItems: "flex-start", gap: 12, width: "100%", minHeight: 52,
                        textAlign: "left", borderRadius: 13, cursor: "pointer", font: "inherit",
                        transition: "background .15s, border-color .15s",
                        background: termsOk ? "rgba(91,158,107,.09)" : "#FFFDF8",
                        border: `1.5px solid ${termsOk ? TG_GREEN : termsErr ? "#C97A62" : TG_HAIR}`,
                      }}
                    >
                      <span style={{ flex: "none", width: 24, height: 24, marginTop: 1, borderRadius: 7, display: "grid", placeItems: "center", color: "#fff", transition: "background .15s, border-color .15s", background: termsOk ? TG_GREEN : "#FFFDF8", border: `1.5px solid ${termsOk ? TG_GREEN : termsErr ? G.err : "#C6B69A"}` }}>
                        {termsOk && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                      <span className="tg-check-text" style={{ flex: 1, lineHeight: 1.55, fontWeight: 600, color: G.ink }}>
                        I have read and accept the{" "}
                        <Link href="/terms" target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()} style={{ color: G.accent, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 2 }}>
                          Terms &amp; Conditions
                        </Link>
                        , including that my booking cannot be cancelled or refunded once confirmed.
                      </span>
                    </button>

                    <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                      <div className="tg-fine" style={{ display: "flex", alignItems: "center", gap: 8, color: G.muted }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
                        <span>Secure checkout · your acceptance is recorded with your booking.</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Step 1: Amenities (optional) — no separate "Skip" control; Continue
                stays enabled with every toggle OFF. An enabled amenity requires
                at least one selected guest before Continue proceeds (see
                fieldErrors / tryAdvance above). */}
            {step === 1 && (
              <div className="co-fade" style={{ background: "#1C1713", color: "#F9F5EF", borderRadius: 18, padding: "22px clamp(16px, 3vw, 26px)", boxShadow: "0 12px 28px rgba(31, 22, 14, .14)" }}>
                <h2 style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 28, fontWeight: 500, margin: "0 0 5px", letterSpacing: "-.02em" }}>Choose your amenities</h2>
                <p style={{ color: "#B9ACA0", fontSize: 12, margin: "0 0 18px" }}>
                  Skip this if you don&apos;t need anything extra — you can continue without selecting a thing.
                </p>
                {AMENITIES.map((a) => {
                  const state = amenities[a.key];
                  const guestKeys = Array.from({ length: totalGuests }, (_, gi) => (gi === 0 ? "main" : `x${gi - 1}`));
                  const nameFor = (gi: number) => {
                    const filled = gi === 0 ? `${info.firstName} ${info.lastName}`.trim() : `${extraGuests[gi - 1]?.firstName ?? ""} ${extraGuests[gi - 1]?.lastName ?? ""}`.trim();
                    return filled || guestLabel(gi);
                  };
                  const guestDetailFor = (gi: number) => {
                    const age = gi === 0 ? Number(info.age) : Number(extraGuests[gi - 1]?.age);
                    if (!Number.isFinite(age) || age <= 0) return "Guest";
                    return age >= 18 ? "Adult" : `Age ${age}`;
                  };
                  const errKey = `amenity-${a.key}`;
                  const showAmenityError = showErrors && fieldErrors.has(errKey);
                  return (
                    <div key={a.key} style={{ border: `1px solid ${showAmenityError ? "#EF6A5B" : "#51463E"}`, borderRadius: 10, background: "#29231F", padding: "14px 12px 12px", marginBottom: 9 }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: "#F9F5EF" }}>{a.name}</div>
                          {/* Access Pass hours — shown the same whether the toggle is on or
                              off (owner spec, 2026-09-22): this is when the amenity itself
                              is open, not something the guest's selection changes. */}
                          <div style={{ color: "#B9ACA0", fontSize: 10.5, marginTop: 3 }}>Access Pass ADMIN TIME</div>
                          <div style={{ color: "#B9ACA0", fontSize: 10.5 }}>Mon–Fri 9:00am – 5:00am</div>
                          <div style={{ color: "#B9ACA0", fontSize: 10.5 }}>Saturday 9:00am – 11:00am</div>
                          <div style={{ color: "#B9ACA0", fontSize: 10.5, marginTop: 3 }}>Up to {totalBookingGuests} guest{totalBookingGuests === 1 ? "" : "s"} (your full booking)</div>
                          <div style={{ color: "#B9ACA0", fontSize: 10.5, marginTop: 2 }}>{peso(a.fee)} per person using this amenity</div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 9, flex: "none" }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: "#F9F5EF" }}>{peso(a.fee)}<span style={{ color: "#B9ACA0", fontSize: 9, fontWeight: 500 }}> / person</span></span>
                        <button type="button" role="switch" aria-checked={state.enabled} onClick={() => toggleAmenity(a.key)}
                          style={{ position: "relative", width: 30, height: 18, borderRadius: 999, border: "none", cursor: "pointer", flex: "none", background: state.enabled ? "#C98243" : "#6A605A", transition: "background 0.2s ease" }}>
                          <span style={{ position: "absolute", top: 3, left: state.enabled ? 15 : 3, width: 12, height: 12, borderRadius: "50%", background: "#FFF9F1", transition: "left 0.2s ease", boxShadow: "0 1px 2px rgba(0,0,0,.25)" }} />
                        </button>
                        </div>
                      </div>
                      {state.enabled && (
                        <div style={{ marginTop: 11, paddingTop: 11, borderTop: "1px solid #51463E" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#F9F5EF" }}>How many booked guests will use this?</span>
                            <span style={{ fontSize: 10.5, color: "#E4A76D" }}>{state.guestKeys.length} of {totalBookingGuests} selected</span>
                          </div>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "9px 18px" }}>
                            {guestKeys.map((gk, gi) => {
                              const checked = state.guestKeys.includes(gk);
                              const disabled = !checked && state.guestKeys.length >= totalBookingGuests;
                              return (
                                <label key={gk} style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, fontSize: 10.5, fontWeight: 600, color: disabled ? "#776C63" : "#E8E1D8", cursor: disabled ? "not-allowed" : "pointer" }}>
                                  <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggleAmenityGuest(a.key, gk)}
                                    style={{ width: 12, height: 12, margin: 0, accentColor: "#C98243", cursor: disabled ? "not-allowed" : "pointer", flex: "none" }} />
                                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameFor(gi)} · {guestDetailFor(gi)}</span>
                                </label>
                              );
                            })}
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#E4A76D", marginTop: 10, paddingTop: 10, borderTop: "1px solid #51463E" }}>
                            <span>{state.guestKeys.length} × {peso(a.fee)}</span>
                            <span style={{ fontWeight: 700 }}>{peso(state.guestKeys.length * a.fee)}</span>
                          </div>
                        </div>
                      )}
                      {showAmenityError && (
                        <div id={`f-${errKey}`} style={{ fontSize: 11, color: "#FF9589", marginTop: 10 }}>
                          Please select at least one booked guest who will use the {a.name}.
                        </div>
                      )}
                    </div>
                  );
                })}
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, padding: "12px 10px", borderRadius: 9, background: "#332C27", color: "#F9F5EF" }}>
                  <span>Amenities total</span>
                  <span>{amenitiesTotal > 0 ? peso(amenitiesTotal) : "₱0"}</span>
                </div>
              </div>
            )}

            {/* Step 2: Payment method */}
            {/* Step 2: choose a payment method + show its QR / account details */}
            {step === 2 && (
              <div className="co-fade">
                <h2 style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 27, fontWeight: 500, margin: "0 0 18px", letterSpacing: "-.02em" }}>How would you like to pay?</h2>

                <div style={{ margin: "0 0 20px", padding: "15px 17px", borderRadius: 14, background: "#FAF7F1", border: "1px solid #E0CEB2", fontSize: 13, color: "#4A3A2A" }}>
                  {amenitiesAvailable && (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Amenities</span><span style={{ fontWeight: 600 }}>{selectedAmenities.length ? selectedAmenities.map((a) => a.name).join(", ") : "None"}</span></div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: 7 }}><span>Amenities fee</span><span style={{ fontWeight: 600 }}>{peso(amenitiesTotal)}</span></div>
                    </>
                  )}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginTop: 12, paddingTop: 12, borderTop: "1px solid #E0CEB2", color: "#1F160E" }}><span style={{ fontWeight: 700 }}>Amount due now</span><span style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 22, fontWeight: 600, color: "#8C5A2E" }}>{peso(amountDueNow)}</span></div>
                  <div style={{ fontSize: 11.5, color: "#8B7458", marginTop: 4 }}>Accommodation down payment{amenitiesTotal ? " + total amenities fee" : ""}</div>
                </div>

                {methods.length === 0 ? (
                  <div style={{ padding: 20, borderRadius: 16, background: "#EFE4CE", fontSize: 13.5, color: "#4A3A2A", lineHeight: 1.6 }}>
                    No payment methods are available right now. Please contact us to arrange payment for your booking.
                  </div>
                ) : (
                  <>
                    {/* method options */}
                    <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 22 }}>
                      {methods.map((m) => {
                        const active = payment.methodId === m.id;
                        const isG = m.payment_method === "gcash";
                        const badgeBg = isG ? "#0A6FF1" : "#9E1B32";
                        const badgeTxt = isG ? "G" : (m.provider || m.payment_name).slice(0, 3).toUpperCase();
                        // Real brand marks when we have one; otherwise fall back to the
                        // coloured initial badge so unknown providers still render.
                        const logo = methodLogo(m);
                        return (
                          <button key={m.id} onClick={() => setPayment({ ...payment, methodId: m.id, method: m.payment_method })}
                            style={{ width: "100%", display: "flex", alignItems: "center", gap: 14, padding: "14px 16px", cursor: "pointer", borderRadius: 16, background: active ? "rgba(176,120,72,.06)" : "#FFFCF4", border: active ? "1.5px solid #B07848" : "1.5px solid #E0CEB2" }}>
                            {logo ? (
                              <div style={{ width: 42, height: 42, flex: "none", borderRadius: 11, background: "#fff", border: "1px solid #E6D8BC", display: "grid", placeItems: "center", padding: 6 }}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={logo} alt={m.payment_name} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                              </div>
                            ) : (
                              <div style={{ width: 42, height: 42, flex: "none", borderRadius: 11, background: badgeBg, display: "grid", placeItems: "center", color: "#fff", fontWeight: 700, fontSize: isG ? 17 : 12 }}>{badgeTxt}</div>
                            )}
                            <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                              <div style={{ fontSize: 15, fontWeight: 600, color: "#1F160E" }}>{m.payment_name}</div>
                              <div style={{ fontSize: 12.5, color: "#8B7458", marginTop: 1 }}>{m.account_details}</div>
                            </div>
                            <span style={{ width: 22, height: 22, borderRadius: "50%", display: "grid", placeItems: "center", flexShrink: 0, background: active ? "#B07848" : "transparent", border: active ? "2px solid #B07848" : "2px solid #D4BE9A" }}>
                              {active && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {selectedMethod && (
                      <div style={{ border: "1px solid #E0CEB2", borderRadius: 18, background: "#FFFCF4", overflow: "hidden" }}>
                        <div style={{ padding: "22px 22px 24px", textAlign: "center", background: "#EFE4CE" }}>
                          <div style={{ fontFamily: "'Geist Mono', monospace", fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".14em", color: "#8B7458", marginBottom: 16 }}>Scan to pay {peso(amountDueNow)} · {selectedMethod.payment_name}</div>
                          {/* Width-constrained, height-free: hosts upload tall poster-style
                              QR graphics, and boxing those into a fixed square shrank the
                              scannable code to a fraction of the frame. Letting the height
                              follow the image's own ratio fills the width instead. */}
                          <div className="co-qr" style={{ position: "relative", width: 280, maxWidth: "100%", margin: "0 auto" }}>
                            {selectedMethod.payment_qr_link ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={selectedMethod.payment_qr_link} alt={`${selectedMethod.payment_name} QR`} style={{ display: "block", width: "100%", height: "auto", borderRadius: 14, background: "#FFFCF4", border: "1px solid #E6D8BC" }} />
                            ) : (
                              <div style={{ width: "100%", aspectRatio: "1 / 1", borderRadius: 14, background: "#FFFCF4", display: "grid", placeItems: "center", color: "#A88E63", fontSize: 12, padding: 20, lineHeight: 1.5, textAlign: "center", border: "1px solid #E6D8BC" }}>QR code appears here once the host uploads it — meanwhile, use the number below.</div>
                            )}
                            <span style={{ position: "absolute", top: -3, left: -3, width: 26, height: 26, borderTop: "3px solid #B07848", borderLeft: "3px solid #B07848", borderRadius: "9px 0 0 0" }} />
                            <span style={{ position: "absolute", top: -3, right: -3, width: 26, height: 26, borderTop: "3px solid #B07848", borderRight: "3px solid #B07848", borderRadius: "0 9px 0 0" }} />
                            <span style={{ position: "absolute", bottom: -3, left: -3, width: 26, height: 26, borderBottom: "3px solid #B07848", borderLeft: "3px solid #B07848", borderRadius: "0 0 0 9px" }} />
                            <span style={{ position: "absolute", bottom: -3, right: -3, width: 26, height: 26, borderBottom: "3px solid #B07848", borderRight: "3px solid #B07848", borderRadius: "0 0 9px 0" }} />
                          </div>
                        </div>
                        <div style={{ padding: "16px 22px", display: "flex", flexDirection: "column", gap: 12 }}>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".12em", color: "#8B7458" }}>{selectedMethod.payment_name} account</div>
                              <div style={{ fontSize: 18, fontWeight: 700, color: "#1F160E", fontFamily: "'Geist Mono', monospace", marginTop: 3 }}>{selectedMethod.account_details}</div>
                            </div>
                            <button onClick={copyAccount} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, borderRadius: 999, padding: "8px 16px", cursor: "pointer", flex: "none", border: "none", background: copied ? "#DCFCE7" : "#2C2218", color: copied ? "#15803D" : "#F6EFE2" }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg> {copied ? "Copied" : "Copy"}
                            </button>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingTop: 12, borderTop: "1px solid #EFE4CE" }}>
                            <div>
                              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".12em", color: "#8B7458" }}>Exact amount to send</div>
                              <div style={{ fontSize: 20, fontWeight: 600, color: "#8C5A2E", fontFamily: "'Fraunces', Georgia, serif", marginTop: 2 }}>{peso(amountDueNow)}</div>
                            </div>
                            <span style={{ fontSize: 11.5, color: "#8B7458", maxWidth: 150, textAlign: "right", lineHeight: 1.4 }}>Send this exact amount to reserve instantly.</span>
                          </div>
                        </div>
                        <div style={{ padding: "16px 22px 18px", background: "#FAF7F1", borderTop: "1px solid #EFE4CE", display: "flex", gap: 6 }}>
                          {[["1", `Open ${selectedMethod.payment_name}`], ["2", `Send ${peso(amountDueNow)}`], ["3", "Screenshot the receipt"]].map(([n, t]) => (
                            <div key={n} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 7, textAlign: "center" }}>
                              <span style={{ width: 24, height: 24, borderRadius: "50%", background: "#2C2218", color: "#F6EFE2", display: "grid", placeItems: "center", fontSize: 11, fontFamily: "'Geist Mono', monospace" }}>{n}</span>
                              <span style={{ fontSize: 11, color: "#4A3A2A", lineHeight: 1.3 }}>{t}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <p style={{ textAlign: "center", fontSize: 12.5, color: "#8B7458", margin: "14px 4px 0", lineHeight: 1.5 }}>After paying, tap <strong style={{ color: "#1F160E" }}>Continue</strong> to enter your reference number and upload the receipt.</p>
                    {showErrors && fieldErrors.has("method") && <div style={{ fontSize: 11, color: "#ef4444", marginTop: 8 }}>Please choose a payment method.</div>}
                  </>
                )}
              </div>
            )}

            {/* Step 3: confirm payment — reference number + receipt upload */}
            {step === 3 && (
              <div className="co-fade">
                <h2 style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 27, fontWeight: 500, margin: "0 0 8px", letterSpacing: "-.02em" }}>Confirm your payment</h2>
                <p style={{ fontSize: 14, color: "#4A3A2A", margin: "0 0 22px", lineHeight: 1.55 }}>
                  Add your reference number and receipt so we can verify the <strong>{peso(amountDueNow)}</strong> you sent{selectedMethod ? <> via <strong>{selectedMethod.payment_name}</strong></> : null} and confirm your booking.
                </p>

                <div style={{ marginBottom: 20 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".12em", color: "#1F160E", marginBottom: 8 }}>Payment reference number *</div>
                  <input id="f-reference" value={payment.reference} onChange={(e) => setPayment({ ...payment, reference: e.target.value })} placeholder="e.g. 0123 4567 8901" style={{ ...fieldStyle("reference"), fontFamily: "'Geist Mono', monospace", fontSize: 15, letterSpacing: ".04em", padding: "13px 14px" }} />
                  {showErrors && fieldErrors.has("reference")
                    ? <div style={{ fontSize: 11, color: "#ef4444", marginTop: 7 }}>Enter the reference number from your payment.</div>
                    : <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#8B7458", marginTop: 7 }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4" /><path d="M12 8h.01" /></svg> Found in your {selectedMethod?.payment_name || "payment"} receipt, labelled &ldquo;Ref No.&rdquo; or &ldquo;Reference&rdquo;.</div>}
                </div>

                <UploadField label="Payment receipt *" sub="Screenshot of your GCash / bank confirmation" value={payment.proofName} onChange={(name, data) => setPayment({ ...payment, proofName: name, proofData: data })} invalid={showErrors && fieldErrors.has("receipt")} id="f-receipt" />
                {payment.proofData ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10 }}>
                    <ImageThumb src={payment.proofData} alt="Payment receipt preview" size={52} rounded={11} />
                    <span style={{ fontSize: 12.5, color: "#8B7458" }}>Tap the image to check your receipt is clear and correct.</span>
                  </div>
                ) : null}

                <div style={{ marginTop: 22, padding: "16px 18px", borderRadius: 14, border: "1px solid #E0CEB2", background: "#FAF7F1", display: "flex", gap: 12, alignItems: "flex-start" }}>
                  <span style={{ color: "#8C5A2E", flex: "none", marginTop: 1 }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg></span>
                  <div style={{ fontSize: 12.5, color: "#4A3A2A", lineHeight: 1.55 }}><strong style={{ color: "#1F160E" }}>What happens next —</strong> once you submit, our host verifies your payment (usually within an hour) and emails your booking confirmation. Your dates are held in the meantime.</div>
                </div>
              </div>
            )}

            {/* Step 4: Review */}
            {step === 4 && (
              <div className="co-fade">
                <h2 style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 27, fontWeight: 500, margin: "0 0 18px", letterSpacing: "-.02em" }}>Double-check everything</h2>
                <ReviewBlock title="Guest" onEdit={() => setStep(0)}>
                  <div style={{ fontSize: 14 }}>{info.firstName} {info.lastName}</div>
                  <div style={{ fontSize: 13, color: "#8B7458" }}>{info.age} years old · {info.gender}</div>
                  <div style={{ fontSize: 13, color: "#8B7458" }}>{info.email} · {info.phone}</div>
                  {info.facebook && <div style={{ fontSize: 13, color: "#8B7458", marginTop: 4 }}>Facebook: {info.facebook}</div>}
                </ReviewBlock>
                <ReviewBlock title="Stay" onEdit={() => router.back()}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{room.name}</div>
                  <div style={{ fontSize: 13, color: "#8B7458", marginTop: 4 }}>{formatDateLong(date)} · {checkInTime} → {checkOutTime}</div>
                  <div style={{ fontSize: 13, color: "#8B7458" }}>{stayType === "10" ? "10-hour stay" : `Overnight · ${nights} night${nights > 1 ? "s" : ""}`} · {adults + children + infants} guest{adults + children + infants > 1 ? "s" : ""}</div>
                </ReviewBlock>
                {amenitiesAvailable && (
                  <ReviewBlock title="Amenities" onEdit={() => setStep(1)}>
                    {selectedAmenities.length ? selectedAmenities.map((a) => (
                      <div key={a.key} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#8B7458", marginTop: 3 }}><span>{a.name} · {a.guestKeys.length} guest{a.guestKeys.length === 1 ? "" : "s"}</span><span>{peso(a.fee)}</span></div>
                    )) : <div style={{ fontSize: 13, color: "#8B7458" }}>Amenities: None · ₱0</div>}
                  </ReviewBlock>
                )}
                <ReviewBlock title="Payment" onEdit={() => setStep(2)}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>{selectedMethod?.payment_name || payment.method || "—"} ·</span>
                    <span style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 22, fontWeight: 600, color: "#8C5A2E" }}>{peso(amountDueNow)}</span>
                    <span style={{ fontSize: 13, color: "#8B7458" }}>due now · accommodation down payment{amenitiesTotal ? " + amenities" : ""}</span>
                  </div>
                  <div style={{ fontSize: 13, color: "#8B7458", marginTop: 4 }}>Ref no. {payment.reference || "—"}{payment.proofName ? ` · receipt: ${payment.proofName}` : ""}</div>
                  <div style={{ fontSize: 13, color: "#8B7458", marginTop: 2 }}>{peso(total - downPayment)} balance + {peso(SECURITY_DEPOSIT)} deposit at check-in</div>
                </ReviewBlock>
                <div style={{ marginTop: 20, padding: 20, background: "#EFE4CE", borderRadius: 16 }}>
                  {/* A REMINDER of what was accepted on step 0, not the consent
                      event itself — by this point the down payment has already
                      been transferred, so nothing here can be the first time the
                      guest meets these terms. The gate lives at the end of
                      step 0; see the "Terms gate" block there. */}
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>You&apos;re agreeing to:</div>
                  <ul style={{ margin: 0, padding: "0 0 0 18px", fontSize: 13, color: "#4A3A2A", lineHeight: 1.75 }}>
                    <li>Check-in at {checkInTime} and check-out by {checkOutTime}</li>
                    <li>House rules — strictly no smoking/vaping, no pets, no walk-ins</li>
                    <li>50% balance + {peso(SECURITY_DEPOSIT)} refundable security deposit due at check-in</li>
                    <li>No cancellations — one free date change if requested ≥7 days before check-in, new date within 1 month</li>
                  </ul>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 12, fontSize: 12.5, fontWeight: 600, color: G.green }}>
                    <IcoCheckLg />
                    <span style={{ color: "#4A3A2A", fontWeight: 500 }}>
                      Terms &amp; Conditions (v{TERMS_VERSION}) accepted ·{" "}
                      <Link href="/terms" target="_blank" rel="noopener" style={{ color: G.accent, fontWeight: 600 }}>read again</Link>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Nav buttons */}
            {/* flex-END, not flex-start: the Continue side is a column with the
                reason text stacked above the button, so aligning to the top left
                the two buttons on different lines. Aligning to the bottom puts
                them on a shared baseline whether or not the hint is showing. */}
            <div className="co-nav" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 14, rowGap: 16, flexWrap: "wrap", marginTop: 34 }}>
              <button onClick={() => step === 0 ? router.back() : goBack()}
                style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 6, padding: "13px 24px", borderRadius: 999, fontSize: 14, fontWeight: 600, background: "#FFFCF4", color: "#1F160E", border: "1px solid #D4BE9A", cursor: "pointer" }}>
                <IcoChevLeft /> {step === 0 ? "Back to stay" : "Back"}
              </button>
              {step < STEPS.length - 1 ? (
                // Continue reads as blocked and says WHO is blocking it, instead
                // of looking live and then rejecting the tap.
                <span style={{ flex: "none", display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 7, minWidth: 0 }}>
                  {step === 0 && firstIncomplete != null && (
                    <span style={{ fontSize: 13, color: G.muted, textAlign: "right" }}>Finish Guest {firstIncomplete + 1} to continue</span>
                  )}
                  <button onClick={goNext}
                    style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "14px 30px", borderRadius: 999, fontSize: 15, fontWeight: 600, border: "none", cursor: "pointer",
                      background: step === 0 && firstIncomplete != null ? G.offBg : G.accent,
                      color: step === 0 && firstIncomplete != null ? G.offInk : G.white }}>
                    {step === 0 ? (amenitiesAvailable ? "Next: Amenities" : "Next: Payment") : step === 1 ? "Next: Payment" : step === 2 ? "Next: Confirm" : "Next: Review"} <IcoArrowRight />
                  </button>
                </span>
              ) : (
                <button onClick={() => tryAdvance(submit)} disabled={submitting}
                  style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "13px 28px", borderRadius: 999, fontSize: 15, fontWeight: 600, background: "#B07848", color: "#FFFCF4", border: "none", cursor: submitting ? "not-allowed" : "pointer", opacity: submitting ? 0.7 : 1 }}>
                  <IcoCheckLg /> {submitting ? "Submitting…" : "Submit booking request"}
                </button>
              )}
            </div>
          </div>

          {/* RIGHT SIDEBAR — stay summary + pay-now hero */}
          {/* alignSelf stretch: the grid is align-items:start, which sized this
              aside to exactly its content and left the sticky child no room to
              travel — so it never pinned. Stretched to the row, it can. */}
          <aside className="co-aside" style={{ minWidth: 0, alignSelf: "stretch" }}>
            <div ref={asideInnerRef} className="co-aside-inner" style={{ position: "sticky", top: asideTop, display: "flex", flexDirection: "column", gap: 16 }}>

              {/* stay summary card */}
              <div className="co-sum" style={{ background: "#FFFCF4", borderRadius: 20, padding: 22, border: "1px solid #E0CEB2", boxShadow: "0 1px 2px rgba(31,22,14,.04), 0 2px 8px rgba(31,22,14,.04)" }}>
                <div style={{ display: "flex", gap: 14, paddingBottom: 18, borderBottom: "1px solid #E0CEB2" }}>
                  <div style={{ width: 74, height: 74, borderRadius: 12, overflow: "hidden", flexShrink: 0, background: "#EFE4CE", position: "relative" }}>
                    <Image src={room.images[0]} alt="" fill unoptimized style={{ objectFit: "cover" }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: "#8C5A2E", textTransform: "uppercase", letterSpacing: ".12em" }}>Quezon City</div>
                    <div style={{ fontSize: 14, fontWeight: 600, marginTop: 3, lineHeight: 1.3 }}>{room.name}</div>
                    <div style={{ fontSize: 12, color: "#8B7458", display: "inline-flex", alignItems: "center", gap: 4, marginTop: 4 }}><IcoStar /> {room.rating} · {room.reviewCount} reviews</div>
                  </div>
                </div>
                <div style={{ padding: "16px 0", borderBottom: "1px solid #E0CEB2", fontSize: 13, display: "flex", flexDirection: "column", gap: 9 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#4A3A2A" }}>Date</span><span style={{ fontWeight: 600 }}>{formatDate(date)}</span></div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#4A3A2A" }}>Window</span><span style={{ fontWeight: 600 }}>{checkInTime} → {checkOutTime}</span></div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#4A3A2A" }}>Guests</span><span style={{ fontWeight: 600 }}>{adults + children + infants}</span></div>
                </div>
                <div style={{ padding: "16px 0 0", fontSize: 13, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", color: "#4A3A2A" }}><span>{stayType === "10" ? `10-hour stay · ${isWeekendRate ? "Weekend/Holiday" : "Weekday"}` : `Overnight · ${nights} night${nights > 1 ? "s" : ""}${bundleLabel ? ` · ${bundleLabel}` : ""}`}</span><span>{peso(basePrice)}</span></div>
                  {/* Long-term stays quote one flat nightly rate — show it. */}
                  {bundleLabel && bundleRate != null && <div style={{ fontSize: 11.5, color: "#9B8B73", marginTop: -4 }}>{peso(bundleRate)}/night</div>}
                  {paxFee > 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "#4A3A2A" }}><span>Extra pax · {extraPaxCount} × {peso(paxFeeRate)}{nights > 1 ? ` × ${nights} nights` : ""}</span><span>{peso(paxFee)}</span></div>}
                  {amenitiesAvailable && <div style={{ display: "flex", justifyContent: "space-between", color: "#4A3A2A" }}><span>Amenities</span><span>{selectedAmenities.length ? peso(amenitiesTotal) : "None · ₱0"}</span></div>}
                  {seniorDiscount > 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "#1A7A4C" }}><span>Senior/PWD discount · {seniorCount} guest{seniorCount > 1 ? "s" : ""}</span><span>−{peso(seniorDiscount)}</span></div>}
                  {appliedDiscount && (
                    <div style={{ display: "flex", justifyContent: "space-between", color: "#1A7A4C" }}><span>Promo · {appliedDiscount.code}</span><span>−{peso(appliedDiscount.discount_amount)}</span></div>
                  )}
                  {autoDiscount > 0 && autoPromo && (
                    <div style={{ display: "flex", justifyContent: "space-between", color: "#1A7A4C" }}><span>{autoPromo.title}</span><span>−{peso(autoDiscount)}</span></div>
                  )}
                  {lockedAutoPromo && (
                    <button type="button" onClick={() => setPromoGateOpen(true)}
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, width: "100%", background: "transparent", border: "none", padding: 0, font: "inherit", color: "#8C5A2E", cursor: "pointer", textAlign: "left" }}>
                      <span>{lockedAutoPromo.title} available</span><span style={{ flex: "none", textDecoration: "underline" }}>Log in to apply</span>
                    </button>
                  )}
                  {/* Mobile only: the pay-now hero carries these on desktop, but
                      below 860px it collapses to the sticky bar, so the settle-up
                      figures live here instead of disappearing. */}
                  <div className="co-sum-settle" style={{ display: "none", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", color: "#4A3A2A" }}><span>Balance at check-in</span><span style={{ fontWeight: 600 }}>{peso(total - downPayment)}</span></div>
                    <div style={{ display: "flex", justifyContent: "space-between", color: "#4A3A2A" }}><span>Refundable deposit</span><span style={{ fontWeight: 600 }}>{peso(SECURITY_DEPOSIT)}</span></div>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 16, marginTop: 6, paddingTop: 10, borderTop: "1px solid #E0CEB2" }}><span>Total stay value</span><span>{peso(total + amenitiesTotal)}</span></div>
                </div>

                {/* PROMO CODE */}
                <div style={{ padding: "16px 0 0", borderTop: "1px solid #E0CEB2", marginTop: 16 }}>
                  {blockingSeason ? (
                    <div style={{ fontSize: 12.5, color: "#8B7458", lineHeight: 1.5 }}>
                      Promos don&apos;t apply to {blockingSeason.name} dates.
                    </div>
                  ) : appliedDiscount ? (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, background: "#EAF7EF", border: "1px solid #BCE7CC", borderRadius: 12, padding: "10px 14px" }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "#166534" }}>{appliedDiscount.code} applied</div>
                        <div style={{ fontSize: 11.5, color: "#3A6B4C" }}>{appliedDiscount.name}</div>
                      </div>
                      <button onClick={removePromo} style={{ fontSize: 12, fontWeight: 600, color: "#166534", background: "transparent", border: "none", textDecoration: "underline", cursor: "pointer", flex: "none" }}>Remove</button>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: "flex", gap: 8 }}>
                        <input
                          value={promoInput}
                          onChange={(e) => { setPromoInput(e.target.value); if (promoStatus === "error") { setPromoStatus("idle"); setPromoError(""); } }}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyPromo(); } }}
                          placeholder="Promo code"
                          style={{ ...inputStyle, flex: 1, padding: "10px 12px", fontSize: 13, textTransform: "uppercase", borderColor: promoStatus === "error" ? "#ef4444" : inputStyle.borderColor }}
                        />
                        <button
                          onClick={() => applyPromo()}
                          disabled={!promoInput.trim() || promoStatus === "checking"}
                          style={{ padding: "10px 16px", borderRadius: 12, background: "#1F160E", color: "#F6EFE2", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer", flex: "none", opacity: (!promoInput.trim() || promoStatus === "checking") ? 0.5 : 1 }}
                        >
                          {promoStatus === "checking" ? "Checking…" : "Apply"}
                        </button>
                      </div>
                      {promoStatus === "error" && <div style={{ fontSize: 11.5, color: "#ef4444", marginTop: 6 }}>{promoError}</div>}
                    </>
                  )}
                </div>
              </div>

              {/* PAY-NOW HERO */}
              <div className="co-pay-now" style={{ borderRadius: 20, overflow: "hidden", background: "#2C2218", color: "#F6EFE2", boxShadow: "0 10px 30px rgba(44,34,24,.22)" }}>
                <div style={{ padding: "22px 22px 18px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#D4A96A", display: "inline-block" }} />
                    <span style={{ fontFamily: "'Geist Mono', monospace", fontSize: 10.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".16em", color: "#D4A96A" }}>Pay now to reserve</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, marginTop: 8 }}>
                    <div className="co-pay-amt" style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 52, fontWeight: 500, lineHeight: 1 }}>{peso(amountDueNow)}</div>
                    <div style={{ fontSize: 12, color: "#B8A68E", textAlign: "right", paddingBottom: 6 }}>down payment{amenitiesTotal ? <><br />+ amenities</> : null}</div>
                  </div>
                  <div style={{ fontSize: 12.5, color: "#B8A68E", marginTop: 8, lineHeight: 1.5 }}>Secures your booking instantly. Send this amount first — the rest is paid when you arrive.</div>
                </div>
                <div style={{ background: "#37291c", padding: "16px 22px", display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#E7DCC9" }}><span>Balance at check-in</span><span style={{ fontWeight: 600 }}>{peso(total - downPayment)}</span></div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#E7DCC9" }}><span>Refundable deposit</span><span style={{ fontWeight: 600 }}>{peso(SECURITY_DEPOSIT)}</span></div>
                  <div style={{ fontSize: 11, color: "#9B8B73", marginTop: -4 }}>Deposit is a separate hold, returned after check-out.</div>
                </div>
              </div>

            </div>
          </aside>
        </div>
      </div>

      {/* MOBILE sticky action bar — below 860px this replaces both the sidebar's
          pay-now hero and the inline Back/Continue row, so the amount and the
          next action stay in reach without scrolling. Back is dropped here on
          purpose: the header already carries a ← for the same job. */}
      <div className="co-stickybar" style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 60, background: "#2C2218", color: "#F6EFE2", padding: "12px 16px calc(12px + env(safe-area-inset-bottom))", display: "none", alignItems: "center", gap: 14, boxShadow: "0 -10px 30px rgba(20,15,10,.28)" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "'Geist Mono', monospace", fontSize: 9.5, fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: "#D4A96A", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            Pay now to reserve · 50%
          </div>
          <div style={{ fontFamily: "'Fraunces', Georgia, serif", fontSize: 26, lineHeight: 1.15, marginTop: 1 }}>{peso(amountDueNow)}</div>
        </div>
        {step < STEPS.length - 1 ? (
          <button onClick={goNext}
            style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 8, padding: "14px 24px", borderRadius: 999, fontSize: 15, fontWeight: 600, border: "none", fontFamily: "inherit", cursor: "pointer",
              background: step === 0 && firstIncomplete != null ? "#4d4337" : G.accent,
              color: step === 0 && firstIncomplete != null ? "#A2937D" : G.white }}>
            {step === 0 ? (amenitiesAvailable ? "Next: Amenities" : "Next: Payment") : step === 1 ? "Next: Payment" : step === 2 ? "Next: Confirm" : "Next: Review"} <IcoArrowRight />
          </button>
        ) : (
          <button onClick={() => tryAdvance(submit)} disabled={submitting}
            style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 8, padding: "14px 22px", borderRadius: 999, fontSize: 14.5, fontWeight: 600, background: G.accent, color: G.white, border: "none", fontFamily: "inherit", cursor: submitting ? "not-allowed" : "pointer", opacity: submitting ? 0.7 : 1 }}>
            <IcoCheckLg /> {submitting ? "Submitting…" : "Submit"}
          </button>
        )}
      </div>
      <PromoLoginGate
        open={promoGateOpen}
        onOpenChange={setPromoGateOpen}
        callbackUrl={typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/checkout"}
      />
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<DluxLoaderPage label={"Opening\ncheckout"} />}>
      <CheckoutInner />
    </Suspense>
  );
}
