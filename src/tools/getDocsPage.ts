import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { errorResponse, textResult, toolHandler } from "../utils/cfx-api.js";
import {
  DocsInputError,
  docsSourceUrl,
  docsUrl,
  fetchDocsIndex,
  fetchDocsPage,
  findDocsPage,
  normalizeDocsPath,
  searchDocsIndex,
  suggestDocsPages,
} from "../utils/docs.js";

// Enough for most pages in one call; long reference pages are read in parts.
export const DOCS_PAGE_CHARS = 40_000;

const inputSchema = {
  page: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "A docs.fivem.net page: its URL (https://docs.fivem.net/docs/scripting-reference/events/) or path (scripting-reference/events). Give page or query.",
    ),
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Keywords to find pages by their path, e.g. 'resource manifest', 'routing buckets', 'onesync'. Give page or query.",
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("For long pages: the character to start from (use next_offset from the previous call)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(25)
    .default(10)
    .describe("For query: number of pages to return (default 10, max 25)."),
};

interface GetDocsPageArgs {
  page?: string;
  query?: string;
  offset?: number;
  limit?: number;
}

export const getDocsPageHandler = toolHandler(
  async ({ page, query, offset = 0, limit = 10 }: GetDocsPageArgs) => {
    if ((page === undefined) === (query === undefined)) {
      return errorResponse(new Error("Give either page (a docs URL or path) or query (keywords), not both."));
    }

    let path: string | undefined;
    if (page !== undefined) {
      try {
        path = normalizeDocsPath(page);
      } catch (error) {
        if (error instanceof DocsInputError) return errorResponse(error);
        throw error;
      }
    }

    const index = await fetchDocsIndex();

    if (query !== undefined) {
      const found = searchDocsIndex(index, query, limit);
      return textResult({
        query,
        total_matches: found.total,
        shown: found.results.length,
        results: found.results.map((p) => ({ path: p.path, url: docsUrl(p.path) })),
        ...(found.total === 0 ? { hint: "Try other words; pages are matched by their path." } : {}),
      });
    }

    const ref = findDocsPage(index, path as string);
    if (ref === undefined) {
      const suggestions = suggestDocsPages(index, path as string).map((p) => docsUrl(p.path));
      return errorResponse(
        new Error(
          `No docs page at "${path}".${suggestions.length > 0 ? ` Closest pages: ${suggestions.join(", ")}` : ""}`,
        ),
      );
    }

    const doc = await fetchDocsPage(ref);
    const total = doc.markdown.length;
    const start = Math.min(offset, total);
    const end = Math.min(start + DOCS_PAGE_CHARS, total);
    return textResult({
      title: doc.title,
      url: docsUrl(ref.path),
      source: docsSourceUrl(ref),
      total_chars: total,
      offset: start,
      truncated: end < total,
      ...(end < total ? { next_offset: end } : {}),
      content: doc.markdown.slice(start, end),
    });
  },
  "cfx_getDocsPage",
);

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_getDocsPage",
    {
      title: "Read or search the FiveM docs",
      description:
        "Read a docs.fivem.net page (events, convars, OneSync, the resource manifest, server and scripting manuals) as Markdown, or find pages by keyword. Pass page (URL or path) or query. Long pages come in 40,000-character parts: call again with next_offset. Pages come from the docs' source repository (citizenfx/fivem-docs) and are cached for an hour. No API key required.",
      inputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
    },
    getDocsPageHandler,
  );
}
