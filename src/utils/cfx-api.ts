import { USER_AGENT } from "../version.js";

// Native databases. The game files hold only the game's own natives; the
// CitizenFX natives (events, server-side, player identifiers, ...) are a
// separate file and apply to both games.
export const NATIVE_SOURCES = {
  gta5: "https://runtime.fivem.net/doc/natives.json",
  // Community-maintained RDR3 native database (alloc8or), also used by
  // rdr3natives.com. runtime.fivem.net does not publish an RDR3 JSON.
  rdr3: "https://raw.githubusercontent.com/alloc8or/rdr3-nativedb-data/master/natives.json",
  cfx: "https://runtime.fivem.net/doc/natives_cfx.json",
} as const;

export type Game = "gta5" | "rdr3";
export const GAMES = ["gta5", "rdr3"] as const;

const CACHE_TTL_MS = 60 * 60 * 1000;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

export function getCached<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (entry && Date.now() < entry.expiresAt) return entry.data as T;
  return undefined;
}

export function setCached<T>(key: string, data: T): void {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

export function clearCache(): void {
  cache.clear();
}

export interface FetchedBody {
  url: string;
  ok: boolean;
  status: number;
  bytes: Uint8Array;
}

// Fetch a URL and read its whole body under one deadline and a size cap.
// A plain fetch() timeout only covers the response headers; a server that
// sends headers and then stalls the body would hang the tool call.
export async function fetchLimited(
  url: string,
  {
    timeoutMs,
    maxBytes,
    headers = {},
    followRedirects = true,
  }: {
    timeoutMs: number;
    maxBytes: number;
    headers?: Record<string, string>;
    // Set to false for untrusted hosts: a redirect could send the request
    // to any other host, port, or path.
    followRedirects?: boolean;
  },
): Promise<FetchedBody> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, {
      signal,
      redirect: followRedirects ? "follow" : "manual",
      headers: { "User-Agent": USER_AGENT, ...headers },
    });
    if (
      !followRedirects &&
      (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400))
    ) {
      await res.body?.cancel();
      throw new Error(`Refusing to follow a redirect from ${url}.`);
    }
    const tooLarge = () =>
      new Error(`Response from ${url} is larger than ${maxBytes} bytes.`);

    const declared = Number(res.headers.get("content-length"));
    if (declared > maxBytes) {
      await res.body?.cancel();
      throw tooLarge();
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw tooLarge();
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { url, ok: res.ok, status: res.status, bytes };
  } catch (error) {
    if (signal.aborted) {
      // No cause on purpose: errorResponse appends error.cause's message, which
      // would add "(This operation was aborted)" to the timeout message.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(
        `Request to ${url} timed out after ${timeoutMs / 1000} seconds.`,
      );
    }
    throw error;
  }
}

// Never echo the body in the error: V8's JSON.parse messages include the
// first characters of the input, which may come from an untrusted server.
export function parseJson(body: FetchedBody): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body.bytes));
  } catch {
    throw new Error(`Response from ${body.url} is not valid JSON.`);
  }
}

// Fields used from the native databases. The FiveM files (natives.json,
// natives_cfx.json) use `results` for the return type; the RDR3 file uses
// `return_type` and `comment`. Other fields pass through untouched.
export interface NativeParam {
  name: string;
  type: string;
  description?: string;
}

export interface NativeEntry {
  name?: string;
  ns?: string;
  apiset?: string;
  hash?: string;
  jhash?: string;
  params?: NativeParam[];
  return_type?: string;
  results?: string;
  description?: string;
  // RDR3 database only: its description field.
  comment?: string;
  examples?: Array<{ lang: string; code: string }>;
}
export type NativesDb = Record<string, Record<string, NativeEntry>>;

const NATIVES_TIMEOUT_MS = 30_000;
const NATIVES_MAX_BYTES = 20 * 1024 * 1024; // the files are about 0.5-3 MB

async function fetchNativesFile(url: string): Promise<NativesDb> {
  const res = await fetchLimited(url, {
    timeoutMs: NATIVES_TIMEOUT_MS,
    maxBytes: NATIVES_MAX_BYTES,
  });
  if (!res.ok) {
    throw new Error(
      `Failed to fetch native database: HTTP ${res.status} from ${url}`,
    );
  }
  return parseJson(res) as NativesDb;
}

// Downloads in progress, so concurrent cold-cache calls share one fetch.
const inFlight = new Map<string, Promise<NativesDb>>();

// After a failed refresh, keep serving the previous copy for this long
// before trying the download again.
const STALE_RETRY_MS = 5 * 60 * 1000;

// Game natives plus the CFX natives, keyed by namespace. Cached per game.
// When a refresh fails but an earlier copy exists, that copy is returned:
// native data changes rarely, so an old copy beats an error.
export async function fetchNativesDb(game: Game = "gta5"): Promise<NativesDb> {
  const key = `natives:${game}`;
  const hit = getCached<NativesDb>(key);
  if (hit !== undefined) return hit;

  // Concurrent callers share one download.
  const load = inFlight.get(key) ?? loadNativesDb(game, key);
  const stale = cache.get(key)?.data as NativesDb | undefined;
  if (stale === undefined) return load;
  try {
    return await load;
  } catch {
    cache.set(key, { data: stale, expiresAt: Date.now() + STALE_RETRY_MS });
    return stale;
  }
}

function loadNativesDb(game: Game, key: string): Promise<NativesDb> {
  const load = (async () => {
    const [gameDb, cfxDb] = await Promise.all([
      fetchNativesFile(NATIVE_SOURCES[game]),
      fetchNativesFile(NATIVE_SOURCES.cfx),
    ]);
    const data: NativesDb = { ...gameDb, ...cfxDb };
    setCached(key, data);
    return data;
  })();
  inFlight.set(key, load);
  // Drop it once settled: on success it is cached, on failure the next call
  // retries.
  load.then(
    () => inFlight.delete(key),
    () => inFlight.delete(key),
  );
  return load;
}

// Native names are UPPER_SNAKE_CASE in the databases, but Lua, JS and C#
// call them in PascalCase (GetEntityCoords). Compare names with case and
// underscores removed so every form matches.
function normalizeName(name: string): string {
  return name.toUpperCase().replace(/_/g, "");
}

// Hashes are compared by value: the databases are not consistent about case
// or leading zeros (natives_cfx.json writes 0x8AC7AE9, not 0x08AC7AE9).
// Returns e.g. "0x8AC7AE9", or undefined if the text is not a hex hash.
function normalizeHash(text: string): string | undefined {
  const match = /^0x([0-9a-f]{1,16})$/i.exec(text);
  if (match === null) return undefined;
  return `0x${match[1].replace(/^0+(?=.)/, "").toUpperCase()}`;
}

export interface NativeSearch {
  match: "exact" | "partial" | "none";
  results: NativeEntry[];
  // For partial matches: how many natives matched before the limit.
  total: number;
}

// Every entry carries its hash and namespace.
export function searchNatives(
  db: NativesDb,
  query: string,
  limit = 20,
): NativeSearch {
  const q = query.trim();
  const entries = Object.entries(db).flatMap(([ns, natives]) =>
    Object.entries(natives).map(
      ([hash, entry]) => ({ ...entry, hash, ns: (entry as { ns?: string }).ns ?? ns }) as NativeEntry,
    ),
  );
  const exact = (results: NativeEntry[]): NativeSearch => ({
    match: "exact",
    results,
    total: results.length,
  });
  const none: NativeSearch = { match: "none", results: [], total: 0 };

  const qHash = normalizeHash(q);
  if (qHash !== undefined) {
    const byHash = entries.filter((e) => e.hash !== undefined && normalizeHash(e.hash) === qHash);
    if (byHash.length > 0) return exact(byHash.slice(0, 1));
    // Fall back to the Jenkins (joaat) hash some tools and older docs use.
    const byJhash = entries.filter((e) => e.jhash !== undefined && normalizeHash(e.jhash) === qHash);
    return byJhash.length > 0 ? exact(byJhash.slice(0, 1)) : none;
  }

  const qUpper = q.toUpperCase();
  const qNorm = normalizeName(q);
  if (qNorm === "") return none;

  // Exact name match first: as written, then ignoring case and underscores.
  // A name can exist more than once (e.g. GET_ENTITY_COORDS as a client
  // game native and as a server-side CFX native); return all of them then.
  const exactPasses: Array<(name: string) => boolean> = [
    (name) => name.toUpperCase() === qUpper,
    (name) => normalizeName(name) === qNorm,
  ];
  for (const isMatch of exactPasses) {
    const found = entries.filter((e) => e.name !== undefined && isMatch(e.name));
    if (found.length > 0) return exact(found);
  }

  const partial = entries.filter(
    (e) => e.name !== undefined && normalizeName(e.name).includes(qNorm),
  );
  if (partial.length === 0) return none;
  return { match: "partial", results: partial.slice(0, limit), total: partial.length };
}

// Single entry for one exact match, an array for several exact matches or
// partial matches (up to 20), null for none.
export function lookupNative(
  db: NativesDb,
  query: string,
): NativeEntry | NativeEntry[] | null {
  const { match, results } = searchNatives(db, query);
  if (match === "none") return null;
  if (match === "exact" && results.length === 1) return results[0];
  return results;
}

// One-line C-style signature, e.g. "Vector3 GET_ENTITY_COORDS(Entity entity, BOOL alive)".
export function nativeSignature(entry: NativeEntry): string {
  const ret = entry.results ?? entry.return_type ?? "void";
  const params = (entry.params ?? []).map((p) => `${p.type} ${p.name}`).join(", ");
  return `${ret} ${entry.name ?? entry.hash}(${params})`;
}

// The function name scripts call, the same in Lua, JS and C#. Mirrors the
// CitizenFX code generators (citizenfx/fivem ext/natives/codegen_out_*.lua):
//   name:lower():gsub('0x', 'n_0x'):gsub('_(%a)', string.upper)
//       :gsub('(%a)(.+)', function(a, b) return a:upper() .. b end)
// GET_ENTITY_COORDS -> GetEntityCoords, _SET_X -> SetX (leading underscore
// dropped), DRAW_DEBUG_TEXT_2D -> DrawDebugText_2d, and a hash-only native
// 0xABCD -> N_0xabcd.
export function nativeCallName(entry: NativeEntry): string | undefined {
  const name = entry.name ?? entry.hash;
  if (name === undefined || name === "") return undefined;
  return name
    .toLowerCase()
    .replace(/0x/g, "n_0x")
    .replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
    .replace(/([A-Za-z])([\s\S]+)/, (_, first: string, rest: string) => first.toUpperCase() + rest);
}

// ---- Keyword search ----

export const API_SETS = ["client", "server", "shared"] as const;
export type ApiSet = (typeof API_SETS)[number];

export interface FindNativesOptions {
  // Without a query, every native that passes the filters is listed, by name.
  query?: string;
  namespace?: string;
  apiset?: ApiSet;
  offset?: number;
  limit?: number;
}

export interface FindNativesResult {
  // All matches, and the page of them from `offset`, `limit` long.
  total: number;
  results: NativeEntry[];
}

// Words too common to narrow a search ("get the player's coords"). They are
// dropped unless the query is made only of them.
const STOP_WORDS = new Set([
  "a", "an", "and", "by", "for", "from", "in", "is", "of", "on", "or", "the", "to", "with",
]);

function queryTerms(query: string): string[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => /[a-z0-9]/.test(t));
  const kept = terms.filter((t) => !STOP_WORDS.has(t));
  return kept.length > 0 ? kept : terms;
}

// The database's description text: `description` in the FiveM files,
// `comment` in the RDR3 file.
export function nativeDescription(entry: NativeEntry): string {
  return entry.description ?? entry.comment ?? "";
}

// Game natives carry no apiset: they run on the client.
function entryApiSet(entry: NativeEntry): string {
  return entry.apiset ?? "client";
}

// Where a term matched decides its weight: a whole word of the name is the
// strongest signal ("text" in DRAW_TEXT), then part of the name ("text" in
// DRAW_TEXTURED_POLY), a parameter name, and the description and parameter
// descriptions.
const NAME_WORD_WEIGHT = 4;
const NAME_WEIGHT = 3;
const PARAM_WEIGHT = 2;
const TEXT_WEIGHT = 1;

// Finds natives whose name, description or parameters contain every term of
// the query, best first. Unlike searchNatives (names only), this answers
// "which native does X". Without a query it lists every native that passes
// the namespace and apiset filters, by name.
export function findNatives(db: NativesDb, options: FindNativesOptions): FindNativesResult {
  const listing = options.query === undefined;
  const terms = listing ? [] : queryTerms(options.query as string);
  if (!listing && terms.length === 0) return { total: 0, results: [] };
  const ns = options.namespace?.toUpperCase();

  const scored: Array<{ entry: NativeEntry; score: number }> = [];
  for (const [nsKey, natives] of Object.entries(db)) {
    for (const [hash, raw] of Object.entries(natives)) {
      const entry = { ...raw, hash, ns: raw.ns ?? nsKey };
      if (ns !== undefined && entry.ns.toUpperCase() !== ns) continue;
      if (options.apiset !== undefined && entryApiSet(entry) !== options.apiset) continue;

      const name = entry.name !== undefined ? normalizeName(entry.name) : "";
      const nameWords = new Set((entry.name ?? "").toUpperCase().split("_"));
      const params = entry.params ?? [];
      const paramNames = params.map((p) => p.name.toLowerCase()).join(" ");
      const text = [nativeDescription(entry), ...params.map((p) => p.description ?? "")]
        .join(" ")
        .toLowerCase();

      // Listing: everything that passed the filters matches equally.
      let score = listing ? 1 : 0;
      for (const term of terms) {
        const weight = nameWords.has(term.toUpperCase())
          ? NAME_WORD_WEIGHT
          : name.includes(normalizeName(term))
            ? NAME_WEIGHT
            : paramNames.includes(term)
              ? PARAM_WEIGHT
              : text.includes(term)
                ? TEXT_WEIGHT
                : 0;
        if (weight === 0) {
          score = 0;
          break;
        }
        score += weight;
      }
      if (score > 0) scored.push({ entry, score });
    }
  }

  // Search: equal scores put documented natives first (more useful to an
  // agent). Then named natives before hash-only ones, by name (leading
  // underscores ignored), so listing pages are stable and readable.
  const documented = (e: NativeEntry) => (listing || nativeDescription(e).trim() !== "" ? 0 : 1);
  const unnamed = (e: NativeEntry) => (e.name === undefined || e.name === "" ? 1 : 0);
  const byName = (e: NativeEntry) => (e.name ?? e.hash ?? "").replace(/^_+/, "");
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      documented(a.entry) - documented(b.entry) ||
      unnamed(a.entry) - unnamed(b.entry) ||
      byName(a.entry).localeCompare(byName(b.entry)) ||
      (a.entry.hash ?? "").localeCompare(b.entry.hash ?? ""),
  );
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 20;
  return { total: scored.length, results: scored.slice(offset, offset + limit).map((s) => s.entry) };
}

// Namespaces present in a database, with how many natives each holds.
export function nativeNamespaces(db: NativesDb): Record<string, number> {
  return Object.fromEntries(
    Object.entries(db)
      .map(([ns, natives]): [string, number] => [ns, Object.keys(natives).length])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

// A short plain-text excerpt of a description: code blocks dropped,
// Markdown links reduced to their text, escapes removed, whitespace
// collapsed, cut at a word boundary.
export function descriptionSummary(text: string, max = 200): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\\([_*[\]()#])/g, "$1")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${space > max / 2 ? cut.slice(0, space) : cut}…`;
}

// Only allow plain IP or hostname - no URL schemes, paths, or ports in the host field.
export function isValidHost(host: string): boolean {
  const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  const HOSTNAME = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;
  const IPV6 = /^\[([0-9a-fA-F:]+)\]$/;
  if (IPV4.test(host) || IPV6.test(host)) return true;
  // DNS limits: 253 characters in total, 63 per label.
  return (
    host.length <= 253 &&
    HOSTNAME.test(host) &&
    host.split(".").every((label) => label.length <= 63)
  );
}

// A type alias (not an interface) so it satisfies the SDK's index-signature
// result type.
export type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
};

export function textResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

// Short explanations for the network error codes users actually hit.
const NETWORK_ERROR_HINTS: Record<string, string> = {
  ENOTFOUND: "hostname not found",
  EAI_AGAIN: "DNS lookup failed temporarily",
  ECONNREFUSED: "connection refused",
  ECONNRESET: "connection reset",
  ETIMEDOUT: "connection timed out",
  UND_ERR_CONNECT_TIMEOUT: "connection timed out",
  EHOSTUNREACH: "host unreachable",
  ENETUNREACH: "network unreachable",
};

// Node's fetch throws "fetch failed" and keeps the real reason (DNS, refused
// connection, TLS) in error.cause. Returns e.g. "ENOTFOUND: hostname not found".
export function networkErrorDetail(error: unknown): string | undefined {
  let cause: unknown = error instanceof Error ? error.cause : undefined;
  // A failed connection to several addresses arrives as an AggregateError.
  if (cause instanceof AggregateError && cause.errors.length > 0) cause = cause.errors[0];
  if (!(cause instanceof Error)) return undefined;
  const code = (cause as { code?: unknown }).code;
  if (typeof code === "string") {
    const hint = NETWORK_ERROR_HINTS[code];
    return hint ? `${code}: ${hint}` : code;
  }
  // fetch refuses a fixed list of "unsafe" ports (e.g. 1, 22, 25, 6665-6669).
  if (cause.message === "bad port") return "port blocked by fetch as unsafe";
  return cause.message || undefined;
}

export function errorResponse(error: unknown): ToolResult & { isError: true } {
  let message =
    error instanceof Error ? error.message : "An unknown error occurred.";
  const detail = networkErrorDetail(error);
  if (detail !== undefined && !message.includes(detail)) message += ` (${detail})`;
  return { content: [{ type: "text", text: message }], isError: true };
}

// Set CFX_MCP_DEBUG=1 to log one line per tool call to stderr (the MCP
// client's server log). stdout carries the protocol and is never used.
export function debugEnabled(): boolean {
  return /^(1|true|yes|on)$/i.test(process.env.CFX_MCP_DEBUG ?? "");
}

function logToolCall(name: string, args: unknown, ms: number, result: ToolResult): void {
  let argText = JSON.stringify(args) ?? "";
  if (argText.length > 200) argText = `${argText.slice(0, 200)}...`;
  const outcome = result.isError
    ? `error: ${result.content[0]?.text ?? ""}`
    : `ok (${result.content[0]?.text.length ?? 0} chars)`;
  process.stderr.write(`[cfx-mcp] ${name} ${argText} ${Math.round(ms)}ms ${outcome}\n`);
}

// The one error boundary for tool handlers: anything thrown becomes an
// error result, whether the handler is called by the MCP server or directly.
export function toolHandler<A>(
  handler: (args: A) => Promise<ToolResult>,
  name = "tool",
): (args: A) => Promise<ToolResult> {
  return async (args) => {
    const started = performance.now();
    let result: ToolResult;
    try {
      result = await handler(args);
    } catch (error) {
      result = errorResponse(error);
    }
    if (debugEnabled()) logToolCall(name, args, performance.now() - started, result);
    return result;
  };
}
