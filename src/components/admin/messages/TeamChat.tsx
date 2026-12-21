"use client";

// Team Chat — one channel shared by every cleaner and the office (Owner/CSR).
//
// The private "cleaner ↔ office" threads (StaffChatThread) are for one person
// talking to the office. This is the group room: cleaners talking to EACH
// OTHER about what's needed and what's in stock. A message can be tagged:
//   • Need item     — stays in "Open needs" until someone marks it handled
//   • Stock update  — "restocked towels", "2 rolls of tissue left"
//   • Message       — ordinary chat
//
// Used by the cleaner desktop + mobile portals and the CSR/Owner dashboards.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import toast from "react-hot-toast";
import { Send, PackageSearch, Boxes, MessageSquare, CheckCircle2, RotateCcw, Users } from "lucide-react";
import { useSession } from "next-auth/react";
import {
  useGetTeamChatQuery,
  useSendTeamMessageMutation,
  useResolveTeamNeedMutation,
  type TeamMessage,
  type TeamTag,
} from "@/redux/api/messagesApi";

const POLL_MS = 8_000;

type Lang = "en" | "tl";

const STR = {
  en: {
    title: "Team Chat",
    sub: "Everyone on the cleaning team and the office can see this chat.",
    all: "All messages",
    needs: "Open needs",
    openNeedsTitle: "Still needed",
    noNeeds: "Nothing is needed right now.",
    empty: "No messages yet. Say hi to the team, or post what the unit needs.",
    loading: "Loading team chat…",
    loadError: "Couldn't load the team chat.",
    retry: "Try again",
    tagGeneral: "Message",
    tagNeed: "Need item",
    tagStock: "Stock update",
    quick: "Quick pick:",
    placeholderGeneral: "Message the team…",
    placeholderNeed: "What's needed? e.g. 2 rolls of toilet paper for the unit",
    placeholderStock: "Stock update, e.g. Restocked towels — 6 left in the cabinet",
    send: "Send",
    sending: "Sending…",
    handled: "Mark handled",
    reopen: "Reopen",
    handledBy: "Handled by",
    needed: "Needed",
    office: "Office",
    cleaner: "Cleaner",
    you: "You",
    today: "Today",
    yesterday: "Yesterday",
    stockHint: "Need the office to buy or deliver supplies? Send it from Room Stock so it's tracked.",
    openStock: "Open Room Stock",
    sendError: "Couldn't send the message. Try again.",
    updateError: "Couldn't update that request.",
    markedHandled: "Marked as handled",
    reopened: "Request reopened",
  },
  tl: {
    title: "Team Chat",
    sub: "Makikita ito ng lahat ng cleaner at ng opisina.",
    all: "Lahat",
    needs: "Kailangan pa",
    openNeedsTitle: "Kailangan pa",
    noNeeds: "Walang kailangan ngayon.",
    empty: "Wala pang mensahe. Batiin ang team, o sabihin kung ano ang kulang sa unit.",
    loading: "Nilo-load…",
    loadError: "Hindi ma-load ang team chat.",
    retry: "Subukan ulit",
    tagGeneral: "Mensahe",
    tagNeed: "Kailangan",
    tagStock: "Stock update",
    quick: "Mabilis na pili:",
    placeholderGeneral: "Mag-message sa team…",
    placeholderNeed: "Ano ang kailangan? hal. 2 rolyo ng tissue para sa unit",
    placeholderStock: "Stock update, hal. Nilagyan ng tuwalya — 6 na lang sa kabinet",
    send: "Ipadala",
    sending: "Ipinapadala…",
    handled: "Naayos na",
    reopen: "Buksan ulit",
    handledBy: "Inayos ni",
    needed: "Kailangan",
    office: "Opisina",
    cleaner: "Cleaner",
    you: "Ikaw",
    today: "Ngayon",
    yesterday: "Kahapon",
    stockHint: "Kailangan bumili o magdala ang opisina? Ipadala sa Room Stock para ma-track.",
    openStock: "Buksan ang Room Stock",
    sendError: "Hindi naipadala. Subukan ulit.",
    updateError: "Hindi na-update.",
    markedHandled: "Naayos na",
    reopened: "Binuksan ulit",
  },
} as const;

const QUICK_ITEMS: Record<Lang, string[]> = {
  en: ["Toilet paper", "Towels", "Bed sheets", "Dish soap", "Trash bags", "Shampoo / body wash", "Drinking water", "Cleaning spray"],
  tl: ["Tissue", "Tuwalya", "Kumot / bedsheet", "Sabon panghugas", "Trash bag", "Shampoo / sabon", "Inuming tubig", "Panlinis na spray"],
};

const TAG_STYLE: Record<TeamTag, { fg: string; bg: string; border: string; Icon: React.ElementType }> = {
  general: { fg: "#4a4034", bg: "#f3eee2", border: "#e0d8c8", Icon: MessageSquare },
  need:    { fg: "#9a3412", bg: "#ffedd5", border: "#fdba74", Icon: PackageSearch },
  stock:   { fg: "#065f46", bg: "#d1fae5", border: "#6ee7b7", Icon: Boxes },
};

const isOfficeRole = (role: string) => role === "Owner" || role === "CSR";

function dayLabel(d: Date, t: (typeof STR)[Lang]): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t.today;
  if (d.toDateString() === yesterday.toDateString()) return t.yesterday;
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export default function TeamChat({
  lang = "en",
  big = false,
  height = 620,
  onOpenStock,
}: {
  lang?: Lang;
  /** Larger type and touch targets (cleaner mobile portal). */
  big?: boolean;
  /** Height of the message area (desktop). Ignored when `big`. */
  height?: number;
  /** Cleaner portals: jump to Room Stock to file a tracked restock request. */
  onOpenStock?: () => void;
}) {
  const t = STR[lang];
  const { data: session } = useSession();
  const myId = (session?.user as { id?: string } | undefined)?.id ?? "";

  const { data, isLoading, isError, refetch } = useGetTeamChatQuery(
    { markRead: true },
    { pollingInterval: POLL_MS, refetchOnMountOrArgChange: true, refetchOnFocus: true },
  );
  const messages = useMemo(() => data?.messages ?? [], [data]);
  const [send, { isLoading: sending }] = useSendTeamMessageMutation();
  const [resolve, { isLoading: resolving }] = useResolveTeamNeedMutation();

  const [view, setView] = useState<"all" | "needs">("all");
  const [tag, setTag] = useState<TeamTag>("general");
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const openNeeds = useMemo(() => messages.filter((m) => m.tag === "need" && !m.resolved_at).reverse(), [messages]);

  // Scroll only the message list — scrollIntoView also scrolled the whole page,
  // yanking the dashboard down to the chat every time a poll brought a message.
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el && view === "all") el.scrollTop = el.scrollHeight;
  }, [messages.length, view]);

  const submit = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    try {
      await send({ message_text: text, tag }).unwrap();
      setDraft("");
      setTag("general");
      setView("all");
    } catch (err) {
      toast.error((err as { data?: { error?: string } })?.data?.error || t.sendError);
    }
  };

  const toggleResolved = async (m: TeamMessage) => {
    try {
      await resolve({ id: m.id, resolved: !m.resolved_at }).unwrap();
      toast.success(m.resolved_at ? t.reopened : t.markedHandled);
    } catch (err) {
      toast.error((err as { data?: { error?: string } })?.data?.error || t.updateError);
    }
  };

  const pickQuick = (item: string) => {
    setTag("need");
    setDraft((d) => (d.trim() ? `${d.trim()}, ${item}` : `${item} — `));
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !big) {
      e.preventDefault();
      submit();
    }
  };

  const fs = big ? 16 : 14;
  const small = big ? 13 : 11;

  // Day dividers between messages.
  const rows: ({ kind: "day"; label: string; key: string } | { kind: "msg"; m: TeamMessage })[] = [];
  let lastDay = "";
  for (const m of messages) {
    const d = new Date(m.created_at);
    const key = d.toDateString();
    if (key !== lastDay) { rows.push({ kind: "day", label: dayLabel(d, t), key }); lastDay = key; }
    rows.push({ kind: "msg", m });
  }

  const roleLabel = (m: TeamMessage) => (isOfficeRole(m.sender_role) ? t.office : t.cleaner);

  const ResolveButton = ({ m }: { m: TeamMessage }) => (
    <button type="button" onClick={() => toggleResolved(m)} disabled={resolving}
      className="inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
      style={{
        padding: big ? "8px 12px" : "4px 10px", fontSize: small, fontWeight: 600, borderRadius: 999,
        border: `1px solid ${m.resolved_at ? "#d9d1c2" : "#6ee7b7"}`,
        background: m.resolved_at ? "#ffffff" : "#d1fae5", color: m.resolved_at ? "#6b6358" : "#065f46",
      }}>
      {m.resolved_at ? <RotateCcw className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
      {m.resolved_at ? t.reopen : t.handled}
    </button>
  );

  const TagBadge = ({ tag: tg }: { tag: TeamTag }) => {
    if (tg === "general") return null;
    const s = TAG_STYLE[tg];
    return (
      <span className="inline-flex items-center gap-1" style={{ padding: "2px 8px", fontSize: small, fontWeight: 600, borderRadius: 999, background: s.bg, color: s.fg, border: `1px solid ${s.border}` }}>
        <s.Icon className="w-3 h-3" />{tg === "need" ? t.tagNeed : t.tagStock}
      </span>
    );
  };

  const needsPanel = (
    <div className="flex flex-col flex-1 min-h-0" style={{ background: "#ffffff" }}>
      <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: "#ece5d4" }}>
        <span style={{ fontSize: fs, fontWeight: 600, color: "#1f1b16" }}>{t.openNeedsTitle}</span>
        <span style={{ minWidth: 22, height: 22, padding: "0 7px", borderRadius: 11, background: openNeeds.length ? "#ea580c" : "#e8e1d2", color: openNeeds.length ? "#fff" : "#6b6358", fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center" }}>{openNeeds.length}</span>
      </div>
      <div className="flex-1 overflow-y-auto">
        {openNeeds.length === 0 ? (
          <p className="px-4 py-5" style={{ fontSize: small + 1, color: "#8a8276" }}>{t.noNeeds}</p>
        ) : openNeeds.map((m) => (
          <div key={m.id} className="px-4 py-3" style={{ borderBottom: "1px solid #f3eee2" }}>
            <p className="whitespace-pre-wrap break-words" style={{ fontSize: fs - 1, color: "#1f1b16" }}>{m.message_text}</p>
            <p style={{ fontSize: small, color: "#8a8276", marginTop: 4 }}>
              {m.sender_id === myId ? t.you : m.sender_name} · {roleLabel(m)} · {dayLabel(new Date(m.created_at), t)} {timeOf(m.created_at)}
            </p>
            <div className="mt-2"><ResolveButton m={m} /></div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="border flex flex-col" style={{ borderColor: "#ece5d4", background: "#ffffff" }}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b" style={{ borderColor: "#ece5d4" }}>
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid place-items-center flex-shrink-0" style={{ width: big ? 42 : 36, height: big ? 42 : 36, borderRadius: "50%", background: "#e9f2ec", color: "#2f7d55" }}>
            <Users className="w-[18px] h-[18px]" />
          </span>
          <div className="min-w-0">
            <p style={{ fontSize: fs + 1, fontWeight: 600, color: "#1f1b16" }}>{t.title}</p>
            <p style={{ fontSize: small + 1, color: "#8a8276" }}>{t.sub}</p>
          </div>
        </div>
        {/* All / Open needs — on wide screens Open needs is a side panel, so the toggle is for narrow ones */}
        <div className="flex lg:hidden" style={{ gap: 6 }}>
          {(["all", "needs"] as const).map((v) => {
            const on = view === v;
            return (
              <button key={v} type="button" onClick={() => setView(v)} className="cursor-pointer"
                style={{ padding: big ? "9px 14px" : "6px 12px", fontSize: small + 1, border: `1px solid ${on ? "#1f1b16" : "#e0d8c8"}`, background: on ? "#1f1b16" : "transparent", color: on ? "#faf7f1" : "#6b6358" }}>
                {v === "all" ? t.all : `${t.needs} (${openNeeds.length})`}
              </button>
            );
          })}
        </div>
      </div>

      {onOpenStock && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b" style={{ borderColor: "#ece5d4", background: "#FDF8F3" }}>
          <PackageSearch className="w-4 h-4 flex-shrink-0" style={{ color: "#B07848" }} />
          <span className="flex-1" style={{ fontSize: small + 1, color: "#6b5040", minWidth: 180 }}>{t.stockHint}</span>
          <button type="button" onClick={onOpenStock} className="cursor-pointer underline" style={{ fontSize: small + 1, fontWeight: 600, color: "#8a6a2f" }}>{t.openStock}</button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] min-h-0">
        {/* Messages */}
        <div className={`flex-col min-h-0 ${view === "needs" ? "hidden lg:flex" : "flex"}`}>
          <div ref={listRef} className="overflow-y-auto px-4 py-4 space-y-2" style={{ background: "#FAF7F1", height: big ? "min(60dvh, 560px)" : height }} aria-live="polite">
            {isLoading ? (
              <p style={{ fontSize: fs - 1, color: "#8B6344" }}>{t.loading}</p>
            ) : isError ? (
              <div role="alert" className="flex items-center gap-3" style={{ fontSize: fs - 1, color: "#92400e" }}>
                <span className="flex-1">{t.loadError}</span>
                <button type="button" onClick={() => refetch()} className="px-3 py-1.5 text-xs font-semibold text-white cursor-pointer" style={{ background: "#92400e" }}>{t.retry}</button>
              </div>
            ) : rows.length === 0 ? (
              <p style={{ fontSize: fs - 1, color: "#8B6344" }}>{t.empty}</p>
            ) : rows.map((row) => {
              if (row.kind === "day") {
                return <p key={`day-${row.key}`} className="text-center uppercase tracking-wider pt-2" style={{ fontSize: small, color: "#b8b1a6" }}>{row.label}</p>;
              }
              const m = row.m;
              const mine = m.sender_id === myId;
              const tagged = m.tag !== "general";
              const s = TAG_STYLE[m.tag];
              const resolved = m.tag === "need" && !!m.resolved_at;
              return (
                <div key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                  <span className="mb-0.5 px-1 flex items-center gap-1.5" style={{ fontSize: small, color: "#8B6344" }}>
                    {mine ? t.you : m.sender_name}
                    <span style={{ padding: "0 6px", borderRadius: 999, background: isOfficeRole(m.sender_role) ? "#1f1b16" : "#e9f2ec", color: isOfficeRole(m.sender_role) ? "#faf7f1" : "#2f7d55", fontSize: small - 1 }}>{roleLabel(m)}</span>
                    <TagBadge tag={m.tag} />
                  </span>
                  <div className="max-w-[85%] px-3.5 py-2 whitespace-pre-wrap break-words"
                    style={{
                      fontSize: fs, borderRadius: 16,
                      background: tagged ? s.bg : mine ? "#1f1b16" : "#ffffff",
                      color: tagged ? "#1f1b16" : mine ? "#FAF7F1" : "#1f1b16",
                      border: tagged ? `1px solid ${s.border}` : mine ? "none" : "1px solid #ece5d4",
                      opacity: resolved ? 0.7 : 1,
                      textDecoration: resolved ? "line-through" : "none",
                    }}>
                    {m.message_text}
                  </div>
                  <span className="mt-1 px-1 flex flex-wrap items-center gap-2" style={{ fontSize: small, color: "#b8b1a6" }}>
                    {timeOf(m.created_at)}
                    {m.tag === "need" && (
                      resolved
                        ? <span style={{ color: "#065f46" }}>✓ {t.handledBy} {m.resolved_by_name ?? "—"}</span>
                        : <span style={{ color: "#9a3412", fontWeight: 600 }}>● {t.needed}</span>
                    )}
                    {m.tag === "need" && <ResolveButton m={m} />}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Composer */}
          <form className="border-t p-3 space-y-2" style={{ borderColor: "#ece5d4", background: "#ffffff" }} onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <div className="flex flex-wrap items-center" style={{ gap: 6 }} role="radiogroup" aria-label="Message type">
              {(["general", "need", "stock"] as const).map((tg) => {
                const on = tag === tg;
                const st = TAG_STYLE[tg];
                return (
                  <button key={tg} type="button" role="radio" aria-checked={on} onClick={() => setTag(tg)}
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ padding: big ? "9px 14px" : "5px 11px", fontSize: small + 1, fontWeight: on ? 600 : 500, borderRadius: 999, border: `1px solid ${on ? st.fg : "#e0d8c8"}`, background: on ? st.bg : "#ffffff", color: on ? st.fg : "#6b6358" }}>
                    <st.Icon className="w-3.5 h-3.5" />{tg === "general" ? t.tagGeneral : tg === "need" ? t.tagNeed : t.tagStock}
                  </button>
                );
              })}
            </div>
            {tag === "need" && (
              <div className="flex flex-wrap items-center" style={{ gap: 6 }}>
                <span style={{ fontSize: small, color: "#8a8276" }}>{t.quick}</span>
                {QUICK_ITEMS[lang].map((item) => (
                  <button key={item} type="button" onClick={() => pickQuick(item)} className="cursor-pointer"
                    style={{ padding: big ? "7px 12px" : "3px 9px", fontSize: small, borderRadius: 999, border: "1px solid #fdba74", background: "#fff7ed", color: "#9a3412" }}>
                    + {item}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <label htmlFor="team-chat-input" className="sr-only">Message</label>
              <textarea id="team-chat-input" ref={inputRef} rows={big ? 2 : 1} value={draft} maxLength={2000}
                onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown}
                placeholder={tag === "need" ? t.placeholderNeed : tag === "stock" ? t.placeholderStock : t.placeholderGeneral}
                className="flex-1 resize-none border px-3 py-2 outline-none max-h-32"
                style={{ fontSize: fs, borderColor: "#ece5d4", color: "#1a1a1a", background: "#ffffff" }} />
              <button type="submit" disabled={sending || !draft.trim()} aria-label={t.send}
                className="flex items-center gap-1.5 font-semibold text-white cursor-pointer disabled:opacity-50"
                style={{ padding: big ? "12px 18px" : "8px 16px", fontSize: fs - 1, background: "#1f1b16" }}>
                <Send className="w-4 h-4" />{sending ? t.sending : t.send}
              </button>
            </div>
          </form>
        </div>

        {/* Open needs — side panel on wide screens, its own view on narrow ones */}
        {/* Fixed height on wide screens so the list scrolls inside the panel
            instead of stretching past the chat. */}
        <div className={`lg:border-l min-h-0 flex-col ${view === "needs" ? "flex" : "hidden lg:flex"} ${big ? "" : "lg:h-[var(--needs-h)]"}`}
          style={{ borderColor: "#ece5d4", ["--needs-h" as string]: `${height + 150}px` }}>
          {needsPanel}
        </div>
      </div>
    </div>
  );
}
