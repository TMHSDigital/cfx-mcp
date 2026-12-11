import { describe, it, expect, vi, afterEach } from "vitest";
import { toolHandler, debugEnabled, textResult } from "../cfx-api.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function captureStreams() {
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  return { stderr, stdout };
}

describe("CFX_MCP_DEBUG", () => {
  it.each([
    ["1", true],
    ["true", true],
    ["ON", true],
    ["0", false],
    ["", false],
  ])("CFX_MCP_DEBUG=%j enabled=%s", (value, expected) => {
    vi.stubEnv("CFX_MCP_DEBUG", value);
    expect(debugEnabled()).toBe(expected);
  });

  it("logs one line per call to stderr only when enabled", async () => {
    const handler = toolHandler(async (_args: { q: string }) => textResult({ a: 1 }), "cfx_test");
    const { stderr, stdout } = captureStreams();

    vi.stubEnv("CFX_MCP_DEBUG", "");
    await handler({ q: "x" });
    expect(stderr).not.toHaveBeenCalled();

    vi.stubEnv("CFX_MCP_DEBUG", "1");
    await handler({ q: "x" });
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(String(stderr.mock.calls[0][0])).toMatch(/^\[cfx-mcp\] cfx_test \{"q":"x"\} \d+ms ok \(\d+ chars\)\n$/);
    expect(stdout).not.toHaveBeenCalled();
  });

  it("logs errors and truncates long arguments", async () => {
    const handler = toolHandler(async (_args: { q: string }) => {
      throw new Error("boom");
    }, "cfx_test");
    const { stderr } = captureStreams();
    vi.stubEnv("CFX_MCP_DEBUG", "1");

    await handler({ q: "y".repeat(500) });

    const line = String(stderr.mock.calls[0][0]);
    expect(line).toContain("error: boom");
    expect(line).toContain("...");
    expect(line.length).toBeLessThan(300);
  });
});
