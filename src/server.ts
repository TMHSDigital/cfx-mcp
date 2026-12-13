import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { VERSION } from "./version.js";
import { register as registerGetNative } from "./tools/getNative.js";
import { register as registerQueryServer } from "./tools/queryServer.js";
import { register as registerSearchReleases } from "./tools/searchReleases.js";
import { register as registerSearchNatives } from "./tools/searchNatives.js";
import { register as registerValidateManifest } from "./tools/validateManifest.js";
import { register as registerGetDocsPage } from "./tools/getDocsPage.js";
import { register as registerScaffoldResource } from "./tools/scaffoldResource.js";

// Builds the server with every tool registered, without connecting a
// transport, so tests can attach an in-memory client.
export function createServer(): McpServer {
  const server = new McpServer({
    name: "cfx-mcp",
    version: VERSION,
  });

  registerGetNative(server);
  registerQueryServer(server);
  registerSearchReleases(server);
  registerSearchNatives(server);
  registerValidateManifest(server);
  registerGetDocsPage(server);
  registerScaffoldResource(server);

  return server;
}
