// Server-to-server calls into our own /api/send-*-email routes.
//
// Those routes send from the business Gmail to whatever address the request
// body names, with request text in the HTML. They used to accept anyone, which
// made them an open phishing relay under the D'Lux name. They are only ever
// called by our own server code (dispatchTransactionalEmail and a couple of
// direct fetches), never from a browser, so they now require a header that
// only server code can produce.
//
// The key is derived from NEXTAUTH_SECRET rather than a new env var, so it is
// already set wherever the app can sign anyone in, and rotates with it. Without
// that secret nothing can be signed, and the routes refuse every call (fail
// closed) rather than silently opening up again.

import { createHmac, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

export const INTERNAL_CALL_HEADER = "x-dlux-internal";

function internalKey(): string | null {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("dlux-internal-call-v1").digest("hex");
}

/** Headers to add to a fetch from our server into a route guarded below. */
export function internalCallHeaders(): Record<string, string> {
  const key = internalKey();
  return key ? { [INTERNAL_CALL_HEADER]: key } : {};
}

/** True only when the request carries the internal key. */
export function isInternalCall(req: Request): boolean {
  const expected = internalKey();
  const given = req.headers.get(INTERNAL_CALL_HEADER);
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Guard for internal-only routes. Returns a 403 response to send back, or null
 * when the caller is our own server.
 */
export function requireInternalCall(req: Request): NextResponse | null {
  if (isInternalCall(req)) return null;
  if (!process.env.NEXTAUTH_SECRET) {
    console.error("requireInternalCall: NEXTAUTH_SECRET is not set — refusing every internal call.");
  }
  return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
}
