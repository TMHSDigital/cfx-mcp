import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isValidHost, errorResponse } from "../utils/cfx-api.js";

const FETCH_TIMEOUT_MS = 5_000;

const inputSchema = {
  host: z
    .string()
    .min(1)
    .describe(
      "Server IP address or hostname (e.g. 127.0.0.1 or play.example.com). Do not include a port or URL scheme here.",
    ),
  port: z.number().int().min(1).max(65535).default(30120),
};

async function fetchWithTimeout(
  url: string,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "cfx-mcp/0.1.0" },
    });
  } finally {
    clearTimeout(id);
  }
}

export async function queryServerHandler({
  host,
  port,
}: {
  host: string;
  port: number;
}): Promise<{
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
}> {
  if (!isValidHost(host)) {
    return errorResponse(
      new Error(
        `Invalid host "${host}". Supply a plain IP or hostname without a URL scheme or path.`,
      ),
    );
  }

  const baseUrl = `http://${host}:${port}`;

  const [infoSettled, playersSettled, dynamicSettled] = await Promise.allSettled([
    fetchWithTimeout(`${baseUrl}/info.json`),
    fetchWithTimeout(`${baseUrl}/players.json`),
    fetchWithTimeout(`${baseUrl}/dynamic.json`),
  ]);

  if (infoSettled.status === "rejected") {
    return errorResponse(
      new Error(
        `Could not reach server at ${host}:${port}. The server may be offline, unreachable, or the port may be firewalled.`,
      ),
    );
  }

  const infoRes = infoSettled.value;
  if (!infoRes.ok) {
    return errorResponse(
      new Error(
        `Server at ${host}:${port} returned HTTP ${infoRes.status} on /info.json.`,
      ),
    );
  }

  const info = (await infoRes.json()) as Record<string, unknown>;

  let players: unknown[] = [];
  if (playersSettled.status === "fulfilled" && playersSettled.value.ok) {
    players = (await playersSettled.value.json()) as unknown[];
  }
  if (!Array.isArray(players)) players = [];

  // /dynamic.json carries hostname, map, game type and client counts.
  // Best effort: older or locked-down servers may not serve it.
  let dynamic: Record<string, unknown> = {};
  if (dynamicSettled.status === "fulfilled" && dynamicSettled.value.ok) {
    const parsed = (await dynamicSettled.value.json()) as unknown;
    if (isRecord(parsed)) dynamic = parsed;
  }

  const vars = isRecord(info.vars) ? info.vars : {};
  const name = stripColorCodes(vars.sv_projectName ?? dynamic.hostname);
  const description = stripColorCodes(vars.sv_projectDesc);
  const maxPlayers = toNumber(dynamic.sv_maxclients ?? vars.sv_maxClients);
  const playerCount = toNumber(dynamic.clients) ?? players.length;

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            name,
            hostname: stripColorCodes(dynamic.hostname),
            description,
            mapname: dynamic.mapname,
            gametype: dynamic.gametype,
            server_version: info.server,
            player_count: playerCount,
            max_players: maxPlayers,
            players: players.slice(0, MAX_PLAYERS_LISTED).map(summarizePlayer),
            players_truncated: players.length > MAX_PLAYERS_LISTED,
            resources: info.resources,
            vars,
          },
          null,
          2,
        ),
      },
    ],
  };
}

const MAX_PLAYERS_LISTED = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// FiveM names use ^0-^9 for colors; drop them so the text reads cleanly.
function stripColorCodes(value: unknown): string | undefined {
  return typeof value === "string" ? value.replace(/\^[0-9]/g, "").trim() : undefined;
}

function toNumber(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

// Keep only what describes the player in game. /players.json also carries
// account identifiers and network endpoints, which agents do not need.
function summarizePlayer(player: unknown): { id?: unknown; name?: unknown; ping?: unknown } {
  if (!isRecord(player)) return {};
  return { id: player.id, name: player.name, ping: player.ping };
}

export function register(server: McpServer): void {
  server.tool(
    "cfx_queryServer",
    "Inspect a live FiveM server's public endpoints. Returns server name, description, map, game type, player count and max players, a player list (id, name, ping; first 100), resources, and build info from the server's public /info.json, /dynamic.json and /players.json. No API key required. Times out after 5 seconds per endpoint.",
    inputSchema,
    async (args) => {
      try {
        return await queryServerHandler(args);
      } catch (error) {
        return errorResponse(error);
      }
    },
  );
}
