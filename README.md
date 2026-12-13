# CFX MCP

**Read-only MCP server for CFX/FiveM development. No API key required.**

![License: CC-BY-NC-ND-4.0](https://img.shields.io/badge/license-CC--BY--NC--ND--4.0-green)
![Version](https://img.shields.io/badge/version-0.2.0-blue)

---

## Tools

### cfx_getNative

Look up a FiveM (GTA V) or RedM (RDR3) native function by exact name, partial name, or hex hash. CitizenFX natives (events, server-side, player identifiers) are included for both games.

Sources: GTA V natives and CFX natives from `runtime.fivem.net/doc` (`natives.json`, `natives_cfx.json`); RDR3 natives from the community [`alloc8or/rdr3-nativedb-data`](https://github.com/alloc8or/rdr3-nativedb-data) database. Each game's database (about 3 MB) is downloaded on first use and cached in memory for one hour.

**Args**
- `query` (string, required) - native name in any form (`GET_ENTITY_COORDS`, `GetEntityCoords` as written in Lua/JS/C#), partial name (`EntityCoords`), or hex hash (`0x3FEF770D40960D5A`, or the Jenkins hash `0x1647F1CB`). Exact matches return full details (parameters, description, examples). Partial matches return a compact list of up to 20 (name, call name, hash, namespace, signature) with the total number of matches. A name that exists as both a client and a server-side native (for example `GET_ENTITY_COORDS`) returns both.
- `game` (string, optional, default `gta5`) - `gta5` for FiveM or `rdr3` for RedM.

Every result includes `call`, the function name scripts use in Lua, JS and C#. It follows the CitizenFX code generator: `GET_ENTITY_COORDS` becomes `GetEntityCoords`, a leading underscore is dropped (`_SET_X` becomes `SetX`), and a native with no name is called as `N_0x<hash>` (lowercase hex).

**Example**
```json
{ "query": "GET_ENTITY_COORDS" }
```

---

### cfx_searchNatives

Find natives by what they do when you don't know the name, or browse a namespace. Every keyword must appear in the native's name, description or parameters. Results are ranked with name matches first and documented natives ahead of undocumented ones. Uses the same cached databases as `cfx_getNative`.

**Args**
- `query` (string, optional) - keywords (`teleport player`, `vehicle colour`, `routing bucket`). Common words like "the" or "of" are ignored. Leave it out to list instead:
  - With a `namespace`, every native in that namespace, by name.
  - With no namespace either, the namespaces and how many natives each holds.
- `game` (string, optional, default `gta5`) - `gta5` for FiveM or `rdr3` for RedM. RDR3 descriptions are sparse, so try broader words there.
- `namespace` (string, optional) - only this namespace (`VEHICLE`, `PED`, `CFX`, ...). An unknown namespace returns the list of valid ones.
- `apiset` (string, optional) - `client`, `server` or `shared`. Game natives count as `client`.
- `limit` (number, optional, default `20`, max `50`) - number of results.
- `offset` (number, optional, default `0`) - skip this many results. Each page gives the `next_offset` while more remain.

Returns `{ query, game, total_matches, offset, shown, next_offset, results }`. Each result has `name`, `call` (the Lua/JS/C# function name), `hash`, `namespace`, `apiset`, `signature` and a short `summary`. No matches gives an empty `results` list, not an error. Use `cfx_getNative` on a result for full details.

**Examples**
```json
{ "query": "routing bucket", "apiset": "server" }
```

```json
{ "namespace": "VEHICLE", "limit": 50, "offset": 50 }
```

---

### cfx_queryServer

Inspect a live FiveM server's public HTTP endpoints. Fetches `/info.json`, `/dynamic.json` and `/players.json` from the server and returns the name, description, map, game type, player count and max players, resources, and the first 100 players (id, name, ping only). Times out after 5 seconds per endpoint.

**Args**
Give either `host` (with an optional `port`) or `joinCode`:

- `host` (string) - server IP or hostname (`127.0.0.1`, `play.example.com`). No URL scheme or port here.
- `port` (number, optional, default `30120`) - server port.
- `joinCode` (string) - a cfx.re join code or link (`abc123`, `https://cfx.re/join/abc123`). Looks the server up on the public Cfx.re server list, which works even when the server hides its address. Connect endpoints are not returned.

**Example**
```json
{ "host": "play.example.com", "port": 30120 }
```

```json
{ "joinCode": "https://cfx.re/join/abc123" }
```

---

### cfx_searchReleases

Search the cfx.re community releases forum via the public Discourse search API.

**Args**
- `query` (string, required) - search terms (`vehicle spawn menu`, `esx banking`, `vrp framework`).
- `limit` (number, optional, default `10`, max `20`) - number of results.

**Example**
```json
{ "query": "esx framework", "limit": 5 }
```

---

### cfx_getDocsPage

Read a [docs.fivem.net](https://docs.fivem.net/docs/) page as Markdown, or find pages by keyword. This covers events, convars, OneSync and state bags, the resource manifest, and the server and scripting manuals: reference material the natives tool doesn't hold. Pages come from the docs' source repository ([`citizenfx/fivem-docs`](https://github.com/citizenfx/fivem-docs)). Hugo shortcodes are rendered as plain Markdown: native links become `NAME`, alerts become **Note:** or **Warning:**, and videos and code samples become links.

**Args** (give `page` or `query`)
- `page` (string) - a docs URL (`https://docs.fivem.net/docs/scripting-reference/events/`) or path (`scripting-reference/convars`). Case and the `.../resource-manifest/resource-manifest/` alias form are handled. An unknown path returns the closest pages.
- `query` (string) - keywords matched against page paths (`state bags`, `txadmin`, `routing buckets`).
- `offset` (number, optional) - for long pages, where to continue reading. Pages come in parts of 40,000 characters, and each part gives the `next_offset`.
- `limit` (number, optional, default `10`, max `25`) - number of pages a `query` returns.

A page returns `{ title, url, source, total_chars, offset, truncated, next_offset, content }`. A query returns `{ query, total_matches, results: [{ path, url }] }`. The page list and pages are cached in memory for one hour.

**Example**
```json
{ "page": "scripting-manual/networking/state-bags" }
```

---

### cfx_validateManifest

Check a resource manifest before you start the resource, instead of finding out from the server console. Pass the file's text, not a path: the tool works offline and reads no files. It reads the directive calls (`client_script 'a.lua'`, `files { ... }`, `shared_script('x')`, `data_file 'X' 'y'`) without running Lua.

Reported as **errors** (the resource will not load as intended):
- A missing or invalid `fx_version` (`cerulean`, `bodacious` or `adamant`).
- A missing or invalid `game` (`common`, `gta5` or `rdr3`).
- Unclosed strings, tables or comments.

Reported as **warnings**:
- A misspelled directive, with a suggestion (`client_scirpt` gets "did you mean client_script"). Any other key is treated as resource metadata, which is legal.
- A RedM resource without `rdr3_warning`.
- Deprecated `resource_manifest_version`, `lua54` or `__resource.lua`.
- An older `fx_version`.
- A `ui_page` that isn't listed in `files`. Globs such as `html/**` count.
- More than one `ui_page`.
- An unsupported `node_version`.
- A resource with nothing to run.
- Lua code the tool skipped.

**Args**
- `content` (string, required) - the manifest's text.
- `fileName` (string, optional, default `fxmanifest.lua`) - pass `__resource.lua` for a legacy manifest.

Returns `{ valid, errors, warnings, summary }`. Each issue has `line`, `directive` and `message`. The summary lists `fx_version`, `games`, client, server and shared scripts, `files`, `dependencies`, `ui_page`, and metadata such as `author` and `version`.

**Example**
```json
{ "content": "fx_version 'cerulean'\ngame 'gta5'\nclient_script 'client.lua'\n" }
```

---

### cfx_scaffoldResource

Start a new resource from a current template instead of an old copy-pasted one. It returns the files as text, and the agent writes them where you want them: nothing is written to disk and nothing is fetched.

What it generates:
- **Manifest:** `fxmanifest.lua` with `fx_version 'cerulean'`, the right `game`, and for RedM the `rdr3_warning` line the official resources use.
- **Client:** a script with a command that prints your position and sends an event to the server.
- **Server:** a script that handles that event.
- **Optional:** a shared config, and a NUI page (HTML, CSS and JS) that opens with `/<name>ui` and closes with Escape.

The generated manifest is checked with the same rules as `cfx_validateManifest`, and the result is returned as `manifest_check`.

**Args**
- `name` (string, required) - resource folder name: letters, digits, `_` and `-`.
- `game` (string, optional, default `gta5`) - `gta5`, `rdr3`, or `common` (CitizenFX APIs only, so the examples use no game natives).
- `language` (string, optional, default `lua`) - `lua` or `js`.
- `parts` (array, optional, default `["client", "server"]`) - any of `client`, `server`, `shared`, `nui`. A NUI page adds the client script it needs.
- `description` (string, optional) - one line for the manifest.

Returns `{ name, files: [{ path, content }], manifest_check, next_steps }`.

**Example**
```json
{ "name": "my_garage", "language": "lua", "parts": ["client", "server", "shared", "nui"] }
```

---

## Running as an MCP server

Requires Node.js 22 or later (tested on 22 and 24).

```bash
npm install -g @tmhs/cfx-mcp
cfx-mcp
```

Or run from source:

```bash
npm ci
npm run build
node dist/index.js
```

Add to your MCP client config (Claude Desktop, Cursor, etc.). Global install:

```json
{
  "mcpServers": {
    "cfx-mcp": {
      "command": "cfx-mcp"
    }
  }
}
```

From source (use the absolute path to your clone):

```json
{
  "mcpServers": {
    "cfx-mcp": {
      "command": "node",
      "args": ["/path/to/cfx-mcp/dist/index.js"]
    }
  }
}
```

## Data and network access

All tools are read-only. Each request goes from your machine to the host below, which sees your IP address and the `cfx-mcp/<version>` User-Agent. Results go to your MCP client, and so to the model provider it uses.

| Tool | Contacts | Returns |
|---|---|---|
| `cfx_getNative`, `cfx_searchNatives` | `runtime.fivem.net` (GTA V and CFX natives), `raw.githubusercontent.com` (RDR3 natives, `game: "rdr3"` only) | Native documentation |
| `cfx_queryServer` with `host` | The server you name: `/info.json`, `/dynamic.json`, `/players.json` | Server details, and **in-game names, ids and pings of up to 100 connected players** |
| `cfx_queryServer` with `joinCode` | `frontend.cfx-services.net` (Cfx.re server list) | The same, from the public list |
| `cfx_searchReleases` | `forum.cfx.re` | Release topic titles, links, dates, and forum usernames of their authors |
| `cfx_getDocsPage` | `api.github.com` (list of docs pages, once an hour), `raw.githubusercontent.com` (page source) | FiveM documentation |
| `cfx_validateManifest` | Nothing: it checks the text you pass | A validation report |
| `cfx_scaffoldResource` | Nothing: it generates text | Resource files to write yourself |

Player account identifiers (license, Steam, Discord, ...) and network endpoints are never returned, and nor are a server's connect addresses from the server list. Nothing is stored on disk, and the server sends no telemetry.

## Behind a proxy

Node's built-in `fetch` ignores `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` unless proxy support is switched on with `NODE_USE_ENV_PROXY=1` (Node 24, and Node 22.21 or later). Without it, every tool fails with `fetch failed` on networks that only allow traffic through a proxy. Set both in the MCP client config:

```json
{
  "mcpServers": {
    "cfx-mcp": {
      "command": "cfx-mcp",
      "env": {
        "NODE_USE_ENV_PROXY": "1",
        "HTTPS_PROXY": "http://proxy.example:8080",
        "NO_PROXY": "localhost,127.0.0.1"
      }
    }
  }
}
```

Keep local servers in `NO_PROXY` so `cfx_queryServer` can still reach them directly.

## Troubleshooting

Set `CFX_MCP_DEBUG=1` to log one line per tool call (tool, arguments, duration, result or error) to stderr, which MCP clients keep as the server log:

```json
{ "mcpServers": { "cfx-mcp": { "command": "cfx-mcp", "env": { "CFX_MCP_DEBUG": "1" } } } }
```

## Notes

- All tools are read-only. No credentials or API keys are required.
- `cfx_queryServer` validates the `host` parameter to prevent arbitrary URL access. Supply a plain IP or hostname only.
- Native databases are cached in memory for one hour per game; restart the server to refresh sooner. If a refresh fails (source down, offline), the previous copy keeps being used and the download is retried every 5 minutes.
- Every request has a deadline that covers the whole response body: 5 seconds per endpoint for `cfx_queryServer`, 10 seconds for `cfx_searchReleases` and docs pages, 15 seconds for the docs page list, 30 seconds per native database file. Oversized responses are rejected (5 MB per server endpoint, 2 MB for forum search and docs pages, 5 MB for the docs page list, 20 MB per native database).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

CC-BY-NC-ND-4.0 -- see [LICENSE](LICENSE) for details.

---

**Built by TMHSDigital**
