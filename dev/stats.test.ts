// Reading statistics: node --test dev/stats.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { computeStats } from "../src/lib/stats.ts";
import type { Book } from "../src/lib/types.ts";

const book = (date: Date | null, pages = 20, completed = true, page = pages) =>
  ({ media: { pagesCount: pages }, readProgress: date && { page, completed, readDate: date.toISOString() } }) as unknown as Book;
const NOW = new Date(2026, 11, 20, 9);
const on = (y: number, m: number, d: number, h = 23) => new Date(y, m - 1, d, h, 30);

test("counts months, year and pages", () => {
  const s = computeStats([book(on(2026, 12, 1)), book(on(2026, 12, 2), 30, false, 10), book(on(2026, 1, 31)), book(on(2025, 12, 31)), book(null)], NOW);
  assert.equal(s.months.length, 12);
  assert.equal(s.months[0].key, "2026-01");
  assert.deepEqual(s.months[11], { key: "2026-12", books: 1, pages: 30 });
  assert.equal(s.booksThisYear, 2);
  assert.equal(s.pagesThisYear, 50);
});

test("streaks use local days and survive a day not read yet", () => {
  const s = computeStats([book(on(2026, 12, 19)), book(on(2026, 12, 18, 0)), book(on(2026, 12, 17)), book(on(2026, 12, 10)), book(on(2026, 12, 10))], NOW);
  assert.equal(s.streak, 3);
  assert.equal(computeStats([book(on(2026, 12, 18))], NOW).streak, 0);
  // Across the US clock changes, where a day has 23 or 25 hours.
  const nov = [30, 31].map((d) => book(on(2026, 10, d))).concat([1, 2, 3].map((d) => book(on(2026, 11, d))));
  assert.equal(computeStats(nov, NOW).longestStreak, 5);
});

test("nothing read", () => {
  const s = computeStats([], NOW);
  assert.equal(s.streak + s.longestStreak + s.booksThisYear, 0);
});
