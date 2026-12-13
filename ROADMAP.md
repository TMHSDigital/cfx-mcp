<!-- standards-version: 1.10.0 -->

# Roadmap

**Current:** v0.3.0

## CFX MCP

### v0.1.0 -- Read Core (shipped)

- [x] `cfx_getNative` - native lookup from runtime.fivem.net/doc/natives.json
- [x] `cfx_queryServer` - live FiveM server inspector via public endpoints
- [x] `cfx_searchReleases` - cfx.re releases search via Discourse API
- [x] TypeScript + MCP SDK + Zod
- [x] Vitest test suite wired into CI

### v0.3.0 -- Extended Read Surface (shipped)

- [x] `cfx_searchNatives` - keyword search across native names, descriptions and parameters
- [x] List all natives in a namespace (ENTITY, VEHICLE, etc.): `cfx_searchNatives` without a query
- [x] `cfx_getDocsPage` - read a docs.fivem.net page as Markdown, or find pages by keyword

### v1.0.0 -- Write Surface

- [x] `cfx_scaffoldResource` - generate a current fxmanifest.lua and starter scripts (Lua or JS, optional config and NUI page)
- [x] `cfx_validateManifest` - check fxmanifest.lua text and report errors and warnings (offline)
- [ ] `cfx_buildTxAdminRecipe` - generate a txAdmin server recipe YAML
- [ ] npm publish + marketplace listing
