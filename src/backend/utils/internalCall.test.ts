import { afterEach, describe, expect, it, vi } from "vitest";
import { INTERNAL_CALL_HEADER, internalCallHeaders, isInternalCall, requireInternalCall } from "./internalCall";
import { escapeHtml } from "./escapeHtml";

const req = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/send-booking-email", { method: "POST", headers });

afterEach(() => vi.unstubAllEnvs());

describe("internal-call guard for the send-*-email routes", () => {
  it("accepts a call carrying the key our own server adds", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
    expect(isInternalCall(req(internalCallHeaders()))).toBe(true);
    expect(requireInternalCall(req(internalCallHeaders()))).toBeNull();
  });

  it("refuses a call with no key, a wrong key, or a key made with another secret", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "other-secret");
    const foreign = internalCallHeaders();
    vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
    expect(isInternalCall(req())).toBe(false);
    expect(isInternalCall(req({ [INTERNAL_CALL_HEADER]: "guess" }))).toBe(false);
    expect(isInternalCall(req(foreign))).toBe(false);
    expect(requireInternalCall(req())?.status).toBe(403);
  });

  it("fails closed when NEXTAUTH_SECRET is missing", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "");
    expect(internalCallHeaders()).toEqual({});
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(requireInternalCall(req({ [INTERNAL_CALL_HEADER]: "" }))?.status).toBe(403);
  });
});

describe("escapeHtml", () => {
  it("neutralises markup in guest-supplied text", () => {
    expect(escapeHtml(`<a href="https://evil.example">Click</a> & 'x'`)).toBe(
      "&lt;a href=&quot;https://evil.example&quot;&gt;Click&lt;/a&gt; &amp; &#39;x&#39;",
    );
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(3)).toBe("3");
  });
});
