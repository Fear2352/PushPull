import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  addQuery,
  clearHistory,
  deleteHistoryEntry,
  listHistory,
} from "@/lib/idb/searchHistory";
import { resetDb, DB_NAME } from "@/lib/idb/db";
import { SEARCH_HISTORY_MAX } from "@/lib/idb/types";

/**
 * Feature 08 — Search history IDB CRUD tests. Uses fake-indexeddb so
 * the real upgrade path (v1 → v2) runs against an in-memory store.
 */

async function reset() {
  await clearHistory().catch(() => {});
  await resetDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe("idb/searchHistory", () => {
  beforeEach(async () => {
    await reset();
  });

  afterEach(async () => {
    await reset();
  });

  it("round-trips a query", async () => {
    await addQuery("chest");
    const list = await listHistory();
    expect(list).toHaveLength(1);
    expect(list[0].query).toBe("chest");
    expect(list[0].id).toBeTruthy();
    expect(list[0].timestamp).toBeGreaterThan(0);
  });

  it("ignores empty and whitespace-only queries", async () => {
    await addQuery("   ");
    await addQuery("");
    expect(await listHistory()).toHaveLength(0);
  });

  it("trims the stored query", async () => {
    await addQuery("   push day   ");
    const list = await listHistory();
    expect(list[0].query).toBe("push day");
  });

  it("dedupes consecutive duplicates by updating the timestamp in place", async () => {
    await addQuery("chest");
    const afterFirst = await listHistory();
    expect(afterFirst).toHaveLength(1);
    const firstId = afterFirst[0].id;
    const firstTs = afterFirst[0].timestamp;

    // Wait a tick so the timestamp can increase.
    await new Promise((resolve) => setTimeout(resolve, 5));

    await addQuery("chest");
    const afterSecond = await listHistory();
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0].id).toBe(firstId);
    expect(afterSecond[0].timestamp).toBeGreaterThanOrEqual(firstTs);
  });

  it("inserts a new entry when the latest differs, even if the query was stored earlier", async () => {
    await addQuery("chest");
    await addQuery("biceps");
    await addQuery("chest");
    const list = await listHistory();
    // Three entries — dedupe only matches the immediately-previous row.
    expect(list).toHaveLength(3);
    expect(list[0].query).toBe("chest");
    expect(list[1].query).toBe("biceps");
    expect(list[2].query).toBe("chest");
  });

  it("sorts results newest-first", async () => {
    await addQuery("first");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await addQuery("second");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await addQuery("third");
    const list = await listHistory();
    expect(list.map((e) => e.query)).toEqual(["third", "second", "first"]);
  });

  it("caps the store at SEARCH_HISTORY_MAX (FIFO eviction)", async () => {
    for (let i = 0; i < SEARCH_HISTORY_MAX + 5; i += 1) {
      await addQuery(`q${i}`);
    }
    const list = await listHistory(SEARCH_HISTORY_MAX + 10);
    expect(list).toHaveLength(SEARCH_HISTORY_MAX);
    // The first five inserts ("q0" … "q4") should have been evicted.
    const queries = list.map((e) => e.query);
    expect(queries).not.toContain("q0");
    expect(queries).not.toContain("q4");
    expect(queries).toContain("q5");
    expect(queries).toContain(`q${SEARCH_HISTORY_MAX + 4}`);
  });

  it("applies the caller-supplied limit", async () => {
    for (let i = 0; i < 6; i += 1) {
      await addQuery(`q${i}`);
    }
    const limited = await listHistory(3);
    expect(limited).toHaveLength(3);
    expect(limited.map((e) => e.query)).toEqual(["q5", "q4", "q3"]);
  });

  it("persists resultCount when supplied and updates it on dedupe", async () => {
    await addQuery("chest", 42);
    expect((await listHistory())[0].resultCount).toBe(42);

    await addQuery("chest", 99);
    expect((await listHistory())[0].resultCount).toBe(99);
  });

  it("deletes a single entry by id", async () => {
    await addQuery("a");
    await addQuery("b");
    const [first] = await listHistory();
    await deleteHistoryEntry(first.id);
    const rest = await listHistory();
    expect(rest.map((e) => e.query)).toEqual(["a"]);
  });

  it("clearHistory empties the store", async () => {
    await addQuery("a");
    await addQuery("b");
    await clearHistory();
    expect(await listHistory()).toEqual([]);
  });
});
