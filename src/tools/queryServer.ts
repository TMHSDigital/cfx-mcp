import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isValidHost, errorResponse } from "../utils/cfx-api.js";

const FETCH_TIMEOUT_MS = 5_000;
const DEFAULT_PORT = 30120;
const JOIN_CODE_PATTERN = /^(?:(?:https:\/\/)?cfx\.re\/join\/)?([A-Za-z0-9]{6})$/;
const JOIN_CODE_LOOKUP_URL = "https://servers-frontend.fivem.net/api/servers/single";

const inputSchema = {
  host: z
    .string()
    .min(1)
    .describe(
      "Server IP address or hostname (e.g. 127.0.0.1 or play.example.com). Do not include a port or URL scheme here.",
    )
    .optional(),
  port: z.number().int().min(1).max(65535).default(DEFAULT_PORT).describe("Server port for a direct host query."),
  joinCode: z
    .string()
    .describe("Six-character FiveM join code or cfx.re/join/<code> URL. Supply either host or joinCode.")
    .optional(),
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

async function resolveJoinCode(code: string): Promise<{ host: string; port: number }> {
  const response = await fetchWithTimeout(`${JOIN_CODE_LOOKUP_URL}/${code}`);
  const body = response.status === 404 ? "" : await response.text().catch((error: unknown) => {
    if (response.ok) throw error;
    return "";
  });

  if (response.status === 404 || body.trim() === "not found") {
    throw new Error(`Unknown join code "${code}".`);
  }
  if (!response.ok) {
    throw new Error(`Cfx.re returned HTTP ${response.status} while resolving join code "${code}".`);
  }

  let endpoints: unknown;
  try {
    const lookup = JSON.parse(body) as { Data?: { connectEndPoints?: unknown } } | null;
    endpoints = lookup?.Data?.connectEndPoints;
  } catch {
    throw new Error(`Cfx.re returned invalid JSON for join code "${code}".`);
  }

  const endpoint: unknown = Array.isArray(endpoints) ? endpoints[0] : undefined;
  const address = typeof endpoint === "string" ? /^(.+):(\d+)$/.exec(endpoint) : null;
  if (address) {
    const [, host, portText] = address;
    const port = Number(portText);
    if (isValidHost(host) && port >= 1 && port <= 65535) {
      return { host, port };
    }
  }
  throw new Error(`No usable connectEndPoints entry for join code "${code}". Expected a host and port.`);
}

export async function queryServerHandler({
  host,
  port = DEFAULT_PORT,
  joinCode,
}: {
  host?: string;
  port?: number;
  joinCode?: string;
}): Promise<{
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
}> {
  if (host !== undefined && joinCode !== undefined) {
    return errorResponse(new Error("Supply either host or joinCode. Both were provided."));
  }

  if (host === undefined) {
    if (joinCode === undefined) {
      return errorResponse(new Error("Supply either host or joinCode. One is required."));
    }

    const match = JOIN_CODE_PATTERN.exec(joinCode);
    if (!match) {
      return errorResponse(
        new Error("Invalid join code. Supply a six-character alphanumeric code or a cfx.re/join/<code> URL."),
      );
    }

    try {
      ({ host, port } = await resolveJoinCode(match[1].toLowerCase()));
    } catch (error) {
      return errorResponse(error);
    }
  } else if (!isValidHost(host)) {
    return errorResponse(
      new Error(
        `Invalid host "${host}". Supply a plain IP or hostname without a URL scheme or path.`,
      ),
    );
  }

  const baseUrl = `http://${host}:${port}`;

  const [infoSettled, playersSettled] = await Promise.allSettled([
    fetchWithTimeout(`${baseUrl}/info.json`),
    fetchWithTimeout(`${baseUrl}/players.json`),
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

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            name: info.serverName ?? info.name,
            description: info.description,
            mapname: info.mapname,
            gametype: info.gametype,
            server_version: info.server,
            player_count: Array.isArray(players) ? players.length : 0,
            players,
            resources: info.resources,
            vars: info.vars,
          },
          null,
          2,
        ),
      },
    ],
  };
}

export function register(server: McpServer): void {
  server.tool(
    "cfx_queryServer",
    "Inspect a live FiveM server by host or Cfx.re join code. Supply exactly one of host or joinCode. Returns server name, description, player list, resources, and build info from the server's public /info.json and /players.json. No API key required. Times out after 5 seconds per request.",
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
