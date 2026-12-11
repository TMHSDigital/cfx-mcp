import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { queryServerHandler } from "../queryServer.js";
import { getNativeHandler } from "../getNative.js";
import { clearCache } from "../../utils/cfx-api.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  clearCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cfx_queryServer by join code: error paths", () => {
  it("reports the HTTP status when the server list fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("oops", { status: 500 })));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 500");
    expect(result.content[0].text).toContain("abc123");
  });

  it("reports no data when the list entry has no Data object", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("returned no data");
  });

  it("returns an error, not a crash, when the list answers with non-JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>maintenance</html>")));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
  });

  it("names the network cause when the server list cannot be reached", async () => {
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed", { cause });
      }),
    );

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("ENOTFOUND");
  });
});

describe("cfx_queryServer by host: timeout and size errors", () => {
  it("reports a timeout as a timeout, not as unreachable", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        throw init?.signal?.reason ?? new Error("aborted");
      }),
    );

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("timed out");
    expect(result.content[0].text).not.toContain("Could not reach");
  });

  it("reports an oversized /info.json as too large, not as unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("{}", { headers: { "content-length": String(50 * 1024 * 1024) } }),
      ),
    );

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("larger than");
    expect(result.content[0].text).not.toContain("Could not reach");
  });
});

describe("cfx_getNative: rdr3 no match", () => {
  it("names the game in the no-match message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ NS: { "0x1": { name: "SOMETHING_ELSE" } } })),
    );

    const result = await getNativeHandler({ query: "TOTALLY_UNKNOWN_NATIVE", game: "rdr3" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("No rdr3 native found");
  });
});
