import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  errorResponse,
  fetchLimited,
  parseJson,
  textResult,
  toolHandler,
  type ToolResult,
} from "../utils/cfx-api.js";

const DISCOURSE_SEARCH = "https://forum.cfx.re/search.json";
const SEARCH_TIMEOUT_MS = 10_000;
const SEARCH_MAX_BYTES = 2 * 1024 * 1024;

// Shape of forum.cfx.re/search.json (checked live): topics carry no
// poster data; the matching posts, with username, are in posts[].
interface DiscourseSearchResult {
  topics?: Array<{
    id: number;
    title: string;
    slug: string;
    created_at: string;
    reply_count: number;
    tags?: string[];
  }>;
  posts?: Array<{
    topic_id: number;
    post_number: number;
    username: string;
  }>;
}

const inputSchema = {
  query: z
    .string()
    .trim()
    .min(1)
    .describe(
      "Search terms for cfx.re community releases (e.g. 'vehicle spawn menu', 'esx banking', 'vrp framework').",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .default(10)
    .describe("Maximum number of releases to return (1-20, default 10)."),
};

async function searchReleases({
  query,
  limit,
}: {
  query: string;
  limit: number;
}): Promise<ToolResult> {
  const params = new URLSearchParams({
    q: `${query} category:releases`,
  });
  const url = `${DISCOURSE_SEARCH}?${params.toString()}`;

  const res = await fetchLimited(url, {
    timeoutMs: SEARCH_TIMEOUT_MS,
    maxBytes: SEARCH_MAX_BYTES,
    headers: { Accept: "application/json" },
  });

  if (!res.ok) {
    return errorResponse(
      new Error(
        `cfx.re Discourse search API returned HTTP ${res.status}. The forum may be temporarily unavailable.`,
      ),
    );
  }

  const data = parseJson(res) as DiscourseSearchResult;

  // The release author is whoever wrote post #1 of the topic. Search only
  // returns the posts that matched, so post #1 may be missing.
  const authors = new Map<number, string>();
  for (const post of data.posts ?? []) {
    if (post.post_number === 1) authors.set(post.topic_id, post.username);
  }

  const topics = (data.topics ?? []).slice(0, limit).map((t) => ({
    title: t.title,
    url: `https://forum.cfx.re/t/${t.slug}/${t.id}`,
    author: authors.get(t.id) ?? "unknown",
    created_at: t.created_at,
    reply_count: t.reply_count,
    tags: t.tags ?? [],
  }));

  if (topics.length === 0) {
    return {
      content: [
        {
          type: "text",
          text: `No releases found on cfx.re matching "${query}".`,
        },
      ],
    };
  }

  return textResult(topics);
}

export const searchReleasesHandler = toolHandler(searchReleases, "cfx_searchReleases");

export function register(server: McpServer): void {
  server.registerTool(
    "cfx_searchReleases",
    {
      title: "Search cfx.re releases",
      description:
        "Search the cfx.re community releases forum via the Discourse search API. Returns matching topic titles, authors, dates, reply counts, and links. No API key required.",
      inputSchema,
      // Read-only lookups against outside services; safe to repeat.
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
    },
    searchReleasesHandler,
  );
}
