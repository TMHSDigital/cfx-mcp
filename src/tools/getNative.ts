import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  fetchNativesDb,
  lookupNative,
  errorResponse,
  GAMES,
  type Game,
} from "../utils/cfx-api.js";

const inputSchema = {
  query: z
    .string()
    .min(1)
    .describe(
      "Native name in any form (GET_ENTITY_COORDS, GetEntityCoords), partial name (EntityCoords), or hex hash (0x3FEF770D40960D5A, or the Jenkins hash 0x1647F1CB). Partial matches return up to 20 results; a name that exists as both a client and a server native returns both.",
    ),
  game: z
    .enum(GAMES)
    .default("gta5")
    .describe(
      "Which game's natives to search: gta5 (FiveM, default) or rdr3 (RedM). CitizenFX natives (events, server-side, player identifiers) are included for both.",
    ),
};

export async function getNativeHandler({
  query,
  game = "gta5",
}: {
  query: string;
  game?: Game;
}): Promise<{
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
}> {
  try {
    const db = await fetchNativesDb(game);
    const result = lookupNative(db, query);

    if (result === null) {
      return errorResponse(
        new Error(`No ${game} native found matching "${query}".`),
      );
    }

    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  } catch (error) {
    return errorResponse(error);
  }
}

export function register(server: McpServer): void {
  server.tool(
    "cfx_getNative",
    "Look up a FiveM (GTA V) or RedM (RDR3) native function by exact name, partial name, or hex hash; set game to rdr3 for RedM. CitizenFX natives (events, server-side, player identifiers) are always included. Returns parameters, return type, description, and examples. The native databases are cached in memory for an hour. No API key required.",
    inputSchema,
    async (args) => {
      try {
        return await getNativeHandler(args);
      } catch (error) {
        return errorResponse(error);
      }
    },
  );
}
