import { describe, it, expect, vi, afterEach } from "vitest";
import { clearCache } from "../../utils/cfx-api.js";
import {
  DOCS_RAW_BASE,
  DOCS_TREE_URL,
  findDocsPage,
  normalizeDocsPath,
  pagePathForFile,
  parseDocsMarkdown,
  renderShortcodes,
  searchDocsIndex,
  type DocsPageRef,
} from "../../utils/docs.js";
import { DOCS_PAGE_CHARS, getDocsPageHandler } from "../getDocsPage.js";

// Layout of the real repository: sections are _index.md, leaf pages are
// <name>.md, and file names keep their case.
const TREE = {
  truncated: false,
  tree: [
    { path: "content/docs/_index.md", type: "blob" },
    { path: "content/docs/scripting-reference", type: "tree" },
    { path: "content/docs/scripting-reference/_index.md", type: "blob" },
    { path: "content/docs/scripting-reference/resource-manifest/_index.md", type: "blob" },
    { path: "content/docs/scripting-reference/events/list/_index.md", type: "blob" },
    { path: "content/docs/scripting-reference/events/list/gameEventTriggered.md", type: "blob" },
    { path: "content/docs/scripting-reference/onesync/_index.md", type: "blob" },
    { path: "content/docs/cookbook/2020/11/27/routing-buckets-split-game-state.md", type: "blob" },
    { path: "content/docs/server-manual/setting-up-a-server/_index.md", type: "blob" },
    { path: "static/examples/manifest/fxmanifest.lua", type: "blob" },
    { path: "README.md", type: "blob" },
  ],
};

const INDEX: DocsPageRef[] = TREE.tree
  .filter((e) => e.type === "blob")
  .flatMap((e) => {
    const path = pagePathForFile(e.path);
    return path === undefined ? [] : [{ path, file: e.path }];
  });

const MANIFEST_PAGE = `---
title: Resource manifest
weight: 410
aliases:
  - /docs/scripting-reference/resource-manifest/resource-manifest/
---

The current FXv2 resource version is **{{% rmv2 %}}**.

{{% alert color="warning" title="Deprecated" %}}
Use fxmanifest.lua.
{{% /alert %}}

See {{% native_link "GET_RESOURCE_METADATA" %}}.

{{% code file="/static/examples/manifest/fxmanifest.lua" language="lua" %}}
`;

function stubDocs(pages: Record<string, string>, treeStatus = 200) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === DOCS_TREE_URL) {
      return new Response(JSON.stringify(TREE), { status: treeStatus });
    }
    const file = url.startsWith(DOCS_RAW_BASE) ? url.slice(DOCS_RAW_BASE.length) : undefined;
    if (file !== undefined && pages[file] !== undefined) return new Response(pages[file]);
    return new Response("404: Not Found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function parse(result: { content: Array<{ text: string }> }) {
  return JSON.parse(result.content[0].text);
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearCache();
});

describe("docs paths", () => {
  it("maps repository files to page paths", () => {
    expect(pagePathForFile("content/docs/_index.md")).toBe("");
    expect(pagePathForFile("content/docs/scripting-reference/onesync/_index.md")).toBe("scripting-reference/onesync");
    expect(pagePathForFile("content/docs/scripting-reference/events/list/gameEventTriggered.md")).toBe(
      "scripting-reference/events/list/gameEventTriggered",
    );
    expect(pagePathForFile("static/examples/manifest/fxmanifest.lua")).toBeUndefined();
    expect(pagePathForFile("README.md")).toBeUndefined();
  });

  it("accepts docs.fivem.net URLs and bare paths", () => {
    expect(normalizeDocsPath("https://docs.fivem.net/docs/scripting-reference/onesync/#state-bags")).toBe(
      "scripting-reference/onesync",
    );
    expect(normalizeDocsPath("/docs/scripting-reference/onesync/")).toBe("scripting-reference/onesync");
    expect(normalizeDocsPath("scripting-reference/onesync")).toBe("scripting-reference/onesync");
    expect(normalizeDocsPath("https://docs.fivem.net/docs/")).toBe("");
  });

  it("rejects other hosts, traversal and odd characters", () => {
    expect(() => normalizeDocsPath("https://example.com/docs/x/")).toThrow("Only docs.fivem.net");
    expect(() => normalizeDocsPath("scripting-reference/../../secrets")).toThrow("Invalid docs path");
    expect(() => normalizeDocsPath("scripting reference")).toThrow("Invalid docs path");
  });

  it("finds pages ignoring case, and resolves the repeated-folder alias", () => {
    expect(findDocsPage(INDEX, "scripting-reference/events/list/gameeventtriggered")?.file).toBe(
      "content/docs/scripting-reference/events/list/gameEventTriggered.md",
    );
    expect(findDocsPage(INDEX, "scripting-reference/resource-manifest/resource-manifest")?.path).toBe(
      "scripting-reference/resource-manifest",
    );
    expect(findDocsPage(INDEX, "scripting-reference/nope")).toBeUndefined();
  });
});

describe("searchDocsIndex", () => {
  it("ranks pages whose name holds every word first", () => {
    expect(searchDocsIndex(INDEX, "resource manifest").results[0].path).toBe("scripting-reference/resource-manifest");
    expect(searchDocsIndex(INDEX, "routing buckets").results[0].path).toBe(
      "cookbook/2020/11/27/routing-buckets-split-game-state",
    );
  });

  it("splits camelCase page names into words", () => {
    expect(searchDocsIndex(INDEX, "game event triggered").results[0].path).toBe(
      "scripting-reference/events/list/gameEventTriggered",
    );
  });

  it("returns nothing for unrelated words", () => {
    expect(searchDocsIndex(INDEX, "submarine")).toEqual({ total: 0, results: [] });
  });
});

describe("page content", () => {
  it("reads the title and renders shortcodes", () => {
    const page = parseDocsMarkdown(MANIFEST_PAGE, "fallback");
    expect(page.title).toBe("Resource manifest");
    expect(page.markdown).toBe(
      [
        "The current FXv2 resource version is **cerulean**.",
        "",
        "**Deprecated:** \nUse fxmanifest.lua.",
        "",
        "See `GET_RESOURCE_METADATA`.",
        "",
        "[Code example](https://github.com/citizenfx/fivem-docs/blob/master/static/examples/manifest/fxmanifest.lua)",
      ].join("\n"),
    );
  });

  it("renders the other shortcode forms the docs use", () => {
    expect(renderShortcodes('{{% youtube id="abc" %}}')).toBe("[Video](https://www.youtube.com/watch?v=abc)");
    expect(renderShortcodes('{{% video src="https://x/v.mp4" %}}')).toBe("[Video](https://x/v.mp4)");
    expect(renderShortcodes('{{< alert title="Tip" color="info" >}}x{{< /alert >}}')).toBe("**Tip:** x");
    expect(renderShortcodes('{{% alert theme="warning" %}}x{{% /alert %}}')).toBe("**Warning:** x");
    expect(renderShortcodes("a{{% article-nav %}}b")).toBe("ab");
    // The contributing guide shows shortcodes literally with /* */.
    expect(renderShortcodes('{{%/* native_link "X" */%}}')).toBe('{{% native_link "X" %}}');
  });

  it("uses the fallback title without front matter", () => {
    expect(parseDocsMarkdown("# Hi\r\n\r\n\r\n\r\ntext", "events").title).toBe("events");
    expect(parseDocsMarkdown("# Hi\r\n\r\n\r\n\r\ntext", "events").markdown).toBe("# Hi\n\ntext");
  });
});

describe("cfx_getDocsPage", () => {
  it("returns a page by URL with title, links and content", async () => {
    stubDocs({ "content/docs/scripting-reference/resource-manifest/_index.md": MANIFEST_PAGE });
    const out = parse(
      await getDocsPageHandler({
        page: "https://docs.fivem.net/docs/scripting-reference/resource-manifest/resource-manifest/",
      }),
    );

    expect(out).toMatchObject({
      title: "Resource manifest",
      url: "https://docs.fivem.net/docs/scripting-reference/resource-manifest/",
      source:
        "https://github.com/citizenfx/fivem-docs/blob/master/content/docs/scripting-reference/resource-manifest/_index.md",
      offset: 0,
      truncated: false,
    });
    expect(out.content).toContain("**cerulean**");
    expect(out).not.toHaveProperty("next_offset");
  });

  it("returns long pages in parts", async () => {
    const body = "x".repeat(DOCS_PAGE_CHARS + 100);
    stubDocs({ "content/docs/scripting-reference/onesync/_index.md": `---\ntitle: OneSync\n---\n${body}` });

    const first = parse(await getDocsPageHandler({ page: "scripting-reference/onesync" }));
    expect(first).toMatchObject({ truncated: true, next_offset: DOCS_PAGE_CHARS, total_chars: body.length });
    expect(first.content).toHaveLength(DOCS_PAGE_CHARS);

    const second = parse(await getDocsPageHandler({ page: "scripting-reference/onesync", offset: first.next_offset }));
    expect(second).toMatchObject({ truncated: false, offset: DOCS_PAGE_CHARS });
    expect(second.content).toHaveLength(100);
  });

  it("searches pages by keyword", async () => {
    stubDocs({});
    const out = parse(await getDocsPageHandler({ query: "onesync" }));
    expect(out).toMatchObject({ query: "onesync", total_matches: 1 });
    expect(out.results).toEqual([
      { path: "scripting-reference/onesync", url: "https://docs.fivem.net/docs/scripting-reference/onesync/" },
    ]);
  });

  it("suggests close pages, best first, when a path is not found", async () => {
    stubDocs({});
    const result = await getDocsPageHandler({ page: "scripting-reference/resource-manifests" });
    expect(result).toHaveProperty("isError", true);
    expect(result.content[0].text).toContain(
      "Closest pages: https://docs.fivem.net/docs/scripting-reference/resource-manifest/,",
    );
  });

  it("needs exactly one of page and query", async () => {
    for (const args of [{}, { page: "a", query: "b" }]) {
      const result = await getDocsPageHandler(args);
      expect(result).toHaveProperty("isError", true);
      expect(result.content[0].text).toContain("either page");
    }
  });

  it("rejects non-docs URLs before any request", async () => {
    const fetchMock = stubDocs({});
    const result = await getDocsPageHandler({ page: "https://example.com/docs/x" });
    expect(result).toHaveProperty("isError", true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a failed tree listing", async () => {
    stubDocs({}, 403);
    const result = await getDocsPageHandler({ query: "events" });
    expect(result).toHaveProperty("isError", true);
    expect(result.content[0].text).toContain("HTTP 403");
  });

  it("lists the docs tree once and caches pages", async () => {
    const fetchMock = stubDocs({ "content/docs/scripting-reference/onesync/_index.md": "---\ntitle: OneSync\n---\nx" });
    await getDocsPageHandler({ page: "scripting-reference/onesync" });
    await getDocsPageHandler({ page: "scripting-reference/onesync" });
    await getDocsPageHandler({ query: "events" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
