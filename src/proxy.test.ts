import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

let mockUser: { id: string } | null = null;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];
let passedCookieName: string | undefined = undefined;

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookieOptions?: { name?: string };
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    },
  ) => {
    passedCookieName = opts.cookieOptions?.name;
    return {
      auth: {
        getUser: async () => {
          if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
          return { data: { user: mockUser } };
        },
      },
    };
  },
}));

const { proxy } = await import("./proxy");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  mockUser = null;
  refreshedCookies = [];
  passedCookieName = undefined;
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "sb-test-auth-token",
  value: "rotated-refresh-token",
  options: { path: "/", httpOnly: true },
};

describe("proxy — auth routing", () => {
  it("uses default cookie for customer routes", async () => {
    mockUser = null;
    await proxy(new NextRequest("https://app.test/dashboard"));
    expect(passedCookieName).toBeUndefined();
  });

  it("redirects unauthenticated visitor on protected route to /login", async () => {
    mockUser = null;
    const res = await proxy(new NextRequest("https://app.test/dashboard"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("skips auth check for webhook and public API routes", async () => {
    const res = await proxy(new NextRequest("https://app.test/api/whatsapp/webhook"));
    expect(res.status).toBe(200);
    expect(passedCookieName).toBeUndefined();
  });
});

describe("proxy — refreshed auth cookies survive redirects", () => {
  it("carries the rotated token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];
    const res = await proxy(new NextRequest("https://app.test/login"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("carries invite token when signed-in user visits /login?invite=...", async () => {
    mockUser = { id: "user-1" };
    const res = await proxy(new NextRequest("https://app.test/login?invite=abc123"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/join/abc123");
  });
});
