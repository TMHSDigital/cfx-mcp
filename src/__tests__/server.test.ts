import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../server.js";
import { VERSION } from "../version.js";

let client: Client;

beforeAll(async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverTransport);
  client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client.close();
});

describe("registered tools", () => {
  it("reports the package version", () => {
    expect(client.getServerVersion()).toMatchObject({ name: "cfx-mcp", version: VERSION });
  });

  it("lists every tool with titles and read-only annotations", async () => {
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([
      "cfx_getDocsPage",
      "cfx_getNative",
      "cfx_queryServer",
      "cfx_scaffoldResource",
      "cfx_searchNatives",
      "cfx_searchReleases",
      "cfx_validateManifest",
    ]);
    // The manifest validator and the scaffolder work offline; every other tool calls an
    // outside service.
    const offline = new Set(["cfx_scaffoldResource", "cfx_validateManifest"]);
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations, tool.name).toMatchObject({
        readOnlyHint: true,
        openWorldHint: !offline.has(tool.name),
        idempotentHint: true,
      });
    }
  });

  it("describes every input property", async () => {
    const { tools } = await client.listTools();

    for (const tool of tools) {
      const props = (tool.inputSchema.properties ?? {}) as Record<string, { description?: string }>;
      for (const [name, schema] of Object.entries(props)) {
        expect(schema.description, `${tool.name}.${name}`).toBeTruthy();
      }
    }
  });
});
