import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "node:module";
import { VERSION, USER_AGENT } from "../../version.js";
import { fetchLimited, toolHandler } from "../cfx-api.js";
import { queryServerHandler } from "../../tools/queryServer.js";
import { searchReleasesHandler } from "../../tools/searchReleases.js";

const pkg = createRequire(import.meta.url)("../../../package.json") as { version: string };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("version", () => {
  it("comes from package.json", () => {
    expect(VERSION).toBe(pkg.version);
    expect(USER_AGENT).toBe(`cfx-mcp/${pkg.version}`);
  });

  it("is sent as the User-Agent on outbound requests", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);

    await fetchLimited("https://example.test/x.json", { timeoutMs: 1000, maxBytes: 1024 });

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toBe(`cfx-mcp/${pkg.version}`);
  });
});

describe("toolHandler error boundary", () => {
  it("turns a thrown error into an error result", async () => {
    const handler = toolHandler(async (_args: { x: number }) => {
      throw new Error("boom");
    });

    const result = await handler({ x: 1 });

    expect(result).toEqual({ content: [{ type: "text", text: "boom" }], isError: true });
  });

  it("handlers return error results instead of throwing on network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const join = await queryServerHandler({ joinCode: "abc123" });
    const search = await searchReleasesHandler({ query: "esx", limit: 5 });

    expect(join.isError).toBe(true);
    expect(search.isError).toBe(true);
    expect(search.content[0].text).toContain("network down");
  });
});
