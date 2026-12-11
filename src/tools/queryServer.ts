import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  isValidHost,
  errorResponse,
  networkErrorDetail,
  fetchLimited,
  parseJson,
  textResult,
  toolHandler,
  type ToolResult,
} from "../utils/cfx-api.js";

const FETCH_TIMEOUT_MS = 5_000;
// /players.json on a full 2048-slot server is well under 1 MB.
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

// Public Cfx.re server list (the API behind servers.fivem.net).
export const SERVER_LIST_URL = "https://frontend.cfx-services.net/api/servers/single/";
const SERVER_LIST_TIMEOUT_MS = 10_000;
// Includes the full player list; a 2048-player server is a few hundred KB.
const SERVER_LIST_MAX_BYTES = 10 * 1024 * 1024;

const inputSchema = {
  host: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Server IP address or hostname (e.g. 127.0.0.1 or play.example.com). Do not include a port or URL scheme here. Give either host or joinCode.",
    ),
  port: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(30120)
    .describe("Server port, used with host. Default 30120."),
  joinCode: z
    .string()
    .min(1)
    .optional()
    .describe(
      "cfx.re join code or link for a server on the public server list (e.g. abc123 or https://cfx.re/join/abc123). Give either host or joinCode.",
    ),
};

// The timeout covers the whole request, body included.
function fetchEndpoint(url: string) {
  return fetchLimited(url, {
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: MAX_RESPONSE_BYTES,
    // The queried server is untrusted: never let it redirect the request.
    followRedirects: false,
  });
}

async function queryServer({
  host,
  port = 30120,
  joinCode,
}: {
  host?: string;
  port?: number;
  joinCode?: string;
}): Promise<ToolResult> {
  if ((host === undefined) === (joinCode === undefined)) {
    return errorResponse(
      new Error("Give either host (with an optional port) or joinCode, not both."),
    );
  }
  if (joinCode !== undefined) return queryByJoinCode(joinCode);
  return queryByHost(host as string, port);
}

export const queryServerHandler = toolHandler(queryServer, "cfx_queryServer");

async function queryByHost(host: string, port: number): Promise<ToolResult> {
  if (!isValidHost(host)) {
    return errorResponse(
      new Error(
        `Invalid host "${host}". Supply a plain IP or hostname without a URL scheme or path.`,
      ),
    );
  }

  const baseUrl = `http://${host}:${port}`;

  const [infoSettled, playersSettled, dynamicSettled] = await Promise.allSettled([
    fetchEndpoint(`${baseUrl}/info.json`),
    fetchEndpoint(`${baseUrl}/players.json`),
    fetchEndpoint(`${baseUrl}/dynamic.json`),
  ]);

  if (infoSettled.status === "rejected") {
    const reason = infoSettled.reason;
    // Timeouts and oversize responses already carry a clear message.
    if (reason instanceof Error && /timed out|larger than|redirect/.test(reason.message)) {
      return errorResponse(reason);
    }
    return errorResponse(
      new Error(
        `Could not reach server at ${host}:${port}${formatDetail(networkErrorDetail(reason))}. The server may be offline, unreachable, or the port may be firewalled.`,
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

  const info = tryParseJson(infoRes);
  if (!isRecord(info)) {
    return errorResponse(
      new Error(
        `Server at ${host}:${port} returned an unexpected /info.json (not a JSON object).`,
      ),
    );
  }

  // The player list is best effort, like /dynamic.json below.
  let players: unknown = [];
  if (playersSettled.status === "fulfilled" && playersSettled.value.ok) {
    players = tryParseJson(playersSettled.value) ?? [];
  }

  // /dynamic.json carries hostname, map, game type and client counts.
  // Best effort: older or locked-down servers may not serve it.
  let dynamic: Record<string, unknown> = {};
  if (dynamicSettled.status === "fulfilled" && dynamicSettled.value.ok) {
    const parsed = tryParseJson(dynamicSettled.value);
    if (isRecord(parsed)) dynamic = parsed;
  }

  return textResult(summarizeServer(info, dynamic, players));
}

// Accepts "abc123", "cfx.re/join/abc123" or "https://cfx.re/join/abc123".
export function parseJoinCode(input: string): string | null {
  const match = /^(?:(?:https?:\/\/)?cfx\.re\/join\/)?([a-z0-9]{6})\/?$/i.exec(
    input.trim(),
  );
  return match ? match[1].toLowerCase() : null;
}

async function queryByJoinCode(input: string): Promise<ToolResult> {
  const code = parseJoinCode(input);
  if (code === null) {
    return errorResponse(
      new Error(
        `Invalid join code "${input}". Use the 6-character code or a cfx.re/join/<code> link.`,
      ),
    );
  }

  const res = await fetchLimited(`${SERVER_LIST_URL}${code}`, {
    timeoutMs: SERVER_LIST_TIMEOUT_MS,
    maxBytes: SERVER_LIST_MAX_BYTES,
    headers: { Accept: "application/json" },
  });
  if (res.status === 404) {
    return errorResponse(
      new Error(
        `No server on the Cfx.re server list has join code "${code}". It may be offline or delisted.`,
      ),
    );
  }
  if (!res.ok) {
    return errorResponse(
      new Error(`Cfx.re server list returned HTTP ${res.status} for join code "${code}".`),
    );
  }

  const body = parseJson(res);
  const data = isRecord(body) && isRecord(body.Data) ? body.Data : null;
  if (data === null) {
    return errorResponse(
      new Error(`Cfx.re server list returned no data for join code "${code}".`),
    );
  }

  // The list entry combines what /info.json and /dynamic.json serve. Its
  // connect endpoints are left out: many servers hide their address.
  const info = { server: data.server, resources: data.resources, vars: data.vars };
  const dynamic = {
    hostname: data.hostname,
    mapname: data.mapname,
    gametype: data.gametype,
    clients: data.clients,
    sv_maxclients: data.sv_maxclients ?? data.svMaxclients,
  };

  return textResult({
    join_code: code,
    ...summarizeServer(info, dynamic, data.players),
    last_seen: data.lastSeen,
  });
}

function summarizeServer(
  info: Record<string, unknown>,
  dynamic: Record<string, unknown>,
  playersInput: unknown,
): Record<string, unknown> {
  const players = Array.isArray(playersInput) ? playersInput : [];
  const vars = isRecord(info.vars) ? info.vars : {};

  const resources = Array.isArray(info.resources) ? info.resources : [];
  const varEntries = Object.entries(vars);

  // Everything below comes from the server, so each field is bounded: the
  // result goes straight into the agent's context.
  return {
    name: clip(stripColorCodes(vars.sv_projectName ?? dynamic.hostname)),
    hostname: clip(stripColorCodes(dynamic.hostname)),
    description: clip(stripColorCodes(vars.sv_projectDesc)),
    mapname: scalar(dynamic.mapname),
    gametype: scalar(dynamic.gametype),
    server_version: scalar(info.server),
    player_count: toNumber(dynamic.clients) ?? players.length,
    max_players: toNumber(dynamic.sv_maxclients ?? vars.sv_maxClients),
    players: players.slice(0, MAX_PLAYERS_LISTED).map(summarizePlayer),
    players_truncated: players.length > MAX_PLAYERS_LISTED,
    resources: resources.slice(0, MAX_RESOURCES_LISTED).map(scalar),
    resources_truncated: resources.length > MAX_RESOURCES_LISTED,
    vars: Object.fromEntries(
      varEntries
        .slice(0, MAX_VARS_LISTED)
        .map(([key, value]) => [clip(key), scalar(value)])
        .filter(([, value]) => value !== undefined),
    ),
    vars_truncated: varEntries.length > MAX_VARS_LISTED,
  };
}

// Real servers stay well inside these: a few hundred resources, a few dozen
// short vars.
const MAX_RESOURCES_LISTED = 500;
const MAX_VARS_LISTED = 100;
const MAX_TEXT_LENGTH = 500;

function clip<T>(value: T): T | string {
  return typeof value === "string" && value.length > MAX_TEXT_LENGTH
    ? `${value.slice(0, MAX_TEXT_LENGTH)}...`
    : value;
}

// Strings (clipped), numbers and booleans; anything else is dropped.
function scalar(value: unknown): string | number | boolean | undefined {
  if (typeof value === "string") return clip(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  return undefined;
}

function tryParseJson(body: Parameters<typeof parseJson>[0]): unknown {
  try {
    return parseJson(body);
  } catch {
    return undefined;
  }
}

const MAX_PLAYERS_LISTED = 100;

function formatDetail(detail: string | undefined): string {
  return detail === undefined ? "" : ` (${detail})`;
}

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

// Keep only what describes the player in game. Player lists also carry
// account identifiers and network endpoints, which agents do not need.
function summarizePlayer(player: unknown): { id?: unknown; name?: unknown; ping?: unknown } {
  if (!isRecord(player)) return {};
  return { id: scalar(player.id), name: scalar(player.name), ping: scalar(player.ping) };
}

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_queryServer",
    {
      title: "Inspect a live FiveM server",
      description:
        "Inspect a live FiveM server by host and port (its public /info.json, /dynamic.json and /players.json) or by cfx.re join code (via the public Cfx.re server list). Returns server name, description, map, game type, player count and max players, a player list (id, name, ping; first 100), resources, and build info. No API key required. Times out after 5 seconds per endpoint (10 seconds for the server list).",
      inputSchema,
      // Read-only lookups against outside services; safe to repeat.
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
    },
    queryServerHandler,
  );
}
