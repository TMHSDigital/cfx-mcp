// docs.fivem.net is built with Hugo from github.com/citizenfx/fivem-docs.
// A page at https://docs.fivem.net/docs/<path>/ is the Markdown file
// content/docs/<path>/_index.md (a section) or content/docs/<path>.md (a
// leaf page). URLs keep the file name's case. Reading the Markdown source
// avoids scraping the rendered HTML.

import { fetchLimited, getCached, parseJson, setCached } from "./cfx-api.js";

export const DOCS_SITE = "https://docs.fivem.net/docs/";
const DOCS_REPO = "citizenfx/fivem-docs";
const DOCS_BRANCH = "master";
export const DOCS_TREE_URL = `https://api.github.com/repos/${DOCS_REPO}/git/trees/${DOCS_BRANCH}?recursive=1`;
export const DOCS_RAW_BASE = `https://raw.githubusercontent.com/${DOCS_REPO}/${DOCS_BRANCH}/`;
const DOCS_BLOB_BASE = `https://github.com/${DOCS_REPO}/blob/${DOCS_BRANCH}/`;
const CONTENT_ROOT = "content/docs/";

const TREE_TIMEOUT_MS = 15_000;
const TREE_MAX_BYTES = 5 * 1024 * 1024; // the tree listing is about 1 MB
const PAGE_TIMEOUT_MS = 10_000;
const PAGE_MAX_BYTES = 2 * 1024 * 1024; // the largest page is about 400 KB

export interface DocsPageRef {
  // Path below docs/, e.g. "scripting-reference/events/list/gameEventTriggered".
  // Empty for the docs home page.
  path: string;
  // Repository file, e.g. "content/docs/scripting-reference/events/list/gameEventTriggered.md".
  file: string;
}

export function docsUrl(path: string): string {
  return path === "" ? DOCS_SITE : `${DOCS_SITE}${path}/`;
}

// Page path for a repository file, or undefined if it is not a docs page.
export function pagePathForFile(file: string): string | undefined {
  if (!file.startsWith(CONTENT_ROOT) || !file.endsWith(".md")) return undefined;
  const rel = file.slice(CONTENT_ROOT.length, -".md".length);
  if (rel === "_index") return "";
  return rel.endsWith("/_index") ? rel.slice(0, -"/_index".length) : rel;
}

interface GitTree {
  tree?: Array<{ path: string; type: string }>;
  truncated?: boolean;
}

// Every docs page, from one listing of the repository tree. Cached for an
// hour like the native databases.
export async function fetchDocsIndex(): Promise<DocsPageRef[]> {
  const key = "docs:index";
  const hit = getCached<DocsPageRef[]>(key);
  if (hit !== undefined) return hit;

  const res = await fetchLimited(DOCS_TREE_URL, {
    timeoutMs: TREE_TIMEOUT_MS,
    maxBytes: TREE_MAX_BYTES,
    headers: { accept: "application/vnd.github+json" },
  });
  if (!res.ok) {
    throw new Error(`Failed to list the docs pages: HTTP ${res.status} from ${DOCS_TREE_URL}`);
  }
  const tree = parseJson(res) as GitTree;
  const pages: DocsPageRef[] = [];
  for (const entry of tree.tree ?? []) {
    if (entry.type !== "blob") continue;
    const path = pagePathForFile(entry.path);
    if (path !== undefined) pages.push({ path, file: entry.path });
  }
  pages.sort((a, b) => a.path.localeCompare(b.path));
  setCached(key, pages);
  return pages;
}

export class DocsInputError extends Error {}

// Turns a docs.fivem.net URL or a bare path into a page path:
// "https://docs.fivem.net/docs/scripting-reference/events/#x" becomes
// "scripting-reference/events". Throws DocsInputError for anything else.
export function normalizeDocsPath(input: string): string {
  let text = input.trim();
  const url = /^https?:\/\/([^/]+)(\/[^?#]*)?/i.exec(text);
  if (url !== null) {
    if (url[1].toLowerCase() !== "docs.fivem.net") {
      throw new DocsInputError(`Only docs.fivem.net pages can be read, not ${url[1]}.`);
    }
    text = url[2] ?? "/";
  }
  text = text.replace(/[?#].*$/, "").replace(/^\/+/, "").replace(/\/+$/, "");
  text = text.replace(/^docs(\/|$)/i, "");
  if (text.split("/").some((segment) => segment === ".." || segment === ".")) {
    throw new DocsInputError(`Invalid docs path "${input}".`);
  }
  if (!/^[A-Za-z0-9_\-/.]*$/.test(text)) {
    throw new DocsInputError(`Invalid docs path "${input}": use a docs.fivem.net URL or a path like scripting-reference/events.`);
  }
  return text.replace(/\.md$/i, "").replace(/\/_index$/i, "");
}

// Finds the page for a path, ignoring case. Also handles the common alias
// form that repeats the last folder (resource-manifest/resource-manifest).
export function findDocsPage(index: DocsPageRef[], path: string): DocsPageRef | undefined {
  const lookup = (p: string) => index.find((page) => page.path.toLowerCase() === p.toLowerCase());
  const direct = lookup(path);
  if (direct !== undefined) return direct;
  const segments = path.split("/");
  const last = segments.length;
  if (last >= 2 && segments[last - 1].toLowerCase() === segments[last - 2].toLowerCase()) {
    return lookup(segments.slice(0, -1).join("/"));
  }
  return undefined;
}

// Splits a path into lowercase words: "events/list/gameEventTriggered" gives
// events, list, game, event, triggered.
function pathWords(path: string): string[] {
  return path
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
}

// A path word matches a query word that starts it ("mani" in "manifest"),
// or that it starts, so plurals and suffixes still match ("manifests"
// finds "manifest"). Very short words only match from the query side.
function wordsMatch(word: string, term: string): boolean {
  return word.startsWith(term) || (word.length >= 4 && term.startsWith(word));
}

// Ranks pages by how many query words their path contains: a word in the
// page's own name counts more than one in its folders.
export function searchDocsIndex(
  index: DocsPageRef[],
  query: string,
  limit = 10,
): { total: number; results: DocsPageRef[] } {
  const terms = pathWords(query);
  if (terms.length === 0) return { total: 0, results: [] };

  const scored: Array<{ page: DocsPageRef; score: number }> = [];
  for (const page of index) {
    const segments = page.path.split("/");
    const nameWords = pathWords(segments[segments.length - 1]);
    const folderWords = pathWords(segments.slice(0, -1).join("/"));
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      if (nameWords.some((w) => w === term)) score += 4;
      else if (nameWords.some((w) => wordsMatch(w, term))) score += 3;
      else if (folderWords.some((w) => wordsMatch(w, term))) score += 1;
      else continue;
      matched++;
    }
    if (matched === 0) continue;
    // Pages matching every word first, then by score, then shorter paths.
    score += matched === terms.length ? 100 : 0;
    scored.push({ page, score });
  }
  scored.sort(
    (a, b) => b.score - a.score || a.page.path.length - b.page.path.length || a.page.path.localeCompare(b.page.path),
  );
  return { total: scored.length, results: scored.slice(0, limit).map((s) => s.page) };
}

// The closest pages to a path that was not found.
export function suggestDocsPages(index: DocsPageRef[], path: string, limit = 5): DocsPageRef[] {
  return searchDocsIndex(index, path.replace(/\//g, " "), limit).results;
}

// ---- Page content ----

export interface DocsPage {
  title: string;
  markdown: string;
}

const ALERT_LABELS: Record<string, string> = {
  warning: "Warning",
  danger: "Important",
  success: "Note",
  info: "Note",
  primary: "Note",
};

function attr(args: string, name: string): string | undefined {
  return new RegExp(`${name}="([^"]*)"`).exec(args)?.[1];
}

// Renders the Hugo shortcodes the docs use as plain Markdown.
export function renderShortcodes(markdown: string): string {
  return markdown.replace(
    /\{\{([<%])(\/\*)?\s*(\/?)([A-Za-z_][\w-]*)([^}]*?)\s*(\*\/)?([%>])\}\}/g,
    (whole, open: string, escOpen: string | undefined, closing: string, name: string, args: string, escClose: string | undefined, close: string) => {
      // {{%/* x */%}} is how the docs show a shortcode literally.
      if (escOpen !== undefined && escClose !== undefined) {
        return `{{${open} ${closing}${name}${args} ${close}}}`;
      }
      if (closing === "/") return "";
      switch (name) {
        case "native_link": {
          const native = /"([^"]+)"/.exec(args)?.[1];
          return native !== undefined ? `\`${native}\`` : "";
        }
        case "alert": {
          const label = attr(args, "title") ?? ALERT_LABELS[attr(args, "color") ?? attr(args, "theme") ?? ""] ?? "Note";
          return `**${label}:** `;
        }
        case "youtube": {
          const id = attr(args, "id");
          return id !== undefined ? `[Video](https://www.youtube.com/watch?v=${id})` : "";
        }
        case "video": {
          const src = attr(args, "src");
          return src !== undefined ? `[Video](${src})` : "";
        }
        case "code": {
          const file = attr(args, "file");
          return file !== undefined ? `[Code example](${DOCS_BLOB_BASE}${file.replace(/^\//, "")})` : "";
        }
        case "rmv2":
          // The current fx_version (the newest one the manifest reference lists).
          return "cerulean";
        default:
          void whole;
          return "";
      }
    },
  );
}

// Splits YAML front matter from the body and reads its title.
export function parseDocsMarkdown(source: string, fallbackTitle: string): DocsPage {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  let title = fallbackTitle;
  let body = text;
  if (fm !== null) {
    body = text.slice(fm[0].length);
    const line = /^title:\s*(.+)$/m.exec(fm[1]);
    if (line !== null) title = line[1].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { title, markdown: renderShortcodes(body).replace(/\n{3,}/g, "\n\n").trim() };
}

export async function fetchDocsPage(page: DocsPageRef): Promise<DocsPage> {
  const key = `docs:page:${page.file}`;
  const hit = getCached<DocsPage>(key);
  if (hit !== undefined) return hit;

  const url = `${DOCS_RAW_BASE}${page.file}`;
  const res = await fetchLimited(url, { timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_MAX_BYTES });
  if (!res.ok) throw new Error(`Failed to fetch docs page: HTTP ${res.status} from ${url}`);
  const segments = page.path.split("/");
  const source = new TextDecoder().decode(res.bytes);
  const parsed = parseDocsMarkdown(source, segments[segments.length - 1] || "FiveM docs");
  setCached(key, parsed);
  return parsed;
}

export function docsSourceUrl(page: DocsPageRef): string {
  return `${DOCS_BLOB_BASE}${page.file}`;
}
