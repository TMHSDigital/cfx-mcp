import { describe, it, expect, vi, afterEach } from "vitest";
import {
  lookupNative,
  isValidHost,
  clearCache,
  NATIVE_SOURCES,
} from "../../utils/cfx-api.js";
import { getNativeHandler } from "../getNative.js";
import { queryServerHandler } from "../queryServer.js";
import { searchReleasesHandler } from "../searchReleases.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Minimal mock natives DB for unit tests
const MOCK_DB = {
  ENTITY: {
    "0x3FEF770D40960D5A": {
      name: "GET_ENTITY_COORDS",
      hash: "0x3FEF770D40960D5A",
      apiset: "client",
      params: [
        { name: "entity", type: "Entity" },
        { name: "alive", type: "BOOL" },
      ],
      return_type: "Vector3",
      description: "Gets the coordinates of an entity.",
    },
    "0xABC00000000AAAAA": {
      name: "SET_ENTITY_COORDS",
      hash: "0xABC00000000AAAAA",
      apiset: "client",
      params: [],
      return_type: "void",
      description: "Sets entity coordinates.",
    },
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  clearCache();
});

// ---- lookupNative unit tests ----

describe("lookupNative", () => {
  it("finds native by exact name (case-insensitive)", () => {
    const result = lookupNative(MOCK_DB, "get_entity_coords");
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(false);
    expect((result as { name: string }).name).toBe("GET_ENTITY_COORDS");
  });

  it("finds native by uppercase exact name", () => {
    const result = lookupNative(MOCK_DB, "GET_ENTITY_COORDS");
    expect(result).not.toBeNull();
    expect((result as { name: string }).name).toBe("GET_ENTITY_COORDS");
  });

  it("finds native by hex hash", () => {
    const result = lookupNative(MOCK_DB, "0x3FEF770D40960D5A");
    expect(result).not.toBeNull();
    expect((result as { name: string }).name).toBe("GET_ENTITY_COORDS");
  });

  it("returns array for partial name match", () => {
    const result = lookupNative(MOCK_DB, "ENTITY");
    expect(Array.isArray(result)).toBe(true);
    expect((result as unknown[]).length).toBe(2);
  });

  it("returns null for unknown native", () => {
    const result = lookupNative(MOCK_DB, "NONEXISTENT_NATIVE_XYZ");
    expect(result).toBeNull();
  });

  it("returns null for unknown hash", () => {
    const result = lookupNative(MOCK_DB, "0xDEADBEEFDEADBEEF");
    expect(result).toBeNull();
  });
});

// ---- isValidHost unit tests ----

describe("isValidHost", () => {
  it("accepts IPv4 address", () => {
    expect(isValidHost("192.168.1.1")).toBe(true);
    expect(isValidHost("127.0.0.1")).toBe(true);
  });

  it("accepts plain hostname", () => {
    expect(isValidHost("play.example.com")).toBe(true);
    expect(isValidHost("server")).toBe(true);
  });

  it("rejects URL with http scheme", () => {
    expect(isValidHost("http://evil.com")).toBe(false);
  });

  it("rejects host with path component", () => {
    expect(isValidHost("evil.com/path")).toBe(false);
  });

  it("rejects host with embedded port colon", () => {
    expect(isValidHost("evil.com:9999")).toBe(false);
  });

  it("rejects empty string", () => {
    expect(isValidHost("")).toBe(false);
  });
});

// ---- cfx_getNative (mocked fetch, routed by URL) ----

const MOCK_CFX_DB = {
  CFX: {
    "0xFF7F66AB": {
      name: "GET_PLAYER_IDENTIFIER",
      hash: "0xFF7F66AB",
      apiset: "server",
      params: [{ name: "playerSrc", type: "char*" }, { name: "identiferIndex", type: "int" }],
      results: "char*",
    },
  },
};

const MOCK_RDR3_DB = {
  ANIMSCENE: {
    "0x1FCA98E33C1437B3": {
      name: "CREATE_ANIM_SCENE",
      params: [],
      return_type: "AnimScene",
    },
  },
};

function stubNatives(overrides: Record<string, unknown> = {}) {
  const routes: Record<string, unknown> = {
    [NATIVE_SOURCES.gta5]: MOCK_DB,
    [NATIVE_SOURCES.rdr3]: MOCK_RDR3_DB,
    [NATIVE_SOURCES.cfx]: MOCK_CFX_DB,
    ...overrides,
  };
  const fetchMock = vi.fn(async (url: string) => {
    const body = routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    return jsonResponse(body);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("cfx_getNative", () => {
  it("returns native data on happy path", async () => {
    stubNatives();

    const result = await getNativeHandler({ query: "GET_ENTITY_COORDS" });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain("GET_ENTITY_COORDS");
  });

  it("finds CFX natives (from natives_cfx.json) for gta5", async () => {
    stubNatives();

    const result = await getNativeHandler({ query: "GET_PLAYER_IDENTIFIER" });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain("0xFF7F66AB");
  });

  it("searches RDR3 natives plus CFX natives when game is rdr3", async () => {
    const fetchMock = stubNatives();

    const rdr = await getNativeHandler({ query: "CREATE_ANIM_SCENE", game: "rdr3" });
    const cfx = await getNativeHandler({ query: "GET_PLAYER_IDENTIFIER", game: "rdr3" });
    const gta = await getNativeHandler({ query: "GET_ENTITY_COORDS", game: "rdr3" });

    expect(rdr.isError).toBeUndefined();
    expect(rdr.content[0].text).toContain("0x1FCA98E33C1437B3");
    expect(cfx.isError).toBeUndefined();
    expect(gta.isError).toBe(true);
    const urls = fetchMock.mock.calls.map((c) => c[0]);
    expect(urls).toContain(NATIVE_SOURCES.rdr3);
    expect(urls).not.toContain(NATIVE_SOURCES.gta5);
  });

  it("does not return RDR3 natives for gta5", async () => {
    stubNatives();

    const result = await getNativeHandler({ query: "CREATE_ANIM_SCENE" });

    expect(result.isError).toBe(true);
  });

  it("caches each game's database separately", async () => {
    const fetchMock = stubNatives();

    await getNativeHandler({ query: "GET_ENTITY_COORDS" });
    await getNativeHandler({ query: "SET_ENTITY_COORDS" });
    expect(fetchMock).toHaveBeenCalledTimes(2); // gta5 + cfx, once

    await getNativeHandler({ query: "CREATE_ANIM_SCENE", game: "rdr3" });
    expect(fetchMock).toHaveBeenCalledTimes(4); // rdr3 + cfx
  });

  it("returns error response when native is not found", async () => {
    stubNatives();

    const result = await getNativeHandler({ query: "TOTALLY_UNKNOWN_NATIVE" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("No gta5 native found");
  });

  it("returns error response when fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("Network error")),
    );

    const result = await getNativeHandler({ query: "GET_ENTITY_COORDS" });

    expect(result.isError).toBe(true);
  });

  it("returns error response when a database returns non-OK HTTP", async () => {
    stubNatives({ [NATIVE_SOURCES.cfx]: undefined });

    const result = await getNativeHandler({ query: "GET_ENTITY_COORDS" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
  });
});

// ---- cfx_queryServer validation and failure tests ----

describe("cfx_queryServer", () => {
  it("rejects host with URL scheme", async () => {
    const result = await queryServerHandler({
      host: "http://evil.com",
      port: 30120,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid host");
  });

  it("rejects host with path component", async () => {
    const result = await queryServerHandler({
      host: "evil.com/info.json",
      port: 30120,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid host");
  });

  it("returns graceful error when server is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    );

    const result = await queryServerHandler({
      host: "127.0.0.1",
      port: 30120,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Could not reach server");
  });

  // Shapes match what FXServer serves (checked against live servers):
  // /info.json has no name, map or game type; /dynamic.json does.
  const INFO_JSON = {
    enforceSteamAuth: false,
    enhancedHostSupport: true,
    icon: "iVBORw0KGgo=",
    resources: ["spawnmanager", "mapmanager"],
    server: "FXServer-master SERVER v1.0.0.38386 linux",
    vars: {
      sv_projectName: "^1Test ^7Server",
      sv_projectDesc: "A test server",
      sv_maxClients: "48",
      locale: "en-US",
      tags: "roleplay",
    },
    version: 1234567,
  };
  const DYNAMIC_JSON = {
    clients: 2,
    gametype: "Freeroam",
    hostname: "^2Test Server | Discord",
    iv: "123",
    mapname: "Los Santos",
    sv_maxclients: "48",
  };
  const PLAYERS_JSON = [
    { endpoint: "127.0.0.1", id: 1, identifiers: ["license:abc"], name: "Player1", ping: 45 },
    { endpoint: "127.0.0.1", id: 2, identifiers: ["license:def"], name: "Player2", ping: 60 },
  ];

  function stubServer(routes: Record<string, unknown>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        if (!(path in routes)) return new Response("not found", { status: 404 });
        return jsonResponse(routes[path]);
      }),
    );
  }

  it("returns name, map, game type and counts from real endpoint shapes", async () => {
    stubServer({
      "/info.json": INFO_JSON,
      "/dynamic.json": DYNAMIC_JSON,
      "/players.json": PLAYERS_JSON,
    });

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(result.isError).toBeUndefined();
    const out = JSON.parse(result.content[0].text);
    expect(out.name).toBe("Test Server");
    expect(out.hostname).toBe("Test Server | Discord");
    expect(out.description).toBe("A test server");
    expect(out.mapname).toBe("Los Santos");
    expect(out.gametype).toBe("Freeroam");
    expect(out.player_count).toBe(2);
    expect(out.max_players).toBe(48);
    expect(out.server_version).toContain("FXServer");
    expect(out.resources).toEqual(["spawnmanager", "mapmanager"]);
  });

  it("returns only id, name and ping for each player", async () => {
    stubServer({
      "/info.json": INFO_JSON,
      "/dynamic.json": DYNAMIC_JSON,
      "/players.json": PLAYERS_JSON,
    });

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });
    const out = JSON.parse(result.content[0].text);

    expect(out.players).toEqual([
      { id: 1, name: "Player1", ping: 45 },
      { id: 2, name: "Player2", ping: 60 },
    ]);
    expect(result.content[0].text).not.toContain("license:");
    expect(out.players_truncated).toBe(false);
  });

  it("caps the player list at 100 and reports truncation", async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ id: i, name: `P${i}`, ping: 1 }));
    stubServer({
      "/info.json": INFO_JSON,
      "/dynamic.json": { ...DYNAMIC_JSON, clients: 150 },
      "/players.json": many,
    });

    const out = JSON.parse(
      (await queryServerHandler({ host: "127.0.0.1", port: 30120 })).content[0].text,
    );

    expect(out.players).toHaveLength(100);
    expect(out.players_truncated).toBe(true);
    expect(out.player_count).toBe(150);
  });

  it("falls back to dynamic hostname and player list length without vars or counts", async () => {
    stubServer({
      "/info.json": { ...INFO_JSON, vars: {} },
      "/dynamic.json": { hostname: "Only Hostname" },
      "/players.json": PLAYERS_JSON,
    });

    const out = JSON.parse(
      (await queryServerHandler({ host: "127.0.0.1", port: 30120 })).content[0].text,
    );

    expect(out.name).toBe("Only Hostname");
    expect(out.player_count).toBe(2);
    expect(out.max_players).toBeUndefined();
  });

  it("still succeeds when /dynamic.json is not served", async () => {
    stubServer({ "/info.json": INFO_JSON, "/players.json": PLAYERS_JSON });

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });
    const out = JSON.parse(result.content[0].text);

    expect(result.isError).toBeUndefined();
    expect(out.name).toBe("Test Server");
    expect(out.max_players).toBe(48);
    expect(out.player_count).toBe(2);
  });
});

// ---- cfx_searchReleases happy-path test (mocked fetch) ----

describe("cfx_searchReleases", () => {
  it("returns topics on happy path", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        jsonResponse({
          topics: [
            {
              id: 1234,
              title: "ESX Framework",
              slug: "esx-framework",
              created_at: "2022-01-01T00:00:00.000Z",
              reply_count: 500,
              tags: ["esx", "framework"],
              category_id: 7,
            },
          ],
          // Real search.json shape: authors come from the matching posts.
          posts: [{ id: 1, topic_id: 1234, post_number: 1, username: "esx-dev" }],
        }),
      ),
    );

    const result = await searchReleasesHandler({ query: "esx", limit: 10 });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain("ESX Framework");
    expect(result.content[0].text).toContain("forum.cfx.re");
    expect(JSON.parse(result.content[0].text)[0].author).toBe("esx-dev");
  });

  it("returns message when no results found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        jsonResponse({ topics: [] }),
      ),
    );

    const result = await searchReleasesHandler({
      query: "xyznonexistentquery",
      limit: 10,
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain("No releases found");
  });

  it("returns error response when API is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("unavailable", { status: 503 })),
    );

    const result = await searchReleasesHandler({ query: "esx", limit: 5 });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("503");
  });
});
