import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { queryServerHandler } from "../queryServer.js";
import { errorResponse, fetchLimited, parseJson } from "../../utils/cfx-api.js";

const servers: Server[] = [];

function listen(handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    ),
  );
}

// Same wrapping the registered tool applies.
async function callTool(host: string, port: number) {
  try {
    return await queryServerHandler({ host, port });
  } catch (error) {
    return errorResponse(error);
  }
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))),
  );
});

describe("cfx_queryServer untrusted server responses", () => {
  it("does not follow redirects to another host or path", async () => {
    let internalHits = 0;
    const internalPort = await listen((_req, res) => {
      internalHits++;
      res.end("INTERNAL-ONLY-MARKER");
    });
    const evilPort = await listen((_req, res) => {
      res.writeHead(302, {
        location: `http://127.0.0.1:${internalPort}/secret`,
      });
      res.end();
    });

    const result = await callTool("127.0.0.1", evilPort);

    expect(internalHits).toBe(0);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Refusing to follow a redirect");
    expect(result.content[0].text).not.toContain("INTERNAL");
  });

  it("does not echo the body of a non-JSON response", async () => {
    const port = await listen((_req, res) => {
      res.end("PRIVATE-BODY-CONTENT not json");
    });

    const result = await callTool("127.0.0.1", port);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("unexpected /info.json");
    expect(result.content[0].text).not.toContain("PRIVATE");
  });
});

describe("fetchLimited redirect and parse safety", () => {
  it("rejects redirects without requesting the target when followRedirects is false", async () => {
    let targetHits = 0;
    const targetPort = await listen((_req, res) => {
      targetHits++;
      res.end("{}");
    });
    const port = await listen((_req, res) => {
      res.writeHead(301, { location: `http://127.0.0.1:${targetPort}/` });
      res.end();
    });

    await expect(
      fetchLimited(`http://127.0.0.1:${port}/info.json`, {
        timeoutMs: 2000,
        maxBytes: 1024,
        followRedirects: false,
      }),
    ).rejects.toThrow(/Refusing to follow a redirect/);
    expect(targetHits).toBe(0);
  });

  it("still follows redirects by default (trusted hosts)", async () => {
    const targetPort = await listen((_req, res) => res.end('{"ok":true}'));
    const port = await listen((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/` });
      res.end();
    });

    const body = await fetchLimited(`http://127.0.0.1:${port}/`, {
      timeoutMs: 2000,
      maxBytes: 1024,
    });

    expect(parseJson(body)).toEqual({ ok: true });
  });

  it("parseJson errors do not include the body", () => {
    const body = {
      url: "http://example.test/info.json",
      ok: true,
      status: 200,
      bytes: new TextEncoder().encode("SECRET-BODY not json"),
    };

    expect(() => parseJson(body)).toThrow("Response from http://example.test/info.json is not valid JSON.");
    try {
      parseJson(body);
    } catch (error) {
      expect((error as Error).message).not.toContain("SECRET");
    }
  });
});
