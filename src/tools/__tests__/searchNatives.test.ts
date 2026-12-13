import { describe, it, expect, vi, afterEach } from "vitest";
import {
  clearCache,
  descriptionSummary,
  findNatives,
  nativeNamespaces,
  NATIVE_SOURCES,
  type NativesDb,
} from "../../utils/cfx-api.js";
import { searchNativesHandler } from "../searchNatives.js";

// Shapes follow the real files: game natives have no apiset, CFX natives do,
// RDR3 natives carry their description in `comment`.
const GAME_DB: NativesDb = {
  ENTITY: {
    "0x06843DA7060A026B": {
      name: "SET_ENTITY_COORDS",
      params: [
        { name: "entity", type: "Entity" },
        { name: "xPos", type: "float" },
      ],
      results: "void",
      description: "Sets the coordinates (world position) for a specified entity, teleporting it.",
    },
    "0x3FEF770D40960D5A": {
      name: "GET_ENTITY_COORDS",
      params: [{ name: "entity", type: "Entity" }],
      results: "Vector3",
      description: "Gets the current coordinates for a specified entity.",
    },
  },
  VEHICLE: {
    "0x4F1D4BE3A7F24601": {
      name: "SET_VEHICLE_COLOURS",
      params: [
        { name: "vehicle", type: "Vehicle" },
        { name: "colorPrimary", type: "int" },
      ],
      results: "void",
      description: "```\ncolorPrimary and colorSecondary are the paint indexes\n```\nChanges the paint of a vehicle.",
    },
    "0xABCDEF0123456789": {
      params: [{ name: "vehicle", type: "Vehicle" }],
      results: "void",
      description: "Unnamed native that teleports a vehicle.",
    },
  },
};

const CFX_DB: NativesDb = {
  CFX: {
    "0x2B9D4F50": {
      name: "SET_PLAYER_ROUTING_BUCKET",
      apiset: "server",
      params: [{ name: "playerSrc", type: "char*" }],
      results: "void",
      description: "Sets the routing bucket for the specified player, teleporting nobody.",
    },
    "0x8AC7AE9": {
      name: "GET_PLAYER_NAME",
      apiset: "shared",
      params: [{ name: "playerSrc", type: "char*" }],
      results: "char*",
      description: "Returns the player's name.",
    },
  },
};

const RDR3_DB: NativesDb = {
  ENTITY: {
    "0x203BEFFDBE12E96A": {
      name: "SET_ENTITY_COORDS_AND_HEADING",
      params: [{ name: "entity", type: "Entity" }],
      return_type: "void",
      comment: "Teleports an entity and sets its heading in one call.",
    },
  },
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function stubDatabases(gameDb: NativesDb, game: "gta5" | "rdr3" = "gta5") {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === NATIVE_SOURCES[game]) return jsonResponse(gameDb);
    if (url === NATIVE_SOURCES.cfx) return jsonResponse(CFX_DB);
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function parse(result: { content: Array<{ text: string }> }) {
  return JSON.parse(result.content[0].text);
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearCache();
});

const DB: NativesDb = { ...GAME_DB, ...CFX_DB };

describe("findNatives", () => {
  it("finds natives by words that appear only in the description", () => {
    const { results } = findNatives(DB, { query: "teleport" });
    // Named natives before hash-only ones on equal scores.
    expect(results.map((r) => r.name ?? r.hash)).toEqual([
      "SET_ENTITY_COORDS",
      "SET_PLAYER_ROUTING_BUCKET",
      "0xABCDEF0123456789",
    ]);
  });

  it("requires every word of the query", () => {
    const { results } = findNatives(DB, { query: "teleport vehicle" });
    expect(results.map((r) => r.hash)).toEqual(["0xABCDEF0123456789"]);
  });

  it("ranks name matches above parameter and description matches", () => {
    const { results } = findNatives(DB, { query: "coords entity" });
    expect(results[0].name).toBe("GET_ENTITY_COORDS");
    expect(results.map((r) => r.name)).toContain("SET_ENTITY_COORDS");
  });

  it("ranks a whole word of the name above part of a word", () => {
    const db: NativesDb = {
      GRAPHICS: {
        "0x1": { name: "DRAW_TEXTURED_POLY", description: "Draws a polygon." },
        "0x2": { name: "DRAW_TEXT", description: "Draws text." },
      },
    };
    expect(findNatives(db, { query: "draw text" }).results.map((r) => r.name)).toEqual([
      "DRAW_TEXT",
      "DRAW_TEXTURED_POLY",
    ]);
  });

  it("puts documented natives before undocumented ones with the same score", () => {
    const db: NativesDb = {
      PLAYER: {
        "0x1": { name: "_UPDATE_PLAYER_TELEPORT" },
        "0x2": { name: "START_PLAYER_TELEPORT", description: "Teleports the player." },
      },
    };
    expect(findNatives(db, { query: "player teleport" }).results.map((r) => r.name)).toEqual([
      "START_PLAYER_TELEPORT",
      "_UPDATE_PLAYER_TELEPORT",
    ]);
  });

  it("matches names written in PascalCase or with underscores", () => {
    expect(findNatives(DB, { query: "VehicleColours" }).results[0].name).toBe("SET_VEHICLE_COLOURS");
    expect(findNatives(DB, { query: "vehicle_colours" }).results[0].name).toBe("SET_VEHICLE_COLOURS");
  });

  it("ignores stop words unless the query has nothing else", () => {
    expect(findNatives(DB, { query: "change the paint of a vehicle" }).results[0].name).toBe(
      "SET_VEHICLE_COLOURS",
    );
    expect(findNatives(DB, { query: "the" }).total).toBeGreaterThan(0);
  });

  it("filters by namespace, case-insensitively", () => {
    const { results } = findNatives(DB, { query: "teleport", namespace: "vehicle" });
    expect(results.map((r) => r.hash)).toEqual(["0xABCDEF0123456789"]);
  });

  it("filters by apiset, counting game natives as client", () => {
    expect(findNatives(DB, { query: "player", apiset: "server" }).results.map((r) => r.name)).toEqual([
      "SET_PLAYER_ROUTING_BUCKET",
    ]);
    expect(findNatives(DB, { query: "player", apiset: "shared" }).results.map((r) => r.name)).toEqual([
      "GET_PLAYER_NAME",
    ]);
    expect(findNatives(DB, { query: "teleport", apiset: "client" }).results.map((r) => r.name ?? r.hash)).toEqual([
      "SET_ENTITY_COORDS",
      "0xABCDEF0123456789",
    ]);
  });

  it("searches the RDR3 comment field", () => {
    const { results } = findNatives(RDR3_DB, { query: "heading teleports" });
    expect(results.map((r) => r.name)).toEqual(["SET_ENTITY_COORDS_AND_HEADING"]);
  });

  it("caps the results but reports the total", () => {
    const found = findNatives(DB, { query: "teleport", limit: 1 });
    expect(found.total).toBe(3);
    expect(found.results).toHaveLength(1);
  });

  it("returns nothing for a query with no usable words", () => {
    expect(findNatives(DB, { query: "___ !!" })).toEqual({ total: 0, results: [] });
  });
});

describe("findNatives without a query (listing, #90)", () => {
  it("lists a namespace by name, ignoring leading underscores", () => {
    const db: NativesDb = {
      VEHICLE: {
        "0x3": { name: "SET_VEHICLE_COLOURS" },
        "0x1": { name: "_GET_VEHICLE_NEON" },
        "0x2": { name: "CREATE_VEHICLE", description: "Creates a vehicle." },
      },
      PED: { "0x4": { name: "CREATE_PED" } },
    };
    expect(findNatives(db, { namespace: "vehicle" }).results.map((r) => r.name)).toEqual([
      "CREATE_VEHICLE",
      "_GET_VEHICLE_NEON",
      "SET_VEHICLE_COLOURS",
    ]);
  });

  it("pages with offset and limit, keeping the total", () => {
    const found = findNatives(DB, { namespace: "ENTITY", offset: 1, limit: 1 });
    expect(found.total).toBe(2);
    expect(found.results.map((r) => r.name)).toEqual(["SET_ENTITY_COORDS"]);
  });

  it("applies the apiset filter when listing", () => {
    expect(findNatives(DB, { namespace: "CFX", apiset: "server" }).results.map((r) => r.name)).toEqual([
      "SET_PLAYER_ROUTING_BUCKET",
    ]);
  });
});

describe("descriptionSummary", () => {
  it("drops code blocks and collapses whitespace", () => {
    expect(descriptionSummary("```\ncode\n```\nChanges   the\npaint.")).toBe("Changes the paint.");
  });

  it("reduces Markdown links to their text and drops escapes", () => {
    expect(descriptionSummary("Similar to [\\_DRAW_SPRITE](#\\_0xE7FFAE5EBF23D890), but **bold**.")).toBe(
      "Similar to _DRAW_SPRITE, but **bold**.",
    );
  });

  it("cuts long text at a word boundary", () => {
    const summary = descriptionSummary("word ".repeat(100), 30);
    expect(summary.endsWith("…")).toBe(true);
    expect(summary.length).toBeLessThanOrEqual(31);
    expect(summary).not.toMatch(/wor…$/);
  });
});

describe("nativeNamespaces", () => {
  it("counts natives per namespace, sorted", () => {
    expect(nativeNamespaces(DB)).toEqual({ CFX: 2, ENTITY: 2, VEHICLE: 2 });
  });
});

describe("cfx_searchNatives", () => {
  it("returns compact, ranked results with signatures and summaries", async () => {
    stubDatabases(GAME_DB);
    const out = parse(await searchNativesHandler({ query: "paint vehicle" }));

    expect(out).toMatchObject({ query: "paint vehicle", game: "gta5", total_matches: 1, shown: 1 });
    expect(out.results[0]).toEqual({
      name: "SET_VEHICLE_COLOURS",
      call: "SetVehicleColours",
      hash: "0x4F1D4BE3A7F24601",
      namespace: "VEHICLE",
      apiset: "client",
      signature: "void SET_VEHICLE_COLOURS(Vehicle vehicle, int colorPrimary)",
      summary: "Changes the paint of a vehicle.",
    });
  });

  it("returns an empty result with a hint when nothing matches", async () => {
    stubDatabases(GAME_DB);
    const result = await searchNativesHandler({ query: "submarine periscope" });
    const out = parse(result);

    expect(result).not.toHaveProperty("isError", true);
    expect(out).toMatchObject({ total_matches: 0, shown: 0, results: [] });
    expect(out.hint).toBeTruthy();
  });

  it("rejects an unknown namespace and lists the valid ones", async () => {
    stubDatabases(GAME_DB);
    const result = await searchNativesHandler({ query: "teleport", namespace: "BOATS" });

    expect(result).toHaveProperty("isError", true);
    expect(result.content[0].text).toContain("CFX, ENTITY, VEHICLE");
  });

  it("lists a namespace when there is no query, with paging", async () => {
    stubDatabases(GAME_DB);
    const first = parse(await searchNativesHandler({ namespace: "vehicle", limit: 1 }));

    expect(first).not.toHaveProperty("query");
    expect(first).toMatchObject({ namespace: "VEHICLE", total_matches: 2, offset: 0, shown: 1, next_offset: 1 });
    expect(first.results[0]).toMatchObject({ name: "SET_VEHICLE_COLOURS", call: "SetVehicleColours" });

    // Hash-only natives come after the named ones.
    const second = parse(await searchNativesHandler({ namespace: "vehicle", limit: 1, offset: 1 }));
    expect(second).toMatchObject({ offset: 1, shown: 1 });
    expect(second).not.toHaveProperty("next_offset");
    expect(second.results[0]).toMatchObject({ name: null, call: "N_0xabcdef0123456789" });
  });

  it("lists the namespaces with counts when given neither query nor namespace", async () => {
    stubDatabases(GAME_DB);
    const out = parse(await searchNativesHandler({}));
    expect(out).toMatchObject({
      game: "gta5",
      total_namespaces: 3,
      namespaces: { CFX: 2, ENTITY: 2, VEHICLE: 2 },
    });
  });

  it("pages search results too", async () => {
    stubDatabases(GAME_DB);
    const out = parse(await searchNativesHandler({ query: "teleport", limit: 2 }));
    expect(out).toMatchObject({ total_matches: 3, shown: 2, next_offset: 2 });
    const rest = parse(await searchNativesHandler({ query: "teleport", limit: 2, offset: 2 }));
    expect(rest).toMatchObject({ shown: 1, offset: 2 });
  });

  it("echoes filters and searches RedM natives", async () => {
    const fetchMock = stubDatabases(RDR3_DB, "rdr3");
    const out = parse(
      await searchNativesHandler({ query: "heading", game: "rdr3", namespace: "entity", apiset: "client" }),
    );

    expect(fetchMock).toHaveBeenCalledWith(NATIVE_SOURCES.rdr3, expect.anything());
    expect(out).toMatchObject({ game: "rdr3", namespace: "ENTITY", apiset: "client", total_matches: 1 });
    expect(out.results[0]).toMatchObject({
      name: "SET_ENTITY_COORDS_AND_HEADING",
      summary: "Teleports an entity and sets its heading in one call.",
    });
  });
});
