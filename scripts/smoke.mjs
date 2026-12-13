// Starts the built server (dist/index.js) over stdio, initializes it, lists
// its tools and checks the expected ones are there. Run after a build.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const expected = ["cfx_getDocsPage", "cfx_getNative", "cfx_queryServer", "cfx_scaffoldResource", "cfx_searchNatives", "cfx_searchReleases", "cfx_validateManifest"];

const child = spawn(process.execPath, [entry], { stdio: ["pipe", "pipe", "inherit"] });
const timer = setTimeout(() => fail("timed out after 15 s"), 15_000);
let buffer = "";
const pending = new Map();

function fail(message) {
  console.error(`smoke: FAIL: ${message}`);
  child.kill();
  process.exit(1);
}

child.on("exit", (code) => {
  if (pending.size > 0) fail(`server exited early with code ${code}`);
});
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      fail(`non-JSON output on stdout: ${line.slice(0, 120)}`);
    }
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  }
});

let nextId = 0;
function request(method, params) {
  return new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "smoke", version: "0" },
});
if (init.error) fail(`initialize: ${JSON.stringify(init.error)}`);
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

const list = await request("tools/list", {});
const names = (list.result?.tools ?? []).map((t) => t.name).sort();
if (JSON.stringify(names) !== JSON.stringify(expected)) {
  fail(`expected tools ${expected.join(", ")}, got ${names.join(", ") || "none"}`);
}

clearTimeout(timer);
console.log(`smoke: OK: ${init.result.serverInfo.name} ${init.result.serverInfo.version}, tools: ${names.join(", ")}`);
child.kill();
