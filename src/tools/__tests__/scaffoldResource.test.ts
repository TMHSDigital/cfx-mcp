import { describe, it, expect } from "vitest";
import {
  SCAFFOLD_GAMES,
  SCAFFOLD_LANGUAGES,
  SCAFFOLD_PARTS,
  scaffoldResource,
  type ScaffoldPart,
} from "../../utils/scaffold.js";
import { parseManifest } from "../../utils/manifest.js";
import { scaffoldResourceHandler } from "../scaffoldResource.js";

// Every non-empty combination of parts.
const PART_SETS: ScaffoldPart[][] = [];
for (let mask = 1; mask < 1 << SCAFFOLD_PARTS.length; mask++) {
  PART_SETS.push(SCAFFOLD_PARTS.filter((_, i) => mask & (1 << i)));
}

const CASES = SCAFFOLD_GAMES.flatMap((game) =>
  SCAFFOLD_LANGUAGES.flatMap((language) => PART_SETS.map((parts) => ({ game, language, parts }))),
);

const file = (files: Array<{ path: string; content: string }>, path: string) =>
  files.find((f) => f.path === path)?.content;

describe("scaffoldResource", () => {
  it.each(CASES)("$game/$language/$parts: a clean manifest that lists every generated script", ({ game, language, parts }) => {
    const result = scaffoldResource({ name: "my_res", game, language, parts });

    expect(result.manifest_check).toEqual({ valid: true, errors: [], warnings: [] });

    const directives = parseManifest(file(result.files, "fxmanifest.lua") as string).directives;
    const declared = directives
      .filter((d) => /^(client|server|shared)_script$|^files$|^ui_page$/.test(d.name))
      .flatMap((d) => d.values);
    for (const f of result.files) {
      if (f.path === "fxmanifest.lua") continue;
      expect(declared, f.path).toContain(f.path);
    }
    for (const path of declared) {
      expect(result.files.map((f) => f.path), path).toContain(path);
    }
  });

  it.each(CASES.filter((c) => c.language === "js"))(
    "$game/js/$parts: generated JavaScript parses",
    ({ game, parts }) => {
      const result = scaffoldResource({ name: "my_res", game, language: "js", parts });
      for (const f of result.files.filter((f) => f.path.endsWith(".js"))) {
        // Parses without running: the FiveM globals are never called.
        expect(() => new Function(f.content), f.path).not.toThrow();
      }
    },
  );

  it("defaults to a Lua client and server for gta5", () => {
    const result = scaffoldResource({ name: "garage" });
    expect(result.files.map((f) => f.path)).toEqual(["fxmanifest.lua", "client/main.lua", "server/main.lua"]);
    const manifest = file(result.files, "fxmanifest.lua");
    expect(manifest).toContain("fx_version 'cerulean'\ngame 'gta5'\n");
    expect(manifest).toContain("description 'garage resource'");
    expect(file(result.files, "client/main.lua")).toContain("TriggerServerEvent('garage:hello')");
    expect(file(result.files, "server/main.lua")).toContain("RegisterNetEvent('garage:hello', function()");
  });

  it("adds the official rdr3_warning for RedM", () => {
    const manifest = file(scaffoldResource({ name: "camp", game: "rdr3" }).files, "fxmanifest.lua");
    expect(manifest).toContain(
      "rdr3_warning 'I acknowledge that this is a prerelease build of RedM, and I am aware my resources *will* become incompatible once RedM ships.'",
    );
  });

  it("uses no game natives for common resources", () => {
    for (const language of SCAFFOLD_LANGUAGES) {
      const client = file(scaffoldResource({ name: "x", game: "common", language }).files, `client/main.${language}`);
      expect(client).not.toContain("PlayerPedId");
      expect(client).not.toContain("GetEntityCoords");
    }
  });

  it("wires a NUI page to the client script, adding the client part if missing", () => {
    const result = scaffoldResource({ name: "menu", parts: ["nui"] });
    expect(result.files.map((f) => f.path)).toEqual([
      "fxmanifest.lua",
      "client/main.lua",
      "web/index.html",
      "web/style.css",
      "web/script.js",
    ]);
    const client = file(result.files, "client/main.lua");
    expect(client).toContain("SendNUIMessage({ action = 'setVisible', visible = open })");
    expect(client).toContain("RegisterNUICallback('close', function(_, cb)");
    expect(file(result.files, "web/script.js")).toContain("/close`");
    expect(result.next_steps.join("\n")).toContain("/menuui");
  });

  it("uses JS event APIs for JS resources", () => {
    const result = scaffoldResource({ name: "jsres", language: "js", parts: ["client", "server", "nui"] });
    expect(file(result.files, "client/main.js")).toContain('emitNet("jsres:hello");');
    expect(file(result.files, "client/main.js")).toContain('RegisterNuiCallbackType("close");');
    expect(file(result.files, "server/main.js")).toContain('onNet("jsres:hello", () => {');
  });

  it("starts with a resource-start handler when there is no client", () => {
    const server = file(scaffoldResource({ name: "srv", parts: ["server"] }).files, "server/main.lua");
    expect(server).toContain("AddEventHandler('onResourceStart'");
    expect(server).not.toContain("RegisterNetEvent");
  });

  it("escapes the description in the manifest", () => {
    const result = scaffoldResource({ name: "q", description: "It's a 'test' \\ thing" });
    expect(file(result.files, "fxmanifest.lua")).toContain("description 'It\\'s a \\'test\\' \\\\ thing'");
    expect(result.manifest_check.valid).toBe(true);
  });

  it("rejects names that would need escaping", () => {
    for (const name of ["my res", "a'b", "a.b", "", "x".repeat(65)]) {
      expect(() => scaffoldResource({ name }), name).toThrow("Invalid resource name");
    }
  });

  it("lists next steps", () => {
    expect(scaffoldResource({ name: "garage" }).next_steps).toEqual([
      "Write the files into resources/garage/ on your server.",
      "Add `ensure garage` to server.cfg (or run `ensure garage` in the server console).",
      "In game, run /garage to try the client command.",
    ]);
  });
});

describe("cfx_scaffoldResource", () => {
  it("returns the files as JSON", async () => {
    const result = await scaffoldResourceHandler({ name: "garage", parts: ["client"] });
    const out = JSON.parse(result.content[0].text);
    expect(out.name).toBe("garage");
    expect(out.files.map((f: { path: string }) => f.path)).toEqual(["fxmanifest.lua", "client/main.lua"]);
    expect(out.manifest_check.valid).toBe(true);
  });

  it("reports an invalid name as a tool error", async () => {
    const result = await scaffoldResourceHandler({ name: "bad name" });
    expect(result).toHaveProperty("isError", true);
  });
});
