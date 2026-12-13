# Changelog

All notable changes to CFX MCP will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [0.3.0] - 2026-12-13

### Added

- `cfx_searchNatives`: find natives by what they do. Keywords are matched against native names, descriptions and parameters, best matches first, with `namespace` and `apiset` (client/server/shared) filters. Without a query, it lists every native in a namespace, or the namespaces with their counts. Results page with `offset` and `next_offset` (#85, #90)
- `cfx_getDocsPage`: read any docs.fivem.net page as Markdown, or find pages by keyword. Long pages come in parts, and unknown paths suggest the closest pages (#87)
- `cfx_validateManifest`: check an `fxmanifest.lua` offline before starting the resource:
  - Errors: an invalid or missing `fx_version` or `game`, and syntax errors.
  - Warnings: misspelled directives (with suggestions), a missing `rdr3_warning`, deprecated directives, a `ui_page` not listed in `files`, and more.
  - Every issue carries a line number (#86)
- `cfx_scaffoldResource`: generate a new resource offline. You get a current `fxmanifest.lua` and Lua or JS client and server scripts with a working command and net event, plus optionally a shared config and a NUI page. Files come back as text, together with a check of the generated manifest (#89)
- `cfx_getNative` and `cfx_searchNatives` results include `call`, the function name scripts use in Lua, JS and C# (`GetEntityCoords`, or `N_0x…` for unnamed natives) (#88)

### Changed

- Development tooling moved to ESLint 10 and Vitest 5. This has no effect on the published package (#39, #51, #52)

## [0.2.0] - 2026-12-10

### Security

- Hardened how `cfx_queryServer` handles responses from the servers it queries. Upgrading is recommended for all users of 0.1.x.

### Added

- `cfx_queryServer` accepts a cfx.re join code or link (`joinCode`) as an alternative to `host`/`port`, resolved through the public Cfx.re server list; connect endpoints are not returned (#26)
- `cfx_getNative` partial matches return a compact list (name, hash, namespace, apiset, one-line signature) with `total_matches`, instead of up to 20 full entries; exact matches still return full details (#25)
- `cfx_getNative` matches names as written in Lua/JS/C# (`GetEntityCoords`) and in any case or underscore form, finds natives by Jenkins hash (`jhash`), and returns every exact match when a name exists as both a client and a server-side native (#24)

### Changed

- Upgraded `zod` from 3.x to 4.x (clears the last `npm audit` advisory) (#30)
- The release workflow now publishes to npm when it creates a release; before, the npm publish never ran (#15)
- Node.js 22 or later is now required (`engines.node >=22`); Node 20 reached end of life in April 2026. CI tests Node 22 and 24 (#19)

### Fixed

- Handler edge cases: invalid `/players.json` or `/dynamic.json` no longer fails a server query, a non-object `/info.json` gives a clear error, whitespace-only native queries no longer return arbitrary natives, concurrent first calls share one native download, and `cfx_searchReleases` now resolves the release author (it was always "unknown") (#27)
- Outbound requests can no longer hang a tool call: deadlines now cover reading the response body, `cfx_getNative` and `cfx_searchReleases` got timeouts (30 s and 10 s), and response sizes are capped (#18)
- `cfx_getNative` now finds CitizenFX natives (events, server-side, player identifiers): they are in `natives_cfx.json`, which was never loaded. RedM natives are available with the new `game: "rdr3"` argument (from alloc8or's RDR3 native database); before, only GTA V natives were searched despite the RedM claim (#17)
- `cfx_queryServer` now reads name, description, map, game type and max players from where FXServer actually serves them (`/dynamic.json` and `info.json` `vars`); before, these were always missing. The player list is trimmed to id, name and ping and capped at 100 (#16)

## [0.1.0] - 2026-05-24

### Added

- `cfx_getNative` - look up FiveM/RedM native functions by name, partial name, or hex hash; native DB cached in memory per session
- `cfx_queryServer` - inspect a live FiveM server via its public `/info.json` and `/players.json` endpoints; host validated to prevent path injection; 5 s timeout
- `cfx_searchReleases` - search cfx.re community releases via the public Discourse search API
- TypeScript source with MCP SDK (`^1.12.1`, 1.29.0 locked), Zod validation, Node16 module resolution
- Vitest test suite covering happy-path, validation guard, and graceful-failure paths for all three tools
- CI workflow (Node 20 + 22 matrix: build and test on every PR and push to main)
