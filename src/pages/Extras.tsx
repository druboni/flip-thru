import { useState } from "react";
import { Link } from "react-router-dom";
import { BookCard, Shelf, Status } from "../components/Cards";
import { komga, pageThumb } from "../lib/api";
import { type Bookmark, bookmarks, removeBookmark } from "../lib/bookmarks";
import { computeStats, type Month } from "../lib/stats";
import { useAsync, useServer, useServers } from "../lib/store";
import type { Book } from "../lib/types";

// ---------- Bookmarks ----------

export function Bookmarks() {
  const { servers } = useServers();
  const known = new Set(servers.map((s) => s.id));
  const list = bookmarks.use().filter((b) => known.has(b.serverId));
  const books = new Map<string, Bookmark[]>();
  for (const b of [...list].sort((a, b) => b.addedAt - a.addedAt)) {
    const k = `${b.serverId}/${b.bookId}`;
    books.set(k, [...(books.get(k) ?? []), b]);
  }
  return (
    <div className="page">
      <h1>
        Bookmarks <span className="count">{list.length}</span>
      </h1>
      {list.length === 0 && <div className="status">No bookmarks yet. Tap ☆ in the reader to mark a page.</div>}
      {[...books].map(([k, marks]) => (
        <section key={k} className="bookmark-book">
          <h2>
            {marks[0].seriesTitle} <span className="count">{marks[0].title}</span>
          </h2>
          <div className="grid">
            {marks
              .sort((a, b) => a.page - b.page)
              .map((b) => (
                <div key={b.page} className="card">
                  <Link className="cover" to={`/read/${b.serverId}/${b.bookId}?page=${b.page}&bookmark=1`}>
                    <img loading="lazy" src={pageThumb(b.serverId, b.bookId, b.page)} alt={`Page ${b.page}`} />
                  </Link>
                  <div className="bookmark-foot">
                    <span className="card-sub">
                      Page {b.page} of {b.pages}
                    </span>
                    <button onClick={() => removeBookmark(b)} title="Remove bookmark">
                      ✕
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------- Reading stats ----------

const PAGE = 500;
/** Enough for years of reading without pulling a whole giant library. */
const MAX_BOOKS = 5000;

async function history(serverId: string): Promise<{ books: Book[]; capped: boolean }> {
  const books: Book[] = [];
  for (let p = 0; ; p++) {
    const r = await komga.readHistory(serverId, p, PAGE);
    books.push(...r.content);
    if (r.last) return { books, capped: false };
    if (books.length >= MAX_BOOKS) return { books, capped: true };
  }
}

const monthName = (key: string, style: "short" | "long") =>
  new Date(`${key}-15T12:00`).toLocaleDateString(undefined, style === "short" ? { month: "short" } : { month: "long", year: "numeric" });

function MonthChart({ months, metric }: { months: Month[]; metric: "books" | "pages" }) {
  const max = Math.max(1, ...months.map((m) => m[metric]));
  const [at, setAt] = useState<number | null>(null);
  const shown = at ?? months.length - 1;
  const m = months[shown];
  return (
    <figure className="month-chart">
      <figcaption>
        <strong>{monthName(m.key, "long")}</strong>: {m.books.toLocaleString()} book{m.books === 1 ? "" : "s"} finished,{" "}
        {m.pages.toLocaleString()} pages
      </figcaption>
      <div className="bars" onMouseLeave={() => setAt(null)}>
        {months.map((x, i) => (
          <button
            key={x.key}
            className={i === shown ? "on" : ""}
            onMouseEnter={() => setAt(i)}
            onFocus={() => setAt(i)}
            onClick={() => setAt(i)}
            aria-label={`${monthName(x.key, "long")}: ${x[metric]} ${metric}`}
          >
            <span className="bar-space">
              {(x[metric] === max || i === shown) && x[metric] > 0 && <span className="bar-value">{x[metric].toLocaleString()}</span>}
              <span className="bar" style={{ height: `${(x[metric] / max) * 100}%` }} />
            </span>
            <span className="bar-label">{monthName(x.key, "short")}</span>
          </button>
        ))}
      </div>
    </figure>
  );
}

export function StatsPage() {
  const { id: s } = useServer();
  const data = useAsync(() => history(s), [s]);
  const [metric, setMetric] = useState<"books" | "pages">("books");
  const books = data.data?.books ?? [];
  const st = computeStats(books);
  const finished = books.filter((b) => b.readProgress?.completed).slice(0, 30);
  const tiles: [string, string][] = [
    [st.booksThisYear.toLocaleString(), "books finished this year"],
    [st.pagesThisYear.toLocaleString(), "pages this year"],
    [`${st.streak} day${st.streak === 1 ? "" : "s"}`, "current streak"],
    [`${st.longestStreak} day${st.longestStreak === 1 ? "" : "s"}`, "longest streak"],
  ];
  return (
    <div className="page">
      <h1>Reading stats</h1>
      <Status loading={data.loading} error={data.error} />
      {data.data && books.length === 0 && <div className="status">Nothing read yet.</div>}
      {books.length > 0 && (
        <>
          <div className="tiles">
            {tiles.map(([v, l]) => (
              <div key={l} className="tile">
                <strong>{v}</strong>
                <span>{l}</span>
              </div>
            ))}
          </div>
          <div className="segmented small stats-metric">
            <button className={metric === "books" ? "on" : ""} onClick={() => setMetric("books")}>
              Books
            </button>
            <button className={metric === "pages" ? "on" : ""} onClick={() => setMetric("pages")}>
              Pages
            </button>
          </div>
          <MonthChart months={st.months} metric={metric} />
          <Shelf title="Recently finished" empty={!finished.length}>
            {finished.map((b) => (
              <div key={b.id} className="history-item">
                <BookCard serverId={s} b={b} showSeries />
                <div className="card-sub">{b.readProgress?.readDate && new Date(b.readProgress.readDate).toLocaleDateString()}</div>
              </div>
            ))}
          </Shelf>
          <p className="hint">
            Komga keeps only the last date each book was read, so re-reads count once and marking a batch of books as read counts them all
            on that day.{data.data?.capped && ` Based on your ${MAX_BOOKS.toLocaleString()} most recently read books.`}
          </p>
        </>
      )}
    </div>
  );
}
