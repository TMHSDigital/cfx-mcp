// Static checks for a resource manifest (fxmanifest.lua, or the legacy
// __resource.lua). The manifest is Lua, but almost always written as a flat
// list of directive calls (`client_script 'a.lua'`, `files { ... }`), so this
// reads those calls with a small tokenizer instead of running Lua.
//
// Rules follow the resource manifest reference:
// https://docs.fivem.net/docs/scripting-reference/resource-manifest/resource-manifest/

export const FX_VERSIONS = ["cerulean", "bodacious", "adamant"] as const;
export const MANIFEST_GAMES = ["common", "gta5", "rdr3"] as const;

// Directives the reference documents (singular and plural forms). Any other
// key is legal too: the server keeps it as resource metadata (author,
// version, framework settings, ...). Only near-misses of these are flagged.
const KNOWN_DIRECTIVES = new Set([
  "fx_version",
  "game",
  "games",
  "rdr3_warning",
  "resource_manifest_version",
  "client_script",
  "client_scripts",
  "server_script",
  "server_scripts",
  "shared_script",
  "shared_scripts",
  "file",
  "files",
  "ui_page",
  "dependency",
  "dependencies",
  "provide",
  "export",
  "exports",
  "server_export",
  "server_exports",
  "data_file",
  "this_is_a_map",
  "server_only",
  "loadscreen",
  "loadscreen_manual_shutdown",
  "loadscreen_cursor",
  "replace_level_meta",
  "escrow_ignore",
  "lua54",
  "node_version",
  "use_experimental_fxv2_oal",
  "clr_disable_task_scheduler",
  "convar_category",
  "before_level_meta",
  "after_level_meta",
  "author",
  "description",
  "version",
  "name",
]);

const DEPRECATED: Record<string, string> = {
  resource_manifest_version: "resource_manifest_version is deprecated: use fx_version instead.",
  lua54: "lua54 is deprecated: Lua 5.3 itself was deprecated in June 2025 (see the resource manifest reference).",
  before_level_meta: "before_level_meta is deprecated.",
  after_level_meta: "after_level_meta is deprecated.",
};

const NODE_VERSIONS = ["16", "22"];

// ---- Tokenizer ----

type Token =
  | { kind: "ident"; value: string; line: number }
  | { kind: "string"; value: string; line: number }
  | { kind: "punct"; value: string; line: number }
  | { kind: "other"; value: string; line: number };

export class ManifestSyntaxError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

// Length of a long-bracket opener at `i` (`[[` is 0, `[==[` is 2), or -1.
function longBracketLevel(src: string, i: number): number {
  const match = /^\[(=*)\[/.exec(src.slice(i, i + 64));
  return match === null ? -1 : match[1].length;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const countLines = (text: string) => {
    for (const ch of text) if (ch === "\n") line++;
  };

  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Comments: --[[ block ]] or -- to the end of the line.
    if (src.startsWith("--", i)) {
      const level = longBracketLevel(src, i + 2);
      if (level >= 0) {
        const close = `]${"=".repeat(level)}]`;
        const end = src.indexOf(close, i + 2);
        if (end === -1) throw new ManifestSyntaxError("Unclosed block comment.", line);
        countLines(src.slice(i, end));
        i = end + close.length;
      } else {
        const end = src.indexOf("\n", i);
        i = end === -1 ? src.length : end;
      }
      continue;
    }

    // Long strings: [[ ... ]] or [==[ ... ]==].
    if (ch === "[") {
      const level = longBracketLevel(src, i);
      if (level >= 0) {
        const startLine = line;
        const open = level + 2;
        const close = `]${"=".repeat(level)}]`;
        const end = src.indexOf(close, i + open);
        if (end === -1) throw new ManifestSyntaxError("Unclosed long string.", startLine);
        const value = src.slice(i + open, end).replace(/^\r?\n/, "");
        countLines(src.slice(i, end));
        tokens.push({ kind: "string", value, line: startLine });
        i = end + close.length;
        continue;
      }
    }

    // Quoted strings.
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      let value = "";
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\n") throw new ManifestSyntaxError("Unclosed string.", line);
        if (src[j] === "\\" && j + 1 < src.length) {
          value += src[j + 1];
          j += 2;
          continue;
        }
        value += src[j];
        j++;
      }
      if (j >= src.length) throw new ManifestSyntaxError("Unclosed string.", line);
      tokens.push({ kind: "string", value, line });
      i = j + 1;
      continue;
    }

    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 256));
    if (ident !== null) {
      tokens.push({ kind: "ident", value: ident[0], line });
      i += ident[0].length;
      continue;
    }

    if ("{}(),;=".includes(ch)) {
      tokens.push({ kind: "punct", value: ch, line });
      i++;
      continue;
    }

    tokens.push({ kind: "other", value: ch, line });
    i++;
  }
  return tokens;
}

// ---- Parser ----

export interface Directive {
  name: string;
  line: number;
  // String arguments in order; a table argument contributes its strings.
  values: string[];
}

export interface ParsedManifest {
  directives: Directive[];
  // Lines holding Lua the reader skipped (variables, loops, functions).
  skippedLines: number[];
}

const LUA_KEYWORDS = new Set([
  "local", "if", "for", "while", "function", "return", "do", "end", "then", "else", "elseif", "repeat", "until",
]);

export function parseManifest(src: string): ParsedManifest {
  const tokens = tokenize(src);
  const directives: Directive[] = [];
  const skipped = new Set<number>();
  let i = 0;

  // Reads a table's string entries; stops after the matching `}`.
  const readTable = (openLine: number): string[] => {
    const values: string[] = [];
    let depth = 1;
    i++; // past `{`
    while (i < tokens.length && depth > 0) {
      const t = tokens[i];
      if (t.kind === "punct" && t.value === "{") depth++;
      else if (t.kind === "punct" && t.value === "}") depth--;
      else if (t.kind === "string" && depth === 1) values.push(t.value);
      else if (t.kind === "ident" || t.kind === "other") skipped.add(t.line);
      i++;
    }
    if (depth > 0) throw new ManifestSyntaxError("Unclosed table: missing }.", openLine);
    return values;
  };

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind !== "ident" || LUA_KEYWORDS.has(t.value)) {
      if (!(t.kind === "punct" && t.value === ";")) skipped.add(t.line);
      i++;
      continue;
    }

    const next = tokens[i + 1];
    // `name = value`: a Lua assignment, not a directive.
    if (next?.kind === "punct" && next.value === "=") {
      skipped.add(t.line);
      i += 2;
      continue;
    }

    const directive: Directive = { name: t.value, line: t.line, values: [] };
    i++;
    // Arguments: chained strings and tables (`data_file 'X' 'y.meta'`), or
    // one parenthesised list (`client_script('a.lua')`).
    for (;;) {
      const a = tokens[i];
      if (a?.kind === "string") {
        directive.values.push(a.value);
        i++;
      } else if (a?.kind === "punct" && a.value === "{") {
        directive.values.push(...readTable(a.line));
      } else if (a?.kind === "punct" && a.value === "(") {
        const openLine = a.line;
        i++;
        while (i < tokens.length && !(tokens[i].kind === "punct" && tokens[i].value === ")")) {
          const p = tokens[i];
          if (p.kind === "string") {
            directive.values.push(p.value);
            i++;
          } else if (p.kind === "punct" && p.value === "{") {
            directive.values.push(...readTable(p.line));
          } else {
            if (!(p.kind === "punct" && p.value === ",")) skipped.add(p.line);
            i++;
          }
        }
        if (i >= tokens.length) throw new ManifestSyntaxError("Unclosed call: missing ).", openLine);
        i++;
      } else {
        break;
      }
    }
    directives.push(directive);
  }

  return { directives, skippedLines: [...skipped].sort((a, b) => a - b) };
}

// ---- Checks ----

export interface ManifestIssue {
  line?: number;
  directive?: string;
  message: string;
}

export interface ManifestReport {
  valid: boolean;
  errors: ManifestIssue[];
  warnings: ManifestIssue[];
  summary: {
    fx_version: string | null;
    games: string[];
    client_scripts: string[];
    server_scripts: string[];
    shared_scripts: string[];
    files: string[];
    dependencies: string[];
    ui_page: string | null;
    metadata: Record<string, string>;
  };
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

// Documented directives, plus the plural form of any of them (the manifest
// loader expands `<name>s { ... }` into one `<name>` per entry).
function isKnownDirective(name: string): boolean {
  return KNOWN_DIRECTIVES.has(name) || (name.endsWith("s") && KNOWN_DIRECTIVES.has(name.slice(0, -1)));
}

// The documented directive an unknown name was probably meant to be, if it
// is close enough to be a typo rather than custom metadata.
function suggestDirective(name: string): string | undefined {
  const lower = name.toLowerCase();
  if (KNOWN_DIRECTIVES.has(lower)) return lower; // wrong case
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const known of KNOWN_DIRECTIVES) {
    const d = editDistance(lower, known);
    if (d < bestDistance) {
      best = known;
      bestDistance = d;
    }
  }
  const allowed = name.length <= 5 ? 1 : 2;
  return bestDistance <= allowed ? best : undefined;
}

// Glob as used in manifests: `**` crosses folders, `*` does not.
function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      re += ".*";
      i++;
      if (glob[i + 1] === "/") i++;
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

const SCRIPT_DIRECTIVES: Record<string, "client" | "server" | "shared"> = {
  client_script: "client",
  client_scripts: "client",
  server_script: "server",
  server_scripts: "server",
  shared_script: "shared",
  shared_scripts: "shared",
};

export function validateManifest(src: string, fileName = "fxmanifest.lua"): ManifestReport {
  const errors: ManifestIssue[] = [];
  const warnings: ManifestIssue[] = [];
  const summary: ManifestReport["summary"] = {
    fx_version: null,
    games: [],
    client_scripts: [],
    server_scripts: [],
    shared_scripts: [],
    files: [],
    dependencies: [],
    ui_page: null,
    metadata: {},
  };

  const baseName = fileName.split(/[\\/]/).pop() ?? fileName;
  if (baseName === "__resource.lua") {
    warnings.push({
      message:
        "__resource.lua is the legacy manifest name: rename it to fxmanifest.lua and declare fx_version and game.",
    });
  } else if (baseName !== "fxmanifest.lua") {
    warnings.push({
      message: `The server only reads a manifest named fxmanifest.lua (or the legacy __resource.lua), not "${baseName}".`,
    });
  }

  let parsed: ParsedManifest;
  try {
    parsed = parseManifest(src);
  } catch (error) {
    if (error instanceof ManifestSyntaxError) {
      errors.push({ line: error.line, message: `Syntax error: ${error.message}` });
      return { valid: false, errors, warnings, summary };
    }
    throw error;
  }

  const byName = new Map<string, Directive[]>();
  for (const d of parsed.directives) {
    byName.set(d.name, [...(byName.get(d.name) ?? []), d]);
  }
  const first = (name: string) => byName.get(name)?.[0];

  // fx_version
  const fxVersions = byName.get("fx_version") ?? [];
  const legacyVersion = first("resource_manifest_version");
  if (fxVersions.length === 0) {
    if (legacyVersion === undefined) {
      errors.push({
        directive: "fx_version",
        message: `Missing fx_version. Add \`fx_version '${FX_VERSIONS[0]}'\` at the top.`,
      });
    }
  } else {
    const fx = fxVersions[0];
    const value = fx.values[0];
    summary.fx_version = value ?? null;
    if (value === undefined) {
      errors.push({ line: fx.line, directive: "fx_version", message: "fx_version has no value." });
    } else if (!(FX_VERSIONS as readonly string[]).includes(value)) {
      errors.push({
        line: fx.line,
        directive: "fx_version",
        message: `Invalid fx_version "${value}". Use one of: ${FX_VERSIONS.join(", ")} (${FX_VERSIONS[0]} is the newest).`,
      });
    } else if (value !== FX_VERSIONS[0]) {
      warnings.push({
        line: fx.line,
        directive: "fx_version",
        message: `fx_version "${value}" is an older version; new resources should use '${FX_VERSIONS[0]}'.`,
      });
    }
    if (fxVersions.length > 1) {
      warnings.push({
        line: fxVersions[1].line,
        directive: "fx_version",
        message: "fx_version is set more than once; only one is used.",
      });
    }
  }

  // game / games
  const gameDirectives = [...(byName.get("game") ?? []), ...(byName.get("games") ?? [])];
  for (const d of gameDirectives) {
    for (const game of d.values) {
      if ((MANIFEST_GAMES as readonly string[]).includes(game)) {
        if (!summary.games.includes(game)) summary.games.push(game);
      } else {
        errors.push({
          line: d.line,
          directive: d.name,
          message: `Invalid game "${game}". Use one of: ${MANIFEST_GAMES.join(", ")}.`,
        });
      }
    }
  }
  if (fxVersions.length > 0 && gameDirectives.length === 0) {
    errors.push({
      directive: "game",
      message:
        "Missing game: fx_version adamant and later require it. Add `game 'gta5'` (FiveM), `game 'rdr3'` (RedM) or `game 'common'`.",
    });
  }
  if (summary.games.includes("rdr3") && first("rdr3_warning") === undefined) {
    warnings.push({
      directive: "rdr3_warning",
      message:
        "RedM resources need an rdr3_warning line acknowledging the prerelease status of RedM; the server will not start the resource without it.",
    });
  }

  // Deprecated directives
  for (const [name, message] of Object.entries(DEPRECATED)) {
    const d = first(name);
    if (d !== undefined) warnings.push({ line: d.line, directive: name, message });
  }

  // Collect scripts, files, dependencies, ui_page, metadata
  for (const d of parsed.directives) {
    const side = SCRIPT_DIRECTIVES[d.name];
    if (side !== undefined) {
      summary[`${side}_scripts`].push(...d.values);
    } else if (d.name === "file" || d.name === "files") {
      summary.files.push(...d.values);
    } else if (d.name === "dependency" || d.name === "dependencies") {
      summary.dependencies.push(...d.values);
    } else if (!isKnownDirective(d.name)) {
      const suggestion = suggestDirective(d.name);
      if (suggestion !== undefined) {
        warnings.push({
          line: d.line,
          directive: d.name,
          message: `Unknown directive "${d.name}": did you mean "${suggestion}"? As written it is only stored as metadata.`,
        });
      } else if (d.values.length > 0) {
        summary.metadata[d.name] = d.values.join(", ");
      }
    } else if (["author", "description", "version", "name"].includes(d.name) && d.values.length > 0) {
      summary.metadata[d.name] = d.values.join(", ");
    }

    if (isKnownDirective(d.name) && d.values.length === 0) {
      warnings.push({ line: d.line, directive: d.name, message: `${d.name} has no value.` });
    }
  }

  // ui_page
  const uiPages = byName.get("ui_page") ?? [];
  if (uiPages.length > 0) {
    const page = uiPages[0].values[0];
    summary.ui_page = page ?? null;
    if (uiPages.length > 1) {
      warnings.push({
        line: uiPages[1].line,
        directive: "ui_page",
        message: "ui_page is set more than once; a resource has one NUI page.",
      });
    }
    if (page !== undefined && !/^(https?|nui):\/\//i.test(page)) {
      const listed = summary.files.some((f) => f === page || globToRegExp(f).test(page));
      if (!listed) {
        warnings.push({
          line: uiPages[0].line,
          directive: "ui_page",
          message: `ui_page "${page}" is not listed in files, so clients will not download it. Add it (and its CSS/JS) to files.`,
        });
      }
    }
  }

  // node_version
  const nodeVersion = first("node_version");
  if (nodeVersion?.values[0] !== undefined && !NODE_VERSIONS.includes(nodeVersion.values[0])) {
    warnings.push({
      line: nodeVersion.line,
      directive: "node_version",
      message: `node_version "${nodeVersion.values[0]}" is not supported: use ${NODE_VERSIONS.join(" or ")}.`,
    });
  }

  // A resource that runs nothing and ships nothing
  const hasContent =
    summary.client_scripts.length +
      summary.server_scripts.length +
      summary.shared_scripts.length +
      summary.files.length >
      0 ||
    first("this_is_a_map") !== undefined ||
    first("loadscreen") !== undefined ||
    first("data_file") !== undefined;
  if (!hasContent) {
    warnings.push({
      message: "No scripts, files or map: the resource will start but do nothing.",
    });
  }

  if (parsed.skippedLines.length > 0) {
    warnings.push({
      message: `Lua code on line(s) ${parsed.skippedLines.join(", ")} was not checked (only directive calls are read).`,
    });
  }

  return { valid: errors.length === 0, errors, warnings, summary };
}
