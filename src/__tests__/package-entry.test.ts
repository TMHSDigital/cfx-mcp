import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

const root = resolve(import.meta.dirname, "../..");

describe("package entry", () => {
  test("importing the package does not start the server", () => {
    const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
      main?: string;
      bin?: Record<string, string>;
    };
    expect(pkg.main).not.toBe("dist/index.js");
    expect(pkg.bin?.["cfx-mcp"]).toBe("dist/index.js");

    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", "await import('@tmhsdigital/cfx-mcp')"],
      { cwd: root, encoding: "utf8", timeout: 10_000, input: "" },
    );
    // A started server would hang on stdin until the timeout; a refused
    // root import fails immediately with ERR_PACKAGE_PATH_NOT_EXPORTED.
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ERR_PACKAGE_PATH_NOT_EXPORTED");
  });

  test("the bin entry still starts a server that answers initialize", async () => {
    const child = spawn(process.execPath, [resolve(root, "dist/index.js")], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      const response = new Promise<string>((resolvePromise, rejectPromise) => {
        let buffer = "";
        const timer = setTimeout(() => rejectPromise(new Error("no initialize response")), 10_000);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          buffer += chunk;
          if (buffer.includes("\n")) {
            clearTimeout(timer);
            resolvePromise(buffer);
          }
        });
        child.once("error", (err) => {
          clearTimeout(timer);
          rejectPromise(err);
        });
      });
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "package-entry-test", version: "0.0.0" },
          },
        })}\n`,
      );
      const stdout = await response;
      expect(stdout).toContain('"id":1');
      expect(stdout).toContain("serverInfo");
    } finally {
      child.kill();
    }
  }, 15_000);
});
