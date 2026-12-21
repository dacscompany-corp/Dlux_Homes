/**
 * Escape a value for use inside HTML text or a double-quoted attribute.
 * Anything that came from a request or a guest-typed field (names, room names,
 * reasons, ids) must pass through this before it goes into an email body.
 */
export function escapeHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
