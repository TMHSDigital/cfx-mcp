import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { errorResponse, textResult, toolHandler } from "../utils/cfx-api.js";
import {
  RESOURCE_NAME,
  SCAFFOLD_GAMES,
  SCAFFOLD_LANGUAGES,
  SCAFFOLD_PARTS,
  scaffoldResource,
  type ScaffoldGame,
  type ScaffoldLanguage,
  type ScaffoldPart,
} from "../utils/scaffold.js";

const inputSchema = {
  name: z
    .string()
    .trim()
    .regex(RESOURCE_NAME, "Use 1-64 letters, digits, _ or -.")
    .describe("Resource folder name, e.g. my_garage. Letters, digits, _ and - only."),
  game: z
    .enum(SCAFFOLD_GAMES)
    .default("gta5")
    .describe("gta5 (FiveM, default), rdr3 (RedM) or common (CitizenFX APIs only, both games)."),
  language: z.enum(SCAFFOLD_LANGUAGES).default("lua").describe("Script language: lua (default) or js."),
  parts: z
    .array(z.enum(SCAFFOLD_PARTS))
    .min(1)
    .default(["client", "server"])
    .describe("Which parts to generate: client, server, shared (config) and nui (an HTML page). Default client and server."),
  description: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe("One-line description for the manifest."),
};

interface ScaffoldArgs {
  name: string;
  game?: ScaffoldGame;
  language?: ScaffoldLanguage;
  parts?: ScaffoldPart[];
  description?: string;
}

export const scaffoldResourceHandler = toolHandler(async (args: ScaffoldArgs) => {
  try {
    return textResult(scaffoldResource(args));
  } catch (error) {
    return errorResponse(error);
  }
}, "cfx_scaffoldResource");

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_scaffoldResource",
    {
      title: "Generate a new FiveM/RedM resource",
      description:
        "Generate the files for a new FiveM/RedM resource: a current fxmanifest.lua (cerulean, the right game, rdr3_warning for RedM), client and server scripts in Lua or JS with a working command and net event, an optional shared config and an optional NUI page. Returns the files as text (nothing is written to disk), a check of the generated manifest, and next steps. Works offline.",
      inputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    scaffoldResourceHandler,
  );
}
