import { z } from "zod";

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

function getCached<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (entry && Date.now() < entry.expiresAt) return entry.data as T;
  return undefined;
}

function setCached<T>(key: string, data: T): void {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

export function clearCache(): void {
  cache.clear();
}

export interface FetchedBody {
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
  }: { timeoutMs: number; maxBytes: number; headers?: Record<string, string> },
): Promise<FetchedBody> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, {
      signal,
      headers: { "User-Agent": "cfx-mcp/0.1.0", ...headers },
    });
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
    return { ok: res.ok, status: res.status, bytes };
  } catch (error) {
    if (signal.aborted) {
      throw new Error(
        `Request to ${url} timed out after ${timeoutMs / 1000} seconds.`,
      );
    }
    throw error;
  }
}

export function parseJson(body: FetchedBody): unknown {
  return JSON.parse(new TextDecoder().decode(body.bytes));
}

export const NativeParamSchema = z.object({
  name: z.string(),
  type: z.string(),
  description: z.string().optional(),
});

export const NativeEntrySchema = z.object({
  name: z.string().optional(),
  apiset: z.string().optional(),
  hash: z.string().optional(),
  jhash: z.string().optional(),
  params: z.array(NativeParamSchema).optional(),
  return_type: z.string().optional(),
  description: z.string().optional(),
  results: z.string().optional(),
  examples: z
    .array(z.object({ lang: z.string(), code: z.string() }))
    .optional(),
});

export type NativeEntry = z.infer<typeof NativeEntrySchema>;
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

// Game natives plus the CFX natives, keyed by namespace. Cached per game.
export async function fetchNativesDb(game: Game = "gta5"): Promise<NativesDb> {
  const key = `natives:${game}`;
  const hit = getCached<NativesDb>(key);
  if (hit !== undefined) return hit;

  const [gameDb, cfxDb] = await Promise.all([
    fetchNativesFile(NATIVE_SOURCES[game]),
    fetchNativesFile(NATIVE_SOURCES.cfx),
  ]);
  const data: NativesDb = { ...gameDb, ...cfxDb };
  setCached(key, data);
  return data;
}

// Native names are UPPER_SNAKE_CASE in the databases, but Lua, JS and C#
// call them in PascalCase (GetEntityCoords). Compare names with case and
// underscores removed so every form matches.
function normalizeName(name: string): string {
  return name.toUpperCase().replace(/_/g, "");
}

export function lookupNative(
  db: NativesDb,
  query: string,
): NativeEntry | NativeEntry[] | null {
  const q = query.trim();
  const isHash = /^0x[0-9A-Fa-f]{8,16}$/.test(q);

  if (isHash) {
    const upper = "0x" + q.slice(2).toUpperCase();
    for (const ns of Object.values(db)) {
      const entry = ns[upper];
      if (entry) return { ...entry, hash: upper };
    }
    // Fall back to the Jenkins (joaat) hash some tools and older docs use.
    for (const ns of Object.values(db)) {
      for (const [hash, entry] of Object.entries(ns)) {
        if (entry.jhash?.toUpperCase() === upper.toUpperCase()) {
          return { ...entry, hash };
        }
      }
    }
    return null;
  }

  const qUpper = q.toUpperCase();
  const qNorm = normalizeName(q);
  const entries = Object.values(db).flatMap((ns) => Object.entries(ns));

  // Exact name match first: as written, then ignoring case and underscores.
  // A name can exist more than once (e.g. GET_ENTITY_COORDS as a client
  // game native and as a server-side CFX native); return all of them then.
  const exactPasses: Array<(name: string) => boolean> = [
    (name) => name.toUpperCase() === qUpper,
    (name) => normalizeName(name) === qNorm,
  ];
  for (const isMatch of exactPasses) {
    const exact = entries
      .filter(([, entry]) => entry.name !== undefined && isMatch(entry.name))
      .map(([hash, entry]) => ({ ...entry, hash }));
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return exact;
  }

  // Partial name search - cap at 20 results
  const matches: NativeEntry[] = [];
  for (const [hash, entry] of entries) {
    if (entry.name && normalizeName(entry.name).includes(qNorm)) {
      matches.push({ ...entry, hash });
      if (matches.length >= 20) return matches;
    }
  }
  return matches.length > 0 ? matches : null;
}

// Only allow plain IP or hostname - no URL schemes, paths, or ports in the host field.
export function isValidHost(host: string): boolean {
  const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  const HOSTNAME = /^[a-zA-Z0-9]([a-zA-Z0-9\-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9\-]*[a-zA-Z0-9])?)*$/;
  const IPV6 = /^\[([0-9a-fA-F:]+)\]$/;
  if (IPV4.test(host) || IPV6.test(host)) return true;
  // DNS limits: 253 characters in total, 63 per label.
  return (
    host.length <= 253 &&
    HOSTNAME.test(host) &&
    host.split(".").every((label) => label.length <= 63)
  );
}

export function errorResponse(error: unknown): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
} {
  const message =
    error instanceof Error ? error.message : "An unknown error occurred.";
  return { content: [{ type: "text", text: message }], isError: true };
}
