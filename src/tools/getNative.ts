import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  fetchNativesDb,
  searchNatives,
  nativeSignature,
  nativeCallName,
  errorResponse,
  textResult,
  toolHandler,
  GAMES,
  type Game,
} from "../utils/cfx-api.js";

const inputSchema = {
  query: z
    .string()
    .trim()
    .min(1)
    .describe(
      "Native name in any form (GET_ENTITY_COORDS, GetEntityCoords), partial name (EntityCoords), or hex hash (0x3FEF770D40960D5A, or the Jenkins hash 0x1647F1CB). Partial matches return a compact list (name, hash, namespace, signature) of up to 20 with the total match count; a name that exists as both a client and a server native returns both.",
    ),
  game: z
    .enum(GAMES)
    .default("gta5")
    .describe(
      "Which game's natives to search: gta5 (FiveM, default) or rdr3 (RedM). CitizenFX natives (events, server-side, player identifiers) are included for both.",
    ),
};

export const getNativeHandler = toolHandler(
  async ({ query, game = "gta5" }: { query: string; game?: Game }) => {
    const db = await fetchNativesDb(game);
    const search = searchNatives(db, query);

    if (search.match === "none") {
      return errorResponse(
        new Error(`No ${game} native found matching "${query}".`),
      );
    }

    // Exact matches: full details. Partial matches: a compact list the agent
    // can pick from, since 20 full entries (with examples) are very large.
    // Both carry `call`, the name scripts use (GetEntityCoords).
    const exact = search.results.map((entry) => ({ ...entry, call: nativeCallName(entry) }));
    const result =
      search.match === "exact"
        ? exact.length === 1
          ? exact[0]
          : exact
        : {
            match: "partial",
            total_matches: search.total,
            shown: search.results.length,
            results: search.results.map((entry) => ({
              name: entry.name,
              call: nativeCallName(entry),
              hash: entry.hash,
              namespace: entry.ns,
              apiset: entry.apiset,
              signature: nativeSignature(entry),
            })),
            hint: "Look up an exact name or hash to get parameters, description and examples.",
          };

    return textResult(result);
  },
  "cfx_getNative",
);

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_getNative",
    {
      title: "Look up a FiveM/RedM native",
      description:
        "Look up a FiveM (GTA V) or RedM (RDR3) native function by exact name, partial name, or hex hash; set game to rdr3 for RedM. CitizenFX natives (events, server-side, player identifiers) are always included. Returns parameters, return type, description, and examples. The native databases are cached in memory for an hour. No API key required.",
      inputSchema,
      // Read-only lookups against outside services; safe to repeat.
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
    },
    getNativeHandler,
  );
}
