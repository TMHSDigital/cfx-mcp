import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  API_SETS,
  GAMES,
  descriptionSummary,
  errorResponse,
  fetchNativesDb,
  findNatives,
  nativeDescription,
  nativeCallName,
  nativeNamespaces,
  nativeSignature,
  textResult,
  toolHandler,
  type ApiSet,
  type Game,
} from "../utils/cfx-api.js";

const MAX_LIMIT = 50;

const inputSchema = {
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Keywords describing what the native does, e.g. 'teleport player', 'vehicle colour', 'draw text'. Every word must appear in the native's name, description or parameters. Leave out to list a namespace (with namespace) or the namespaces (without).",
    ),
  game: z
    .enum(GAMES)
    .default("gta5")
    .describe("gta5 (FiveM, default) or rdr3 (RedM). CitizenFX natives are included for both."),
  namespace: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Only search this namespace, e.g. VEHICLE, PED, ENTITY or CFX (case-insensitive)."),
  apiset: z
    .enum(API_SETS)
    .optional()
    .describe(
      "Only natives callable from client, server or shared code. Game natives count as client.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(20)
    .describe(`Number of results to return (default 20, max ${MAX_LIMIT}).`),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("Skip this many results, to page through long lists (use next_offset from the previous call)."),
};

interface SearchNativesArgs {
  query?: string;
  game?: Game;
  namespace?: string;
  apiset?: ApiSet;
  limit?: number;
  offset?: number;
}

export const searchNativesHandler = toolHandler(
  async ({ query, game = "gta5", namespace, apiset, limit = 20, offset = 0 }: SearchNativesArgs) => {
    const db = await fetchNativesDb(game);
    const namespaces = nativeNamespaces(db);

    // No query and no namespace: say what namespaces there are.
    if (query === undefined && namespace === undefined) {
      return textResult({
        game,
        total_namespaces: Object.keys(namespaces).length,
        namespaces,
        hint: "Pass a namespace to list its natives, or a query to search by keyword.",
      });
    }

    if (namespace !== undefined) {
      const known = Object.keys(namespaces);
      if (!known.some((ns) => ns.toUpperCase() === namespace.toUpperCase())) {
        return errorResponse(
          new Error(
            `Unknown ${game} namespace "${namespace}". Valid namespaces: ${known.join(", ")}.`,
          ),
        );
      }
    }

    const found = findNatives(db, { query, namespace, apiset, offset, limit });
    const end = offset + found.results.length;
    return textResult({
      ...(query !== undefined ? { query } : {}),
      game,
      ...(namespace !== undefined ? { namespace: namespace.toUpperCase() } : {}),
      ...(apiset !== undefined ? { apiset } : {}),
      total_matches: found.total,
      offset,
      shown: found.results.length,
      ...(end < found.total ? { next_offset: end } : {}),
      results: found.results.map((entry) => ({
        name: entry.name ?? null,
        call: nativeCallName(entry),
        hash: entry.hash,
        namespace: entry.ns,
        apiset: entry.apiset ?? "client",
        signature: nativeSignature(entry),
        summary: descriptionSummary(nativeDescription(entry)),
      })),
      ...(found.total === 0 && query !== undefined
        ? { hint: "Try fewer or broader words, or cfx_getNative for a partial name." }
        : query !== undefined && end < found.total
          ? { hint: "Add words or a namespace/apiset filter to narrow the results, or page with next_offset." }
          : {}),
    });
  },
  "cfx_searchNatives",
);

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_searchNatives",
    {
      title: "Search or list FiveM/RedM natives",
      description:
        "Find FiveM (GTA V) or RedM (RDR3) natives by what they do: keywords are matched against native names, descriptions and parameters, best matches first. Filter by namespace (VEHICLE, PED, CFX, ...) or by client/server/shared. Without a query, lists every native in a namespace by name, or (with no namespace either) lists the namespaces with their counts. Page with offset. Returns name, call name, hash, namespace, signature and a short summary; use cfx_getNative on a result for full details. No API key required.",
      inputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
    },
    searchNativesHandler,
  );
}
