import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { textResult, toolHandler } from "../utils/cfx-api.js";
import { validateManifest } from "../utils/manifest.js";

// Manifests are a few KB; this only stops absurd input.
const MAX_MANIFEST_CHARS = 200_000;

const inputSchema = {
  content: z
    .string()
    .min(1)
    .max(MAX_MANIFEST_CHARS)
    .describe("The full text of the manifest (the contents of fxmanifest.lua), not a file path."),
  fileName: z
    .string()
    .trim()
    .min(1)
    .default("fxmanifest.lua")
    .describe(
      "The manifest's file name, default fxmanifest.lua. Pass __resource.lua for a legacy manifest so it is flagged.",
    ),
};

export const validateManifestHandler = toolHandler(
  async ({ content, fileName = "fxmanifest.lua" }: { content: string; fileName?: string }) =>
    textResult(validateManifest(content, fileName)),
  "cfx_validateManifest",
);

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_validateManifest",
    {
      title: "Check a resource manifest (fxmanifest.lua)",
      description:
        "Check the text of a FiveM/RedM resource manifest (fxmanifest.lua) before starting the resource: invalid or missing fx_version and game, missing rdr3_warning, misspelled directives (with suggestions), deprecated directives, a ui_page not listed in files, and more. Returns valid, errors, warnings (with line numbers) and a summary of the scripts, files and dependencies it declares. Works offline; pass the file's contents, not a path.",
      inputSchema,
      // Pure function of its input: no network or file access.
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    validateManifestHandler,
  );
}
