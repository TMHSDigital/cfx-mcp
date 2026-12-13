import { describe, it, expect } from "vitest";
import { parseManifest, validateManifest } from "../../utils/manifest.js";
import { validateManifestHandler } from "../validateManifest.js";

const GOOD = `
fx_version 'cerulean'
game 'gta5'

author 'Someone'
description "A good resource"
version '1.0.0'

shared_script '@ox_lib/init.lua'
client_scripts {
  'client/*.lua',
}
server_script 'server/main.lua'

ui_page 'html/index.html'
files {
  'html/index.html',
  'html/**/*.js',
}

dependencies { 'ox_lib', '/onesync' }
`;

const messages = (issues: Array<{ message: string }>) => issues.map((i) => i.message).join("\n");

describe("parseManifest", () => {
  it("reads string, table, parenthesised and chained directive forms", () => {
    const { directives } = parseManifest(`
      client_script 'a.lua'
      server_scripts { "b.lua", 'c.lua'; }
      shared_script("d.lua")
      data_file 'DLC_ITYP_REQUEST' 'stream/props.ytyp'
      description [[
Multi-line]]
    `);
    expect(directives.map((d) => [d.name, d.values])).toEqual([
      ["client_script", ["a.lua"]],
      ["server_scripts", ["b.lua", "c.lua"]],
      ["shared_script", ["d.lua"]],
      ["data_file", ["DLC_ITYP_REQUEST", "stream/props.ytyp"]],
      ["description", ["Multi-line"]],
    ]);
  });

  it("skips line and block comments and keeps line numbers", () => {
    const { directives } = parseManifest(
      "-- comment 'not a string'\n--[[ block\n client_script 'x.lua'\n]]\nfx_version 'cerulean' -- trailing\n",
    );
    expect(directives).toEqual([{ name: "fx_version", line: 5, values: ["cerulean"] }]);
  });

  it("skips Lua assignments and records their lines", () => {
    const parsed = parseManifest("local x = 'a'\nfx_version 'cerulean'\n");
    expect(parsed.directives.map((d) => d.name)).toEqual(["fx_version"]);
    expect(parsed.skippedLines).toEqual([1]);
  });
});

describe("validateManifest", () => {
  it("accepts a correct manifest and summarises it", () => {
    const report = validateManifest(GOOD);

    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.summary).toEqual({
      fx_version: "cerulean",
      games: ["gta5"],
      client_scripts: ["client/*.lua"],
      server_scripts: ["server/main.lua"],
      shared_scripts: ["@ox_lib/init.lua"],
      files: ["html/index.html", "html/**/*.js"],
      dependencies: ["ox_lib", "/onesync"],
      ui_page: "html/index.html",
      metadata: { author: "Someone", description: "A good resource", version: "1.0.0" },
    });
  });

  it("requires fx_version", () => {
    const report = validateManifest("game 'gta5'\nclient_script 'a.lua'\n");
    expect(report.valid).toBe(false);
    expect(messages(report.errors)).toContain("Missing fx_version");
  });

  it("rejects an unknown fx_version and suggests the newest for older ones", () => {
    const bad = validateManifest("fx_version 'cerulian'\ngame 'gta5'\nclient_script 'a.lua'\n");
    expect(bad.errors).toEqual([
      expect.objectContaining({ line: 1, directive: "fx_version", message: expect.stringContaining("Invalid fx_version \"cerulian\"") }),
    ]);

    const old = validateManifest("fx_version 'adamant'\ngame 'gta5'\nclient_script 'a.lua'\n");
    expect(old.valid).toBe(true);
    expect(messages(old.warnings)).toContain("older version");
  });

  it("requires game with fx_version and rejects unknown games", () => {
    const missing = validateManifest("fx_version 'cerulean'\nclient_script 'a.lua'\n");
    expect(messages(missing.errors)).toContain("Missing game");

    const bad = validateManifest("fx_version 'cerulean'\ngames { 'gta5', 'gta6' }\nclient_script 'a.lua'\n");
    expect(bad.errors).toEqual([expect.objectContaining({ line: 2, message: expect.stringContaining('"gta6"') })]);
    expect(bad.summary.games).toEqual(["gta5"]);
  });

  it("warns when a RedM resource has no rdr3_warning", () => {
    const src = "fx_version 'cerulean'\ngame 'rdr3'\nclient_script 'a.lua'\n";
    expect(messages(validateManifest(src).warnings)).toContain("rdr3_warning");

    const withWarning = `${src}rdr3_warning 'I acknowledge that this is a prerelease build of RedM.'\n`;
    expect(validateManifest(withWarning).warnings).toEqual([]);
  });

  it("accepts the legacy resource_manifest_version but flags it and __resource.lua", () => {
    const report = validateManifest(
      "resource_manifest_version '44febabe-d386-4d18-afbe-5e627f4af937'\nclient_script 'a.lua'\n",
      "__resource.lua",
    );
    expect(report.valid).toBe(true);
    const text = messages(report.warnings);
    expect(text).toContain("legacy manifest name");
    expect(text).toContain("resource_manifest_version is deprecated");
  });

  it("flags deprecated lua54", () => {
    const report = validateManifest("fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\nclient_script 'a.lua'\n");
    expect(report.warnings).toEqual([expect.objectContaining({ line: 3, directive: "lua54" })]);
  });

  it("suggests the directive a typo was meant to be", () => {
    const report = validateManifest(
      "fx_version 'cerulean'\ngame 'gta5'\nclient_scirpt 'a.lua'\ndependancy 'ox_lib'\nServer_Script 'b.lua'\n",
    );
    const suggestions = report.warnings.filter((w) => w.message.includes("did you mean"));
    expect(suggestions.map((w) => [w.line, w.message.match(/did you mean "(\w+)"/)?.[1]])).toEqual([
      [3, "client_script"],
      [4, "dependency"],
      [5, "server_script"],
    ]);
  });

  it("keeps custom metadata without warning", () => {
    const report = validateManifest(
      "fx_version 'cerulean'\ngame 'gta5'\nclient_script 'a.lua'\nox_lib 'locale'\nrepository 'https://example.com/repo'\n",
    );
    expect(report.warnings).toEqual([]);
    expect(report.summary.metadata).toEqual({ ox_lib: "locale", repository: "https://example.com/repo" });
  });

  it("accepts plural forms of documented directives", () => {
    const report = validateManifest(
      "fx_version 'cerulean'\ngame 'gta5'\nclient_script 'a.lua'\nprovides { 'mysql-async' }\n",
    );
    expect(report.warnings).toEqual([]);
  });

  it("warns when ui_page is not listed in files, unless a glob covers it or it is a URL", () => {
    const base = "fx_version 'cerulean'\ngame 'gta5'\nclient_script 'a.lua'\n";
    expect(messages(validateManifest(`${base}ui_page 'web/index.html'\n`).warnings)).toContain("not listed in files");
    expect(validateManifest(`${base}ui_page 'web/index.html'\nfiles { 'web/**' }\n`).warnings).toEqual([]);
    expect(validateManifest(`${base}ui_page 'web/index.html'\nfiles { 'web/*.html' }\n`).warnings).toEqual([]);
    expect(validateManifest(`${base}ui_page 'https://example.com/ui'\n`).warnings).toEqual([]);
  });

  it("warns about a second ui_page and an unsupported node_version", () => {
    const report = validateManifest(
      "fx_version 'cerulean'\ngame 'gta5'\nclient_script 'a.js'\nnode_version '18'\nui_page 'a.html'\nui_page 'b.html'\nfiles { '*.html' }\n",
    );
    const text = messages(report.warnings);
    expect(text).toContain('node_version "18" is not supported');
    expect(text).toContain("ui_page is set more than once");
  });

  it("warns when the resource declares nothing to run", () => {
    expect(messages(validateManifest("fx_version 'cerulean'\ngame 'gta5'\n").warnings)).toContain(
      "will start but do nothing",
    );
    expect(validateManifest("fx_version 'cerulean'\ngame 'gta5'\nthis_is_a_map 'yes'\n").warnings).toEqual([]);
  });

  it("reports syntax errors with the line where they start", () => {
    for (const [src, line, text] of [
      ["fx_version 'cerulean'\ngame 'gta5\n", 2, "Unclosed string"],
      ["fx_version 'cerulean'\nfiles {\n 'a.lua',\n", 2, "Unclosed table"],
      ["--[[ never closed\nfx_version 'cerulean'\n", 1, "Unclosed block comment"],
      ["fx_version 'cerulean'\ndescription [[\nlong\n", 2, "Unclosed long string"],
    ] as const) {
      const report = validateManifest(src);
      expect(report.valid, src).toBe(false);
      expect(report.errors, src).toEqual([expect.objectContaining({ line, message: expect.stringContaining(text) })]);
    }
  });

  it("notes Lua code it did not check", () => {
    const report = validateManifest(
      "fx_version 'cerulean'\ngame 'gta5'\nlocal files = 'x'\nclient_script 'a.lua'\n",
    );
    expect(report.valid).toBe(true);
    expect(messages(report.warnings)).toContain("line(s) 3 was not checked");
  });

  it("flags a manifest file with the wrong name", () => {
    const report = validateManifest(GOOD, "manifest.lua");
    expect(messages(report.warnings)).toContain('not "manifest.lua"');
  });
});

describe("cfx_validateManifest", () => {
  it("returns the report as JSON", async () => {
    const result = await validateManifestHandler({ content: "fx_version 'nope'\n" });
    const report = JSON.parse(result.content[0].text);

    expect(result).not.toHaveProperty("isError", true);
    expect(report.valid).toBe(false);
    expect(report.errors.length).toBeGreaterThan(0);
  });
});
