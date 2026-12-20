// Reading statistics from Komga's read dates. Komga keeps one date per book
// (the last time its progress changed), so a re-read moves a book, and days
// in the middle of a long book aren't recorded.
import type { Book } from "./types";

export interface Month {
  /** "2026-12" */
  key: string;
  books: number;
  pages: number;
}
export interface Stats {
  months: Month[];
  booksThisYear: number;
  pagesThisYear: number;
  /** Days in a row with reading, ending today or yesterday. */
  streak: number;
  longestStreak: number;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Local calendar day, "2026-12-20". */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);

export function computeStats(books: Book[], now = new Date(), monthCount = 12): Stats {
  const months: Month[] = [];
  for (let i = monthCount - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: dayKey(d).slice(0, 7), books: 0, pages: 0 });
  }
  const byKey = new Map(months.map((m) => [m.key, m]));
  const days = new Set<string>();
  let booksThisYear = 0;
  let pagesThisYear = 0;
  for (const b of books) {
    const rp = b.readProgress;
    if (!rp?.readDate) continue;
    const when = new Date(rp.readDate);
    if (Number.isNaN(when.getTime())) continue;
    const day = dayKey(when);
    days.add(day);
    const pages = rp.completed ? b.media.pagesCount : rp.page;
    const month = byKey.get(day.slice(0, 7));
    if (month) {
      month.pages += pages;
      if (rp.completed) month.books++;
    }
    if (when.getFullYear() === now.getFullYear()) {
      pagesThisYear += pages;
      if (rp.completed) booksThisYear++;
    }
  }

  const runEndingAt = (d: Date) => {
    let n = 0;
    while (days.has(dayKey(addDays(d, -n)))) n++;
    return n;
  };
  const streak = runEndingAt(now) || runEndingAt(addDays(now, -1));
  let longestStreak = 0;
  for (const k of days) {
    const [y, m, d] = k.split("-").map(Number);
    const day = new Date(y, m - 1, d, 12);
    if (!days.has(dayKey(addDays(day, 1)))) longestStreak = Math.max(longestStreak, runEndingAt(day));
  }
  return { months, booksThisYear, pagesThisYear, streak, longestStreak };
}
