import { describe, it, expect, vi, afterEach } from "vitest";
import { queryServerHandler } from "../queryServer.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubServer(info: unknown, dynamic: unknown = {}, players: unknown = []): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url.endsWith("/info.json")
        ? info
        : url.endsWith("/dynamic.json")
          ? dynamic
          : players;
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

async function query(): Promise<Record<string, unknown>> {
  const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });
  expect(result.isError).toBeUndefined();
  return JSON.parse(result.content[0].text);
}

describe("cfx_queryServer output limits", () => {
  it("keeps a hostile server's result small", async () => {
    const huge = "Z".repeat(1024 * 1024);
    stubServer(
      {
        server: huge,
        resources: Array.from({ length: 20_000 }, (_, i) => `res${i}`),
        vars: Object.fromEntries(
          Array.from({ length: 200 }, (_, i) => [`k${i}`, huge.slice(0, 10_000)]),
        ),
      },
      { hostname: huge, mapname: { nested: huge }, gametype: huge },
      [{ id: 1, name: huge, ping: 10 }],
    );

    const result = await queryServerHandler({ host: "127.0.0.1", port: 30120 });

    expect(result.content[0].text.length).toBeLessThan(150_000);
    const data = JSON.parse(result.content[0].text);
    expect(data.resources).toHaveLength(500);
    expect(data.resources_truncated).toBe(true);
    expect(Object.keys(data.vars)).toHaveLength(100);
    expect(data.vars_truncated).toBe(true);
    expect(data.mapname).toBeUndefined();
    expect(data.hostname.length).toBeLessThanOrEqual(503);
    expect(data.players[0].name.length).toBeLessThanOrEqual(503);
  });

  it("leaves a normal server's fields unchanged", async () => {
    const info = {
      server: "FXServer-master SERVER v1.0.0.38386 linux",
      resources: ["spawnmanager", "mapmanager"],
      vars: { sv_projectName: "My Server", sv_maxClients: "48", locale: "en-US" },
    };
    stubServer(info, { hostname: "My Server", mapname: "Los Santos", gametype: "RP" }, [
      { id: 1, name: "Player", ping: 30 },
    ]);

    const data = await query();

    expect(data.server_version).toBe(info.server);
    expect(data.resources).toEqual(info.resources);
    expect(data.resources_truncated).toBe(false);
    expect(data.vars).toEqual(info.vars);
    expect(data.vars_truncated).toBe(false);
    expect(data.mapname).toBe("Los Santos");
    expect(data.players).toEqual([{ id: 1, name: "Player", ping: 30 }]);
  });
});
