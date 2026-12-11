import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { fetchLimited, parseJson } from "../cfx-api.js";

const servers: Server[] = [];

function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/x.json`),
    ),
  );
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise((r) => {
          s.closeAllConnections();
          s.close(() => r(null));
        }),
    ),
  );
});

describe("fetchLimited", () => {
  it("reads and parses a normal JSON body", async () => {
    const url = await listen((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ hello: "world" }));
    });

    const body = await fetchLimited(url, { timeoutMs: 2000, maxBytes: 1024 });

    expect(body.ok).toBe(true);
    expect(body.status).toBe(200);
    expect(parseJson(body)).toEqual({ hello: "world" });
  });

  it("times out when the server sends headers and then stalls the body", async () => {
    const url = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"partial":'); // never finished
    });

    const started = Date.now();
    await expect(
      fetchLimited(url, { timeoutMs: 300, maxBytes: 1024 }),
    ).rejects.toThrow(/timed out after 0.3 seconds/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("times out when the server never responds", async () => {
    const url = await listen(() => {
      /* never respond */
    });

    await expect(
      fetchLimited(url, { timeoutMs: 300, maxBytes: 1024 }),
    ).rejects.toThrow(/timed out/);
  });

  it("rejects a body larger than the cap while streaming", async () => {
    const url = await listen((_req, res) => {
      res.writeHead(200); // chunked, no content-length
      res.write("a".repeat(800));
      res.end("a".repeat(800));
    });

    await expect(
      fetchLimited(url, { timeoutMs: 2000, maxBytes: 1024 }),
    ).rejects.toThrow(/larger than 1024 bytes/);
  });

  it("rejects up front when content-length exceeds the cap", async () => {
    const url = await listen((_req, res) => {
      res.writeHead(200, { "content-length": "5000" });
      res.end("a".repeat(5000));
    });

    await expect(
      fetchLimited(url, { timeoutMs: 2000, maxBytes: 1024 }),
    ).rejects.toThrow(/larger than 1024 bytes/);
  });

  it("returns non-OK statuses without throwing", async () => {
    const url = await listen((_req, res) => {
      res.writeHead(503);
      res.end("down");
    });

    const body = await fetchLimited(url, { timeoutMs: 2000, maxBytes: 1024 });

    expect(body.ok).toBe(false);
    expect(body.status).toBe(503);
  });
});
