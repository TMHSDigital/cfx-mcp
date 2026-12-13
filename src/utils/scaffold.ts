// Generates the files for a new resource. Nothing is written to disk: the
// caller (an agent) writes the returned files where it wants them.

import { validateManifest, type ManifestReport } from "./manifest.js";

export const SCAFFOLD_GAMES = ["gta5", "rdr3", "common"] as const;
export const SCAFFOLD_LANGUAGES = ["lua", "js"] as const;
export const SCAFFOLD_PARTS = ["client", "server", "shared", "nui"] as const;

export type ScaffoldGame = (typeof SCAFFOLD_GAMES)[number];
export type ScaffoldLanguage = (typeof SCAFFOLD_LANGUAGES)[number];
export type ScaffoldPart = (typeof SCAFFOLD_PARTS)[number];

// Letters, digits, _ and -: the name goes into event names, a command and
// Lua/JS string literals, so nothing that needs escaping is allowed.
export const RESOURCE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

// The line the official cfx-server-data resources use.
const RDR3_WARNING =
  "I acknowledge that this is a prerelease build of RedM, and I am aware my resources *will* become incompatible once RedM ships.";

export interface ScaffoldOptions {
  name: string;
  game?: ScaffoldGame;
  language?: ScaffoldLanguage;
  parts?: ScaffoldPart[];
  description?: string;
}

export interface ScaffoldFile {
  path: string;
  content: string;
}

export interface ScaffoldResult {
  name: string;
  files: ScaffoldFile[];
  manifest_check: Pick<ManifestReport, "valid" | "errors" | "warnings">;
  next_steps: string[];
}

// Single-quoted Lua string with the characters that need escaping escaped.
function luaString(text: string): string {
  return `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\r?\n/g, " ")}'`;
}

function manifest(o: Required<Omit<ScaffoldOptions, "description">> & { description: string }, ext: string): string {
  const has = (part: ScaffoldPart) => o.parts.includes(part);
  const lines = ["fx_version 'cerulean'", `game '${o.game}'`];
  if (o.game === "rdr3") lines.push(`rdr3_warning ${luaString(RDR3_WARNING)}`);
  lines.push("", `name ${luaString(o.name)}`, `description ${luaString(o.description)}`, "version '1.0.0'", "");
  if (has("shared")) lines.push(`shared_script 'shared/config.${ext}'`);
  if (has("client")) lines.push(`client_script 'client/main.${ext}'`);
  if (has("server")) lines.push(`server_script 'server/main.${ext}'`);
  if (has("nui")) {
    lines.push(
      "",
      "ui_page 'web/index.html'",
      "",
      "files {",
      "  'web/index.html',",
      "  'web/style.css',",
      "  'web/script.js',",
      "}",
    );
  }
  return `${lines.join("\n")}\n`;
}

// ---- Lua ----

function luaShared(): string {
  return `-- Shared settings, loaded on both the client and the server.
Config = {
  Debug = false,
}
`;
}

function luaClient(name: string, game: ScaffoldGame, withServer: boolean, withNui: boolean): string {
  const out: string[] = [`-- Client-side code for ${name}.`, ""];
  out.push(`RegisterCommand('${name}', function()`);
  if (game === "common") {
    out.push(`  print('[${name}] Hello from the client.')`);
  } else {
    out.push(
      "  local coords = GetEntityCoords(PlayerPedId())",
      `  print(('[${name}] You are at %.1f, %.1f, %.1f'):format(coords.x, coords.y, coords.z))`,
    );
  }
  if (withServer) out.push(`  TriggerServerEvent('${name}:hello')`);
  out.push("end, false)");
  if (withNui) {
    out.push(
      "",
      "-- NUI page (web/index.html): toggle it with /" + name + "ui, close it with Escape.",
      "local isOpen = false",
      "",
      "local function setOpen(open)",
      "  isOpen = open",
      "  SetNuiFocus(open, open)",
      "  SendNUIMessage({ action = 'setVisible', visible = open })",
      "end",
      "",
      `RegisterCommand('${name}ui', function()`,
      "  setOpen(not isOpen)",
      "end, false)",
      "",
      "RegisterNUICallback('close', function(_, cb)",
      "  setOpen(false)",
      "  cb('ok')",
      "end)",
    );
  }
  return `${out.join("\n")}\n`;
}

function luaServer(name: string, withClient: boolean): string {
  const out = [`-- Server-side code for ${name}.`, ""];
  if (withClient) {
    out.push(
      `RegisterNetEvent('${name}:hello', function()`,
      "  local src = source",
      `  print(('[${name}] Hello from %s (id %d)'):format(GetPlayerName(src), src))`,
      "end)",
    );
  } else {
    out.push(
      "AddEventHandler('onResourceStart', function(resource)",
      "  if resource ~= GetCurrentResourceName() then return end",
      `  print('[${name}] Started.')`,
      "end)",
    );
  }
  return `${out.join("\n")}\n`;
}

// ---- JavaScript ----

function jsShared(): string {
  return `// Shared settings, loaded on both the client and the server.
globalThis.Config = {
  Debug: false,
};
`;
}

function jsClient(name: string, game: ScaffoldGame, withServer: boolean, withNui: boolean): string {
  const out: string[] = [`// Client-side code for ${name}.`, ""];
  out.push(`RegisterCommand("${name}", () => {`);
  if (game === "common") {
    out.push(`  console.log("[${name}] Hello from the client.");`);
  } else {
    out.push(
      "  const [x, y, z] = GetEntityCoords(PlayerPedId(), false);",
      `  console.log(\`[${name}] You are at \${x.toFixed(1)}, \${y.toFixed(1)}, \${z.toFixed(1)}\`);`,
    );
  }
  if (withServer) out.push(`  emitNet("${name}:hello");`);
  out.push("}, false);");
  if (withNui) {
    out.push(
      "",
      `// NUI page (web/index.html): toggle it with /${name}ui, close it with Escape.`,
      "let isOpen = false;",
      "",
      "function setOpen(open) {",
      "  isOpen = open;",
      "  SetNuiFocus(open, open);",
      '  SendNUIMessage({ action: "setVisible", visible: open });',
      "}",
      "",
      `RegisterCommand("${name}ui", () => setOpen(!isOpen), false);`,
      "",
      'RegisterNuiCallbackType("close");',
      'on("__cfx_nui:close", (_data, cb) => {',
      "  setOpen(false);",
      '  cb("ok");',
      "});",
    );
  }
  return `${out.join("\n")}\n`;
}

function jsServer(name: string, withClient: boolean): string {
  const out = [`// Server-side code for ${name}.`, ""];
  if (withClient) {
    out.push(
      `onNet("${name}:hello", () => {`,
      "  const src = source;",
      `  console.log(\`[${name}] Hello from \${GetPlayerName(src)} (id \${src})\`);`,
      "});",
    );
  } else {
    out.push(
      'on("onResourceStart", (resource) => {',
      "  if (resource !== GetCurrentResourceName()) return;",
      `  console.log("[${name}] Started.");`,
      "});",
    );
  }
  return `${out.join("\n")}\n`;
}

// ---- NUI ----

function nuiFiles(name: string): ScaffoldFile[] {
  return [
    {
      path: "web/index.html",
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${name}</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main id="app" class="hidden">
    <h1>${name}</h1>
    <p>Press Escape to close.</p>
  </main>
  <script src="script.js"></script>
</body>
</html>
`,
    },
    {
      path: "web/style.css",
      content: `body {
  margin: 0;
  font-family: system-ui, sans-serif;
  background: transparent;
}

#app {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  padding: 24px 32px;
  border-radius: 8px;
  background: rgba(16, 16, 20, 0.9);
  color: #f2f2f2;
}

.hidden {
  display: none;
}
`,
    },
    {
      path: "web/script.js",
      content: `// Shows and hides the page when the client script sends setVisible.
const app = document.getElementById("app");

window.addEventListener("message", (event) => {
  if (event.data.action === "setVisible") {
    app.classList.toggle("hidden", !event.data.visible);
  }
});

// Escape asks the client script to close the page and release focus.
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    fetch(\`https://\${GetParentResourceName()}/close\`, { method: "POST", body: "{}" });
  }
});
`,
    },
  ];
}

export function scaffoldResource(options: ScaffoldOptions): ScaffoldResult {
  if (!RESOURCE_NAME.test(options.name)) {
    throw new Error(
      `Invalid resource name "${options.name}": use 1-64 letters, digits, _ or - (no spaces or dots).`,
    );
  }
  const parts: ScaffoldPart[] = [...new Set<ScaffoldPart>(options.parts ?? ["client", "server"])];
  if (parts.length === 0) throw new Error("Choose at least one part: client, server, shared or nui.");
  // A NUI page is driven from the client script.
  if (parts.includes("nui") && !parts.includes("client")) parts.push("client");
  // Keep a stable order whatever order the parts were given in.
  parts.sort((a, b) => SCAFFOLD_PARTS.indexOf(a) - SCAFFOLD_PARTS.indexOf(b));

  const o = {
    name: options.name,
    game: options.game ?? "gta5",
    language: options.language ?? "lua",
    parts,
    description: options.description?.trim() || `${options.name} resource`,
  };
  const ext = o.language;
  const has = (part: ScaffoldPart) => parts.includes(part);

  const files: ScaffoldFile[] = [{ path: "fxmanifest.lua", content: manifest(o, ext) }];
  if (has("shared")) files.push({ path: `shared/config.${ext}`, content: ext === "lua" ? luaShared() : jsShared() });
  if (has("client")) {
    files.push({
      path: `client/main.${ext}`,
      content:
        ext === "lua"
          ? luaClient(o.name, o.game, has("server"), has("nui"))
          : jsClient(o.name, o.game, has("server"), has("nui")),
    });
  }
  if (has("server")) {
    files.push({
      path: `server/main.${ext}`,
      content: ext === "lua" ? luaServer(o.name, has("client")) : jsServer(o.name, has("client")),
    });
  }
  if (has("nui")) files.push(...nuiFiles(o.name));

  const check = validateManifest(files[0].content);
  const next_steps = [
    `Write the files into resources/${o.name}/ on your server.`,
    `Add \`ensure ${o.name}\` to server.cfg (or run \`ensure ${o.name}\` in the server console).`,
  ];
  if (has("client")) next_steps.push(`In game, run /${o.name} to try the client command.`);
  if (has("nui")) next_steps.push(`Run /${o.name}ui to open the NUI page and Escape to close it.`);

  return {
    name: o.name,
    files,
    manifest_check: { valid: check.valid, errors: check.errors, warnings: check.warnings },
    next_steps,
  };
}
