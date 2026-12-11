import { describe, it, expect, vi, afterEach } from "vitest";
import {
  queryServerHandler,
  parseJoinCode,
  SERVER_LIST_URL,
} from "../queryServer.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Shape of frontend.cfx-services.net/api/servers/single/<code> (checked live).
const LIST_ENTRY = {
  EndPoint: "abc123",
  Data: {
    hostname: "^1Listed ^7Server",
    gametype: "Roleplay",
    mapname: "Los Santos",
    clients: 2,
    sv_maxclients: 64,
    svMaxclients: 64,
    server: "FXServer-master SERVER v1.0.0.38386 linux",
    resources: ["spawnmanager"],
    vars: { sv_projectName: "Listed Server", sv_projectDesc: "From the list" },
    players: [
      { endpoint: "127.0.0.1", id: 1, identifiers: ["license:abc"], name: "P1", ping: 30 },
      { endpoint: "127.0.0.1", id: 2, identifiers: ["license:def"], name: "P2", ping: 40 },
    ],
    connectEndPoints: ["203.0.113.10:30120"],
    lastSeen: "2026-12-11T01:33:38Z",
    ownerName: "someone",
    private: false,
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseJoinCode", () => {
  it.each([
    ["abc123", "abc123"],
    ["ABC123", "abc123"],
    ["cfx.re/join/abc123", "abc123"],
    ["https://cfx.re/join/abc123", "abc123"],
    ["http://cfx.re/join/abc123/", "abc123"],
    ["  abc123  ", "abc123"],
  ])("parses %s", (input, expected) => {
    expect(parseJoinCode(input)).toBe(expected);
  });

  it.each(["abc12", "abc1234", "abc-12", "https://evil.example/join/abc123", "cfx.re/join/"])(
    "rejects %s",
    (input) => {
      expect(parseJoinCode(input)).toBeNull();
    },
  );
});

describe("cfx_queryServer by join code", () => {
  it("returns the server summary from the server list", async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse(LIST_ENTRY));
    vi.stubGlobal("fetch", fetchMock);

    const result = await queryServerHandler({ joinCode: "https://cfx.re/join/ABC123" });

    expect(fetchMock.mock.calls[0][0]).toBe(`${SERVER_LIST_URL}abc123`);
    expect(result.isError).toBeUndefined();
    const out = JSON.parse(result.content[0].text);
    expect(out).toMatchObject({
      join_code: "abc123",
      name: "Listed Server",
      hostname: "Listed Server",
      description: "From the list",
      mapname: "Los Santos",
      gametype: "Roleplay",
      player_count: 2,
      max_players: 64,
      resources: ["spawnmanager"],
      last_seen: "2026-12-11T01:33:38Z",
    });
    expect(out.players).toEqual([
      { id: 1, name: "P1", ping: 30 },
      { id: 2, name: "P2", ping: 40 },
    ]);
  });

  it("does not return connect endpoints or player identifiers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(LIST_ENTRY)));

    const text = (await queryServerHandler({ joinCode: "abc123" })).content[0].text;

    expect(text).not.toContain("203.0.113.10");
    expect(text).not.toContain("license:");
    expect(text).not.toContain("connectEndPoints");
  });

  it("reports a code that is not on the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "404 Not Found" }, 404)),
    );

    const result = await queryServerHandler({ joinCode: "zzzzzz" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("No server on the Cfx.re server list");
  });

  it("reports non-404 server-list failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "upstream" }, 500)));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 500");
    expect(result.content[0].text).toContain('join code "abc123"');
  });

  it("reports a server-list response without Data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("returned no data");
  });

  it("returns an error when the server-list response is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>bad gateway</html>")));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBeTruthy();
  });

  it("includes the network cause when the server-list request fails", async () => {
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed", { cause })),
    );

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("ENOTFOUND");
  });

  it("rejects an invalid code without making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await queryServerHandler({ joinCode: "not a code" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid join code");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires exactly one of host and joinCode", async () => {
    const none = await queryServerHandler({});
    const both = await queryServerHandler({ host: "127.0.0.1", joinCode: "abc123" });

    expect(none.isError).toBe(true);
    expect(both.isError).toBe(true);
    expect(both.content[0].text).toContain("either host");
  });
});
