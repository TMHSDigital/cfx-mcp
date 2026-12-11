import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchNativesDb, clearCache, NATIVE_SOURCES } from "../cfx-api.js";

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}

// fetch that serves version `v` of the database, or fails while `down` is set.
function source() {
  const state = { v: 1, down: false };
  const fetchMock = vi.fn(async (url: string) => {
    if (state.down) throw new TypeError("fetch failed");
    return url === NATIVE_SOURCES.cfx
      ? jsonResponse({ CFX: {} })
      : jsonResponse({ [`V${state.v}`]: {} });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { state, fetchMock };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearCache();
});

describe("native database stale fallback (#59)", () => {
  it("serves the previous copy when the hourly refresh fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { state, fetchMock } = source();

    expect(await fetchNativesDb("gta5")).toHaveProperty("V1");
    vi.advanceTimersByTime(HOUR + MIN);
    state.down = true;

    const db = await fetchNativesDb("gta5");

    expect(db).toHaveProperty("V1");
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2); // a refresh was attempted
  });

  it("waits 5 minutes before retrying, then picks up new data", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { state, fetchMock } = source();

    await fetchNativesDb("gta5");
    vi.advanceTimersByTime(HOUR + MIN);
    state.down = true;
    await fetchNativesDb("gta5"); // refresh fails, old copy served
    const callsAfterFailure = fetchMock.mock.calls.length;

    vi.advanceTimersByTime(4 * MIN);
    await fetchNativesDb("gta5");
    expect(fetchMock.mock.calls.length).toBe(callsAfterFailure); // no retry yet

    state.down = false;
    state.v = 2;
    vi.advanceTimersByTime(2 * MIN);
    expect(await fetchNativesDb("gta5")).toHaveProperty("V2");
  });

  it("gives every concurrent caller the previous copy during a failed refresh", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { state } = source();

    await fetchNativesDb("gta5");
    vi.advanceTimersByTime(HOUR + MIN);
    state.down = true;

    const results = await Promise.all([
      fetchNativesDb("gta5"),
      fetchNativesDb("gta5"),
      fetchNativesDb("gta5"),
    ]);

    for (const db of results) expect(db).toHaveProperty("V1");
  });

  it("still fails when nothing was ever loaded", async () => {
    const { state } = source();
    state.down = true;

    await expect(fetchNativesDb("gta5")).rejects.toThrow("fetch failed");
  });
});
