import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { bookLabel, getDownload, komga, pageUrl, saveProgress } from "../lib/api";
import type { Book, BookPage, Series } from "../lib/types";

type Mode = "ltr" | "rtl" | "vertical";
type Layout = "single" | "double";
type Fit = "screen" | "width" | "height" | "original";

interface Loaded {
  book: Book;
  pages: BookPage[];
  series: Series | null;
  offline: boolean;
}

// ---------- preferences ----------

function loadPref<T extends string>(k: string, fallback: T): T {
  return (localStorage.getItem(k) as T) || fallback;
}
function defaultMode(series: Series | null): Mode {
  switch (series?.metadata.readingDirection) {
    case "RIGHT_TO_LEFT":
      return "rtl";
    case "VERTICAL":
    case "WEBTOON":
      return "vertical";
    default:
      return "ltr";
  }
}

// ---------- spreads ----------

const isWide = (p?: BookPage) => !!p?.width && !!p?.height && p.width > p.height;

/** Groups pages into what is shown at once. Wide pages always stand alone. */
function buildSpreads(pages: BookPage[], layout: Layout, coverAlone: boolean): number[][] {
  if (layout === "single") return pages.map((p) => [p.number]);
  const out: number[][] = [];
  let i = 0;
  if (coverAlone && pages.length) {
    out.push([pages[0].number]);
    i = 1;
  }
  while (i < pages.length) {
    const a = pages[i];
    const b = pages[i + 1];
    if (isWide(a) || !b || isWide(b)) {
      out.push([a.number]);
      i += 1;
    } else {
      out.push([a.number, b.number]);
      i += 2;
    }
  }
  return out;
}

async function loadBook(serverId: string, bookId: string): Promise<Loaded> {
  const local = await getDownload(serverId, bookId).catch(() => null);
  try {
    const [book, pages] = await Promise.all([komga.book(serverId, bookId), komga.bookPages(serverId, bookId)]);
    const series = await komga.seriesById(serverId, book.seriesId).catch(() => local?.series ?? null);
    return { book, pages, series, offline: false };
  } catch (e) {
    if (local) return { book: local.book, pages: local.pages, series: local.series, offline: true };
    throw e;
  }
}

// ---------- component ----------

export default function ReaderRoute() {
  const { serverId = "", bookId = "" } = useParams();
  // Re-mount per book so all reader state resets cleanly.
  return <Reader key={`${serverId}/${bookId}`} serverId={serverId} bookId={bookId} />;
}

function Reader({ serverId, bookId }: { serverId: string; bookId: string }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [data, setData] = useState<Loaded>();
  const [error, setError] = useState<string>();

  const [mode, setModeState] = useState<Mode>("ltr");
  const [layout, setLayout] = useState<Layout>(() => loadPref("reader.layout", "single"));
  const [fit, setFit] = useState<Fit>(() => loadPref("reader.fit", "screen"));
  const [coverAlone, setCoverAlone] = useState(() => localStorage.getItem("reader.coverAlone") !== "false");
  const [index, setIndex] = useState(0);
  const [startPage, setStartPage] = useState(1);
  const [ui, setUi] = useState(true);
  const [end, setEnd] = useState<{ next: Book | null } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadBook(serverId, bookId).then(
      (d) => {
        setData(d);
        const seriesMode = localStorage.getItem(`reader.mode.${d.book.seriesId}`) as Mode | null;
        setModeState(seriesMode ?? defaultMode(d.series));
        const fromUrl = Number(params.get("page"));
        const rp = d.book.readProgress;
        setStartPage(fromUrl || (rp && !rp.completed ? rp.page : 1));
      },
      (e) => setError(String(e)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, bookId]);

  const setMode = (m: Mode) => {
    setModeState(m);
    if (data) localStorage.setItem(`reader.mode.${data.book.seriesId}`, m);
  };
  useEffect(() => localStorage.setItem("reader.layout", layout), [layout]);
  useEffect(() => localStorage.setItem("reader.fit", fit), [fit]);
  useEffect(() => localStorage.setItem("reader.coverAlone", String(coverAlone)), [coverAlone]);

  const pages = data?.pages ?? [];
  const spreads = useMemo(
    () => buildSpreads(pages, mode === "vertical" ? "single" : layout, coverAlone),
    [pages, mode, layout, coverAlone],
  );
  const total = pages.length;
  const current = spreads[index] ?? [1];
  const currentPage = Math.max(...current);

  // Keep the reading position when the spread layout changes.
  const pageRef = useRef(startPage);
  useEffect(() => {
    const target = pageRef.current;
    const i = spreads.findIndex((sp) => sp.includes(target));
    setIndex(i >= 0 ? i : 0);
  }, [spreads]);
  useEffect(() => {
    pageRef.current = startPage;
    const i = spreads.findIndex((sp) => sp.includes(startPage));
    setIndex(i >= 0 ? i : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startPage]);
  useEffect(() => {
    if (spreads.length) pageRef.current = current[0];
  }, [current, spreads.length]);

  // Save progress: debounced while paging, immediately on the last page, and
  // flushed when the reader closes so a quick "Next book" can't drop it.
  // Queued natively if the server is unreachable.
  const pendingSave = useRef<{ page: number; completed: boolean } | null>(null);
  const flushSave = useCallback(() => {
    const p = pendingSave.current;
    if (!p) return;
    pendingSave.current = null;
    saveProgress(serverId, bookId, p.page, p.completed).catch(() => {});
  }, [serverId, bookId]);
  useEffect(() => {
    if (!data || !total) return;
    const completed = currentPage >= total;
    pendingSave.current = { page: currentPage, completed };
    if (completed) return flushSave();
    const t = setTimeout(flushSave, 800);
    return () => clearTimeout(t);
  }, [data, currentPage, total, flushSave]);
  useEffect(() => flushSave, [flushSave]);

  // Preload the next few spreads.
  useEffect(() => {
    if (mode === "vertical") return;
    for (const sp of spreads.slice(index + 1, index + 4)) {
      for (const n of sp) new Image().src = pageUrl(serverId, bookId, n);
    }
    stageRef.current?.scrollTo({ top: 0, left: 0 });
  }, [index, spreads, mode, serverId, bookId]);

  const showEnd = useCallback(async () => {
    const next = data?.offline ? null : await komga.nextBook(serverId, bookId);
    setEnd({ next });
  }, [data, serverId, bookId]);

  const next = useCallback(() => {
    if (index < spreads.length - 1) setIndex(index + 1);
    else showEnd();
  }, [index, spreads.length, showEnd]);
  const prev = useCallback(() => {
    if (end) setEnd(null);
    else if (index > 0) setIndex(index - 1);
  }, [index, end]);
  const goLeft = mode === "rtl" ? next : prev;
  const goRight = mode === "rtl" ? prev : next;

  const exit = useCallback(() => {
    if (data) nav(`/series/${data.book.seriesId}`);
    else nav(-1);
  }, [data, nav]);

  const toggleFullscreen = useCallback(async () => {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  }, []);

  // Keyboard.
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const vertical = mode === "vertical";
      switch (e.key) {
        case "ArrowLeft":
          if (!vertical) goLeft();
          break;
        case "ArrowRight":
          if (!vertical) goRight();
          break;
        case " ":
        case "PageDown":
          if (!vertical) {
            e.preventDefault();
            e.shiftKey ? prev() : next();
          }
          break;
        case "PageUp":
          if (!vertical) {
            e.preventDefault();
            prev();
          }
          break;
        case "Home":
          if (!vertical) setIndex(0);
          break;
        case "End":
          if (!vertical) setIndex(spreads.length - 1);
          break;
        case "f":
          toggleFullscreen();
          break;
        case "d":
          setLayout((l) => (l === "single" ? "double" : "single"));
          break;
        case "Escape": {
          const w = getCurrentWindow();
          if (await w.isFullscreen()) await w.setFullscreen(false);
          else exit();
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, goLeft, goRight, next, prev, spreads.length, toggleFullscreen, exit]);

  // Auto-hide the toolbars after inactivity.
  useEffect(() => {
    if (!ui) return;
    const t = setTimeout(() => setUi(false), 3000);
    return () => clearTimeout(t);
  }, [ui, index]);
  const onMouseMove = (e: React.MouseEvent) => {
    if (e.clientY < 70 || e.clientY > window.innerHeight - 90) setUi(true);
  };

  const onStageClick = (e: React.MouseEvent) => {
    if (mode === "vertical") return setUi((u) => !u);
    const x = e.clientX / window.innerWidth;
    if (x < 0.3) goLeft();
    else if (x > 0.7) goRight();
    else setUi((u) => !u);
  };

  if (error)
    return (
      <div className="reader">
        <div className="status error reader-error">
          {error}
          <button onClick={exit}>Back</button>
        </div>
      </div>
    );
  if (!data) return <div className="reader" />;

  if (total === 0)
    return (
      <div className="reader">
        <div className="status error reader-error">
          This book has no image pages (EPUB books aren't supported yet).
          <button onClick={exit}>Back</button>
        </div>
      </div>
    );

  const title = `${data.book.seriesTitle} — ${bookLabel(data.book)}`;
  const pageLabel = current.length > 1 ? `${current[0]}–${current[1]}` : `${current[0]}`;

  return (
    <div className="reader" onMouseMove={onMouseMove}>
      <header className={`reader-bar top ${ui ? "" : "hidden"}`}>
        <button onClick={exit}>‹ Back</button>
        <div className="reader-title" title={title}>
          {title}
          {data.offline && <span className="offline-tag inline">Offline</span>}
        </div>
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} title="Reading mode">
          <option value="ltr">Left to right</option>
          <option value="rtl">Right to left (manga)</option>
          <option value="vertical">Vertical scroll (webtoon)</option>
        </select>
        {mode !== "vertical" && (
          <select value={layout} onChange={(e) => setLayout(e.target.value as Layout)} title="Page layout (D)">
            <option value="single">Single page</option>
            <option value="double">Two pages</option>
          </select>
        )}
        {mode !== "vertical" && layout === "double" && (
          <label className="check">
            <input type="checkbox" checked={coverAlone} onChange={(e) => setCoverAlone(e.target.checked)} /> Cover alone
          </label>
        )}
        <select value={fit} onChange={(e) => setFit(e.target.value as Fit)} title="Fit">
          <option value="screen">Fit screen</option>
          <option value="width">Fit width</option>
          {mode !== "vertical" && <option value="height">Fit height</option>}
          <option value="original">Original size</option>
        </select>
        <button onClick={toggleFullscreen} title="Fullscreen (F)">
          ⛶
        </button>
      </header>

      {mode === "vertical" ? (
        <VerticalStage
          serverId={serverId}
          bookId={bookId}
          pages={pages}
          fit={fit}
          startPage={startPage}
          onPage={(n) => setIndex(n - 1)}
          onEnd={showEnd}
          onClick={onStageClick}
        />
      ) : (
        <div ref={stageRef} className={`stage fit-${fit} ${mode === "rtl" ? "rtl" : ""}`} onClick={onStageClick}>
          {current.map((n) => (
            <img key={n} className={`page n${current.length}`} src={pageUrl(serverId, bookId, n)} alt={`Page ${n}`} draggable={false} />
          ))}
        </div>
      )}

      <footer className={`reader-bar bottom ${ui ? "" : "hidden"}`}>
        <span className="page-count">
          {pageLabel} / {total}
        </span>
        {mode !== "vertical" && (
          <input
            type="range"
            min={0}
            max={Math.max(0, spreads.length - 1)}
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
            style={{ direction: mode === "rtl" ? "rtl" : "ltr" }}
          />
        )}
      </footer>

      {end && (
        <div className="end-panel" onClick={(e) => e.stopPropagation()}>
          <h2>Finished {bookLabel(data.book)}</h2>
          {end.next ? (
            <button className="primary" onClick={() => nav(`/read/${serverId}/${end.next!.id}`, { replace: true })}>
              Next: {bookLabel(end.next)}
            </button>
          ) : (
            <p className="card-sub">{data.offline ? "Offline: next book unavailable." : "This is the last book in the series."}</p>
          )}
          <div className="row-actions">
            <button onClick={() => setEnd(null)}>Stay here</button>
            <button onClick={exit}>Back to series</button>
          </div>
        </div>
      )}
    </div>
  );
}

function VerticalStage(props: {
  serverId: string;
  bookId: string;
  pages: BookPage[];
  fit: Fit;
  startPage: number;
  onPage: (n: number) => void;
  onEnd: () => void;
  onClick: (e: React.MouseEvent) => void;
}) {
  const { serverId, bookId, pages, fit, startPage, onPage, onEnd, onClick } = props;
  const ref = useRef<HTMLDivElement>(null);
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  // Jump to the resume page once.
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-page="${startPage}"]`);
    el?.scrollIntoView({ block: "start" });
  }, [startPage]);

  // Current page = the one crossing the middle of the viewport.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) onPageRef.current(Number((e.target as HTMLElement).dataset.page));
      },
      { root, rootMargin: "-50% 0px -50% 0px" },
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [pages]);

  return (
    <div ref={ref} className={`vstage fit-${fit}`} onClick={onClick}>
      {pages.map((p) => (
        <img
          key={p.number}
          data-page={p.number}
          loading="lazy"
          src={pageUrl(serverId, bookId, p.number)}
          style={p.width && p.height ? { aspectRatio: `${p.width} / ${p.height}` } : { minHeight: "60vh" }}
          alt={`Page ${p.number}`}
          draggable={false}
        />
      ))}
      <button
        className="vend"
        onClick={(e) => {
          e.stopPropagation();
          onEnd();
        }}
      >
        End of book
      </button>
    </div>
  );
}
