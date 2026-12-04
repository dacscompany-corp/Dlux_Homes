"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { KeyRound, RefreshCw, Copy, Check, Eye, EyeOff, Mail } from "lucide-react";
import { useResetEmployeePasswordMutation } from "@/redux/api/employeeApi";
import { MIN_PASSWORD_LENGTH } from "@/lib/staff-accounts";

export type ResetTarget = { uuid: string; name: string; role: string; email: string };

// No 0/O, 1/l/I — the password is often read out over the phone.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

/** e.g. "Kq7m-Xr4T-p9Hw": 12 random characters, grouped so it's easy to read out. */
export function generateTempPassword(): string {
  for (;;) {
    const bytes = new Uint32Array(12);
    crypto.getRandomValues(bytes);
    const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
    if (/\d/.test(chars) && /[A-Z]/.test(chars) && /[a-z]/.test(chars)) {
      return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
    }
  }
}

export default function StaffPasswordResetDialog({ target, onClose }: { target: ResetTarget; onClose: () => void }) {
  const [password, setPassword] = useState(generateTempPassword);
  const [show, setShow] = useState(true);
  const [sendEmail, setSendEmail] = useState(Boolean(target.email));
  const [done, setDone] = useState<{ emailed: boolean; triedEmail: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [reset, { isLoading }] = useResetEmployeePasswordMutation();

  const tooShort = password.length < MIN_PASSWORD_LENGTH;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy — select the password and copy it manually.");
    }
  };

  const submit = async () => {
    try {
      const res = await reset({ id: target.uuid, password, sendEmail }).unwrap();
      setDone({ emailed: res.emailed, triedEmail: sendEmail });
      toast.success(`Password reset for ${target.name}.`);
    } catch (err) {
      toast.error((err as { data?: { error?: string } })?.data?.error || "Couldn't reset this password. Try again.");
    }
  };

  const close = () => { if (!isLoading) onClose(); };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={close}>
      <div role="dialog" aria-modal="true" aria-labelledby="staff-reset-title" className="w-full max-w-md border p-6"
        style={{ backgroundColor: "#ffffff", borderColor: "#ece5d4" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 mb-4">
          <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: "#F7F0E3" }}>
            <KeyRound className="w-5 h-5" style={{ color: "#B07848" }} />
          </div>
          <div>
            <h3 id="staff-reset-title" className="font-bold text-lg" style={{ color: "#1a1a1a" }}>
              {done ? "Password reset" : `Reset ${target.name}'s password?`}
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "#8B6344" }}>{target.role}{target.email ? ` · ${target.email}` : ""}</p>
          </div>
        </div>

        {!done ? (
          <>
            <p className="text-sm mb-4" style={{ color: "#5a4a3a", lineHeight: 1.55 }}>
              Their old password stops working right away. Give them this temporary password, then ask them to change it in
              <strong> Profile → Change password</strong> after signing in. This also unlocks the account if they were locked out.
            </p>

            <label htmlFor="staff-temp-password" className="block text-xs font-semibold mb-1.5" style={{ color: "#5a4a3a" }}>Temporary password</label>
            <div className="flex items-stretch gap-2 mb-1.5">
              <div className="flex flex-1 items-center border" style={{ borderColor: tooShort ? "#fca5a5" : "#D4BFA0" }}>
                <input id="staff-temp-password" type={show ? "text" : "password"} value={password} maxLength={72} autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 text-sm outline-none bg-transparent" style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", color: "#1a1a1a" }} />
                <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="px-2.5 cursor-pointer" style={{ color: "#8B6344" }}>
                  {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button type="button" onClick={() => setPassword(generateTempPassword())} title="Generate a new password"
                className="flex items-center gap-1.5 px-3 text-xs font-medium border cursor-pointer" style={{ borderColor: "#D4BFA0", color: "#5a4a3a" }}>
                <RefreshCw className="w-3.5 h-3.5" /> New
              </button>
            </div>
            <p className="text-xs mb-4" style={{ color: tooShort ? "#b91c1c" : "#8B6344" }}>
              {tooShort ? `At least ${MIN_PASSWORD_LENGTH} characters.` : "A strong one is filled in for you — or type your own."}
            </p>

            {target.email ? (
              <label className="flex items-center gap-2 text-sm mb-6 cursor-pointer" style={{ color: "#5a4a3a" }}>
                <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                Email the new password to {target.email}
              </label>
            ) : (
              <p className="text-xs mb-6" style={{ color: "#8B6344" }}>This account has no email, so share the password with them directly.</p>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" disabled={isLoading} onClick={close}
                className="px-4 py-2 text-sm font-medium border cursor-pointer" style={{ borderColor: "#D4BFA0", color: "#8a6a2f", backgroundColor: "#fff" }}>
                Cancel
              </button>
              <button type="button" disabled={isLoading || tooShort} onClick={submit}
                className="px-4 py-2 text-sm font-medium text-white"
                style={{ backgroundColor: "#1f1b16", opacity: isLoading || tooShort ? 0.6 : 1, cursor: isLoading ? "wait" : tooShort ? "not-allowed" : "pointer" }}>
                {isLoading ? "Resetting…" : "Reset password"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm mb-3" style={{ color: "#5a4a3a", lineHeight: 1.55 }}>
              {target.name} can sign in now with:
            </p>
            <div className="flex items-center gap-2 mb-3 px-3 py-3" style={{ backgroundColor: "#faf7f1", border: "1px solid #ece5d4" }}>
              <span className="flex-1 text-base font-semibold" style={{ fontFamily: "'Geist Mono', ui-monospace, monospace", color: "#1a1a1a", wordBreak: "break-all" }}>{password}</span>
              <button type="button" onClick={copy} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border cursor-pointer" style={{ borderColor: "#D4BFA0", color: "#5a4a3a", backgroundColor: "#fff" }}>
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? "Copied" : "Copy"}
              </button>
            </div>
            {done.triedEmail && (
              <p className="flex items-center gap-1.5 text-xs mb-3" style={{ color: done.emailed ? "#065f46" : "#b45309" }}>
                <Mail className="w-3.5 h-3.5" />
                {done.emailed ? `Sent to ${target.email}.` : "The email couldn't be sent — share the password with them directly."}
              </p>
            )}
            <p className="text-xs mb-6" style={{ color: "#8B6344" }}>
              This is the only time the password is shown. Remind them to change it in Profile → Change password.
            </p>
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-white cursor-pointer" style={{ backgroundColor: "#1f1b16" }}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
