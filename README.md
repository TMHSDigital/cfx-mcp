# CFX MCP

**Read-only MCP server for CFX/FiveM development. Three tools, no API key required.**

![License: CC-BY-NC-ND-4.0](https://img.shields.io/badge/license-CC--BY--NC--ND--4.0-green)
![Version](https://img.shields.io/badge/version-0.1.0-blue)

---

## Tools

### cfx_getNative

Look up a FiveM (GTA V) or RedM (RDR3) native function by exact name, partial name, or hex hash. CitizenFX natives (events, server-side, player identifiers) are included for both games.

Sources: GTA V natives and CFX natives from `runtime.fivem.net/doc` (`natives.json`, `natives_cfx.json`); RDR3 natives from the community [`alloc8or/rdr3-nativedb-data`](https://github.com/alloc8or/rdr3-nativedb-data) database. Each game's database (about 3 MB) is downloaded on first use and cached in memory for one hour.

**Args**
- `query` (string, required) - native name in any form (`GET_ENTITY_COORDS`, `GetEntityCoords` as written in Lua/JS/C#), partial name (`EntityCoords`), or hex hash (`0x3FEF770D40960D5A`, or the Jenkins hash `0x1647F1CB`). Exact matches return full details (parameters, description, examples). Partial matches return a compact list of up to 20 (name, hash, namespace, signature) with the total number of matches. A name that exists as both a client and a server-side native (for example `GET_ENTITY_COORDS`) returns both.
- `game` (string, optional, default `gta5`) - `gta5` for FiveM or `rdr3` for RedM.

**Example**
```json
{ "query": "GET_ENTITY_COORDS" }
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

## Running as an MCP server

Requires Node.js 22 or later (tested on 22 and 24).

```bash
npm install -g @tmhsdigital/cfx-mcp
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

- All three tools are read-only. No credentials or API keys are required.
- `cfx_queryServer` validates the `host` parameter to prevent arbitrary URL access. Supply a plain IP or hostname only.
- Native databases are cached in memory for one hour per game; restart the server to refresh sooner. If a refresh fails (source down, offline), the previous copy keeps being used and the download is retried every 5 minutes.
- Every request has a deadline that covers the whole response body: 5 seconds per endpoint for `cfx_queryServer`, 10 seconds for `cfx_searchReleases`, 30 seconds per native database file. Oversized responses are rejected (5 MB per server endpoint, 2 MB for forum search, 20 MB per native database).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

CC-BY-NC-ND-4.0 -- see [LICENSE](LICENSE) for details.

---

**Built by TMHSDigital**
