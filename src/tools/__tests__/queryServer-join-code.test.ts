import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { queryServerHandler, register } from "../queryServer.js";

const SERVER_LOOKUP = {
  Data: {
    connectEndPoints: ["203.0.113.10:30120"],
    hostname: "FiveM Test Server",
    vars: { sv_projectName: "Test Project" },
    players: [],
    resources: ["mapmanager"],
    server: "FXServer v1.0.0",
  },
};

const SERVER_INFO = {
  serverName: "Live Test Server",
  description: "Public server info",
  mapname: "Los Santos",
  gametype: "Freeroam",
  server: "FXServer v1.0.1",
  resources: ["spawnmanager"],
  vars: { sv_projectName: "Live Test Project" },
};

const PLAYERS = [{ name: "Player1", id: 1, ping: 45 }];
const LOOKUP_URL = "https://servers-frontend.fivem.net/api/servers/single/abc123";
const SERVER_URL = "http://203.0.113.10:30120";
const fetchMock = vi.fn<typeof fetch>();

function mockServerResponses(): void {
  fetchMock
    .mockResolvedValueOnce(Response.json(SERVER_INFO))
    .mockResolvedValueOnce(Response.json(PLAYERS));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cfx_queryServer join codes", () => {
  it.each([
    "abc12",
    "abc1234",
    "abc-23",
    "abc123\n",
    "https://example.com/join/abc123",
    "http://cfx.re/join/abc123",
    "https://cfx.re/join/abc123?extra=1",
  ])("rejects invalid input %j without fetching", async (joinCode) => {
    const result = await queryServerHandler({ joinCode });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid join code");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts and normalizes an uppercase join URL through the registered tool", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(SERVER_LOOKUP));
    mockServerResponses();
    const server = new McpServer({ name: "cfx-mcp-test", version: "0.0.0" });
    const client = new Client({ name: "test-client", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    register(server);

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({
        name: "cfx_queryServer",
        arguments: { joinCode: "https://cfx.re/join/ABC123" },
      });

      expect(result.isError).toBeUndefined();
      expect(fetchMock).toHaveBeenNthCalledWith(1, LOOKUP_URL, expect.objectContaining({
        headers: { "User-Agent": "cfx-mcp/0.1.0" },
      }));
    } finally {
      await client.close();
      await server.close();
    }
  });

  it.each([404, 200])("reports an unknown join code when the lookup returns HTTP %i with 'not found'", async (status) => {
    fetchMock.mockResolvedValueOnce(new Response("not found", { status }));

    const result = await queryServerHandler({ joinCode: "cfx.re/join/abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown join code "abc123"');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports other unsuccessful lookup statuses", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Service unavailable", { status: 503 }));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 503");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("queries the resolved address and produces the same output as a direct host query", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(SERVER_LOOKUP));
    mockServerResponses();

    const result = await queryServerHandler({ joinCode: "abc123", port: 30121 });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      LOOKUP_URL,
      `${SERVER_URL}/info.json`,
      `${SERVER_URL}/players.json`,
    ]);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({
      name: SERVER_INFO.serverName,
      description: SERVER_INFO.description,
      mapname: SERVER_INFO.mapname,
      gametype: SERVER_INFO.gametype,
      server_version: SERVER_INFO.server,
      player_count: 1,
      players: PLAYERS,
      resources: SERVER_INFO.resources,
      vars: SERVER_INFO.vars,
    });

    mockServerResponses();
    expect(result).toEqual(await queryServerHandler({ host: "203.0.113.10", port: 30120 }));
  });

  it("rejects both address inputs without fetching", async () => {
    const result = await queryServerHandler({ host: "203.0.113.10", joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Both were provided");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires an address input without fetching", async () => {
    const result = await queryServerHandler({});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Supply either host or joinCode");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { endpoints: undefined },
    { endpoints: [] },
    { endpoints: "203.0.113.10:30120" },
    { endpoints: [null, "203.0.113.10:30120"] },
    { endpoints: ["203.0.113.10"] },
    { endpoints: ["http://203.0.113.10:30120"] },
    { endpoints: ["203.0.113.10:0"] },
    { endpoints: ["203.0.113.10:65536"] },
    { endpoints: ["203.0.113.10:30120.5"] },
  ])("rejects unusable connectEndPoints of $endpoints", async ({ endpoints }) => {
    fetchMock.mockResolvedValueOnce(Response.json({
      Data: { ...SERVER_LOOKUP.Data, connectEndPoints: endpoints },
    }));

    const result = await queryServerHandler({ joinCode: "abc123" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('No usable connectEndPoints entry for join code "abc123"');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
