import { describe, it, expect, vi, afterEach } from "vitest";
import { createServer } from "node:net";
import { networkErrorDetail, errorResponse, fetchLimited } from "../cfx-api.js";
import { queryServerHandler } from "../../tools/queryServer.js";
import { getNativeHandler } from "../../tools/getNative.js";

function fetchFailed(cause: unknown): TypeError {
  return new TypeError("fetch failed", { cause });
}

function codeError(code: string, message = code): Error {
  return Object.assign(new Error(message), { code });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("networkErrorDetail", () => {
  it("explains common codes", () => {
    expect(networkErrorDetail(fetchFailed(codeError("ENOTFOUND")))).toBe(
      "ENOTFOUND: hostname not found",
    );
    expect(networkErrorDetail(fetchFailed(codeError("ECONNREFUSED")))).toBe(
      "ECONNREFUSED: connection refused",
    );
  });

  it("uses the first error of an AggregateError", () => {
    const agg = new AggregateError([codeError("ECONNREFUSED"), codeError("ECONNREFUSED")]);
    expect(networkErrorDetail(fetchFailed(agg))).toBe("ECONNREFUSED: connection refused");
  });

  it("passes unknown codes (e.g. TLS) through", () => {
    expect(networkErrorDetail(fetchFailed(codeError("CERT_HAS_EXPIRED")))).toBe(
      "CERT_HAS_EXPIRED",
    );
  });

  it("explains fetch's blocked ports", async () => {
    const error = await fetchLimited("http://127.0.0.1:6667/", { timeoutMs: 5000, maxBytes: 1024 }).catch(
      (e: unknown) => e,
    );
    expect(networkErrorDetail(error)).toBe("port blocked by fetch as unsafe");
  });

  it("falls back to the cause message and ignores errors without a cause", () => {
    expect(networkErrorDetail(fetchFailed(new Error("socket hang up")))).toBe("socket hang up");
    expect(networkErrorDetail(new Error("plain"))).toBeUndefined();
    expect(networkErrorDetail("not an error")).toBeUndefined();
  });
});

describe("error results include the cause", () => {
  it("errorResponse appends the detail to 'fetch failed'", () => {
    expect(errorResponse(fetchFailed(codeError("ENOTFOUND"))).content[0].text).toBe(
      "fetch failed (ENOTFOUND: hostname not found)",
    );
  });

  it("cfx_getNative reports why the download failed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(fetchFailed(codeError("EAI_AGAIN"))));

    const result = await getNativeHandler({ query: "GET_ENTITY_COORDS" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("EAI_AGAIN: DNS lookup failed temporarily");
  });

  it("cfx_queryServer tells an unresolvable host from a refused port", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(fetchFailed(codeError("ENOTFOUND"))));
    const dns = await queryServerHandler({ host: "no-such-host.example", port: 30120 });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(fetchFailed(codeError("ECONNREFUSED"))));
    const refused = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(dns.content[0].text).toContain("(ENOTFOUND: hostname not found)");
    expect(refused.content[0].text).toContain("(ECONNREFUSED: connection refused)");
    expect(refused.content[0].text).toContain("Could not reach server at 127.0.0.1:30120");
  });

  it("detects a real refused connection", async () => {
    // Find a free port, then close it so nothing listens there.
    const server = createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    await new Promise<void>((r) => server.close(() => r()));

    const error = await fetchLimited(`http://127.0.0.1:${port}/`, {
      timeoutMs: 5000,
      maxBytes: 1024,
    }).catch((e: unknown) => e);

    expect(networkErrorDetail(error)).toMatch(/^ECONNREFUSED/);
  });
});
