import { describe, it, expect, vi, afterEach } from "vitest";
import {
  lookupNative,
  isValidHost,
  clearCache,
  fetchNativesDb,
  NATIVE_SOURCES,
  type NativesDb,
} from "../../utils/cfx-api.js";
import { queryServerHandler } from "../queryServer.js";
import { searchReleasesHandler } from "../searchReleases.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearCache();
});

// ---- lookupNative ----

describe("lookupNative edge cases", () => {
  const DB: NativesDb = {
    ENTITY: {
      "0x3FEF770D40960D5A": { name: "GET_ENTITY_COORDS" },
    },
  };

  it("finds a native by lowercase hex hash", () => {
    const result = lookupNative(DB, "0x3fef770d40960d5a");
    expect(result).toMatchObject({ name: "GET_ENTITY_COORDS", hash: "0x3FEF770D40960D5A" });
  });

  it("finds a short (CFX-style, 8 hex digit) hash", () => {
    const db: NativesDb = { CFX: { "0xFF7F66AB": { name: "GET_PLAYER_IDENTIFIER" } } };
    expect(lookupNative(db, "0xff7f66ab")).toMatchObject({ name: "GET_PLAYER_IDENTIFIER" });
  });

  it("caps partial matches at 20", () => {
    const many: NativesDb = { TEST: {} };
    for (let i = 0; i < 25; i++) {
      many.TEST[`0x${i.toString(16).padStart(16, "0").toUpperCase()}`] = {
        name: `TEST_NATIVE_${i}`,
      };
    }
    const result = lookupNative(many, "TEST_NATIVE");
    expect(Array.isArray(result)).toBe(true);
    expect(result as unknown[]).toHaveLength(20);
  });

  it("prefers an exact match over partial matches", () => {
    const db: NativesDb = {
      A: { "0x01": { name: "GET_ENTITY_COORDS_2" } },
      B: { "0x02": { name: "GET_ENTITY_COORDS" } },
    };
    expect(lookupNative(db, "get_entity_coords")).toMatchObject({ name: "GET_ENTITY_COORDS" });
  });
});

describe("lookupNative name forms (#24)", () => {
  const DB: NativesDb = {
    ENTITY: {
      "0x3FEF770D40960D5A": { name: "GET_ENTITY_COORDS", jhash: "0x1647F1CB" },
      "0x06843DA7060A026B": { name: "SET_ENTITY_COORDS" },
    },
    CFX: { "0xFF7F66AB": { name: "GET_PLAYER_IDENTIFIER" } },
  };

  it.each(["GetEntityCoords", "getEntityCoords", "get_entity_coords", "GETENTITYCOORDS"])(
    "matches %s exactly",
    (query) => {
      expect(lookupNative(DB, query)).toMatchObject({ name: "GET_ENTITY_COORDS" });
    },
  );

  it("matches PascalCase CFX natives", () => {
    expect(lookupNative(DB, "GetPlayerIdentifier")).toMatchObject({
      name: "GET_PLAYER_IDENTIFIER",
      hash: "0xFF7F66AB",
    });
  });

  it("matches PascalCase partial names", () => {
    const result = lookupNative(DB, "EntityCoords");
    expect(Array.isArray(result)).toBe(true);
    expect((result as { name: string }[]).map((r) => r.name)).toEqual([
      "GET_ENTITY_COORDS",
      "SET_ENTITY_COORDS",
    ]);
  });

  it("prefers the exact underscore form when two names normalize the same", () => {
    const db: NativesDb = {
      A: { "0x01": { name: "_GET_THING" } },
      B: { "0x02": { name: "GET_THING" } },
    };
    expect(lookupNative(db, "GET_THING")).toMatchObject({ hash: "0x02" });
  });

  it("returns every exact match when a name exists as client and server native", () => {
    const db: NativesDb = {
      ENTITY: { "0x3FEF770D40960D5A": { name: "GET_ENTITY_COORDS" } },
      CFX: { "0x1647F1CB": { name: "GET_ENTITY_COORDS", apiset: "server" } },
    };
    const result = lookupNative(db, "GetEntityCoords");
    expect(Array.isArray(result)).toBe(true);
    expect((result as { hash: string }[]).map((r) => r.hash)).toEqual([
      "0x3FEF770D40960D5A",
      "0x1647F1CB",
    ]);
  });

  it("finds a native by its Jenkins hash (jhash) and returns its native hash", () => {
    expect(lookupNative(DB, "0x1647f1cb")).toMatchObject({
      name: "GET_ENTITY_COORDS",
      hash: "0x3FEF770D40960D5A",
    });
  });
});

// ---- isValidHost ----

describe("isValidHost edge cases", () => {
  it("accepts a bracketed IPv6 address", () => {
    expect(isValidHost("[::1]")).toBe(true);
    expect(isValidHost("[2001:db8::1]")).toBe(true);
  });

  it("rejects malformed hostnames", () => {
    expect(isValidHost("a..b")).toBe(false);
    expect(isValidHost("host.")).toBe(false);
    expect(isValidHost("-host")).toBe(false);
    expect(isValidHost("host name")).toBe(false);
    expect(isValidHost("user@host")).toBe(false);
  });

  it("rejects labels over 63 characters and names over 253", () => {
    expect(isValidHost(`${"a".repeat(63)}.com`)).toBe(true);
    expect(isValidHost(`${"a".repeat(64)}.com`)).toBe(false);
    const long = Array.from({ length: 64 }, () => "abc").join("."); // 255 chars
    expect(isValidHost(long)).toBe(false);
  });
});

// ---- native database cache ----

describe("native database cache", () => {
  it("reuses the cache within an hour and refetches after it expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetchMock = vi.fn(async (url: string) =>
      url === NATIVE_SOURCES.cfx ? jsonResponse({ CFX: {} }) : jsonResponse({ ENTITY: {} }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await fetchNativesDb("gta5");
    await fetchNativesDb("gta5");
    expect(fetchMock).toHaveBeenCalledTimes(2); // game file + cfx file, once

    vi.advanceTimersByTime(59 * 60 * 1000);
    await fetchNativesDb("gta5");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(2 * 60 * 1000);
    await fetchNativesDb("gta5");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

// ---- queryServer ----

describe("cfx_queryServer edge cases", () => {
  it("succeeds with an empty player list when /players.json fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        if (path === "/info.json") return jsonResponse({ server: "FXServer", vars: {} });
        if (path === "/dynamic.json") return jsonResponse({ hostname: "H" });
        return new Response("error", { status: 500 });
      }),
    );

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(result.isError).toBeUndefined();
    const out = JSON.parse(result.content[0].text);
    expect(out.players).toEqual([]);
    expect(out.player_count).toBe(0);
  });

  it("reports the HTTP status when /info.json is not OK", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Nope.", { status: 403 })));

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 403");
  });

  it("queries the given port", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    await queryServerHandler({ host: "play.example.com", port: 30125 });

    expect(fetchMock.mock.calls.map((c) => c[0])).toContain(
      "http://play.example.com:30125/info.json",
    );
  });
});

// ---- searchReleases ----

describe("cfx_searchReleases edge cases", () => {
  const topic = (id: number) => ({
    id,
    title: `Release ${id}`,
    slug: `release-${id}`,
    created_at: "2026-01-01T00:00:00.000Z",
    reply_count: 1,
    tags: [],
  });

  it("truncates results to limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ topics: Array.from({ length: 15 }, (_, i) => topic(i + 1)) }),
      ),
    );

    const result = await searchReleasesHandler({ query: "esx", limit: 5 });

    expect(JSON.parse(result.content[0].text)).toHaveLength(5);
  });

  it("restricts the search to the releases category and URL-encodes the query", async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse({ topics: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await searchReleasesHandler({ query: "esx & qb#core", limit: 5 });

    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe("https://forum.cfx.re/search.json");
    expect(url.searchParams.get("q")).toBe("esx & qb#core category:releases");
  });

  it("builds topic links from slug and id", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ topics: [topic(42)] })));

    const result = await searchReleasesHandler({ query: "x", limit: 5 });

    expect(JSON.parse(result.content[0].text)[0].url).toBe(
      "https://forum.cfx.re/t/release-42/42",
    );
  });
});
