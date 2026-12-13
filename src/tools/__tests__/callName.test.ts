import { describe, it, expect, vi, afterEach } from "vitest";
import { clearCache, nativeCallName, NATIVE_SOURCES, type NativesDb } from "../../utils/cfx-api.js";
import { getNativeHandler } from "../getNative.js";

afterEach(() => {
  vi.unstubAllGlobals();
  clearCache();
});

describe("nativeCallName", () => {
  // Expected values follow the CitizenFX code generators' rule, applied by hand.
  it.each([
    ["GET_ENTITY_COORDS", "GetEntityCoords"],
    ["_SET_VEHICLE_NEON_LIGHTS_COLOUR", "SetVehicleNeonLightsColour"],
    ["DRAW_DEBUG_TEXT_2D", "DrawDebugText_2d"],
    ["_0x1234ABCD", "N_0x1234abcd"],
    ["SET_PLAYER_ROUTING_BUCKET", "SetPlayerRoutingBucket"],
    ["TIMERA", "Timera"],
  ])("%s -> %s", (name, call) => {
    expect(nativeCallName({ name })).toBe(call);
  });

  it("uses the hash for a native with no name", () => {
    expect(nativeCallName({ hash: "0x0A1B2C3D4E5F6071" })).toBe("N_0x0a1b2c3d4e5f6071");
  });

  it("returns undefined with neither name nor hash", () => {
    expect(nativeCallName({})).toBeUndefined();
  });
});

const GAME_DB: NativesDb = {
  ENTITY: {
    "0x3FEF770D40960D5A": { name: "GET_ENTITY_COORDS", params: [{ name: "entity", type: "Entity" }], results: "Vector3" },
    "0x06843DA7060A026B": { name: "SET_ENTITY_COORDS", params: [], results: "void" },
  },
  GRAPHICS: {
    "0xABCDEF0123456789": { params: [], results: "void" },
  },
};

function stubDatabases() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url === NATIVE_SOURCES.gta5 ? GAME_DB : url === NATIVE_SOURCES.cfx ? {} : undefined;
      if (body === undefined) throw new Error(`unexpected fetch ${url}`);
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

const parse = (result: { content: Array<{ text: string }> }) => JSON.parse(result.content[0].text);

describe("cfx_getNative call names", () => {
  it("adds call to an exact match", async () => {
    stubDatabases();
    const out = parse(await getNativeHandler({ query: "GET_ENTITY_COORDS" }));
    expect(out).toMatchObject({ name: "GET_ENTITY_COORDS", call: "GetEntityCoords" });
  });

  it("adds call to partial matches", async () => {
    stubDatabases();
    const out = parse(await getNativeHandler({ query: "ENTITY_COORDS" }));
    expect(out.match).toBe("partial");
    expect(out.results.map((r: { call: string }) => r.call)).toEqual(["GetEntityCoords", "SetEntityCoords"]);
  });

  it("gives hash-only natives their N_0x call name", async () => {
    stubDatabases();
    const out = parse(await getNativeHandler({ query: "0xABCDEF0123456789" }));
    expect(out).toMatchObject({ hash: "0xABCDEF0123456789", call: "N_0xabcdef0123456789" });
  });
});
