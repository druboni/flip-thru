import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { bookLabel, getDownload, komga, pageThumb, pageUrl, saveProgress } from "../lib/api";
import { type ReaderBg, useSettings } from "../lib/settings";
import type { Book, BookPage, Series } from "../lib/types";
import { ShortcutList } from "./Settings";

type Mode = "ltr" | "rtl" | "vertical";
type Layout = "single" | "double";
type Fit = "screen" | "width" | "height" | "original";
type Panel = "settings" | "thumbs" | "help" | null;

interface Loaded {
  book: Book;
  pages: BookPage[];
  series: Series | null;
  offline: boolean;
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 5;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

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
  const readList = params.get("readlist");
  const { settings, update } = useSettings();
  const [data, setData] = useState<Loaded>();
  const [error, setError] = useState<string>();

  const [mode, setModeState] = useState<Mode>("ltr");
  const [layout, setLayout] = useState<Layout>(() => loadPref("reader.layout", "single"));
  const [fit, setFit] = useState<Fit>(() => loadPref("reader.fit", "screen"));
  const [coverAlone, setCoverAlone] = useState(() => localStorage.getItem("reader.coverAlone") !== "false");
  const [index, setIndex] = useState(0);
  const [startPage, setStartPage] = useState(1);
  const [ui, setUi] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const [zoom, setZoomState] = useState(1);
  const [end, setEnd] = useState<{ next: Book | null } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const vstageRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(1);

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
  const vertical = mode === "vertical";
  const spreads = useMemo(
    () => buildSpreads(pages, vertical ? "single" : layout, coverAlone),
    [pages, vertical, layout, coverAlone],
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

  // Preload the next few spreads; start each page at its top (top-right in manga mode).
  useEffect(() => {
    if (vertical) return;
    for (const sp of spreads.slice(index + 1, index + 4)) {
      for (const n of sp) new Image().src = pageUrl(serverId, bookId, n);
    }
    const el = stageRef.current;
    el?.scrollTo({ top: 0, left: mode === "rtl" ? el.scrollWidth : 0 });
  }, [index, spreads, vertical, mode, serverId, bookId]);

  // ---------- navigation ----------

  const showEnd = useCallback(async () => {
    let next: Book | null = null;
    if (!data?.offline)
      next = readList ? await komga.readListNext(serverId, readList, bookId) : await komga.nextBook(serverId, bookId);
    setEnd({ next });
  }, [data, readList, serverId, bookId]);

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

  const goToPage = useCallback(
    (n: number) => {
      setEnd(null);
      if (vertical) {
        vstageRef.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: "start" });
      } else {
        const i = spreads.findIndex((sp) => sp.includes(n));
        if (i >= 0) setIndex(i);
      }
    },
    [vertical, spreads],
  );

  /** Space / Page Down: scroll a tall or zoomed page first, then turn. */
  const scrollOrTurn = useCallback(
    (dir: 1 | -1) => {
      const el = vertical ? vstageRef.current : stageRef.current;
      if (vertical) {
        el?.scrollBy({ top: dir * el.clientHeight * 0.9, behavior: "smooth" });
        return;
      }
      if (settings.smartScroll && el) {
        const room = dir > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop;
        if (room > 2) {
          el.scrollBy({ top: dir * el.clientHeight * 0.9, behavior: "smooth" });
          return;
        }
      }
      if (dir > 0) next();
      else prev();
    },
    [vertical, settings.smartScroll, next, prev],
  );

  const readHref = (b: Book) => `/read/${serverId}/${b.id}${readList ? `?readlist=${readList}` : ""}`;

  const exit = useCallback(() => {
    if (readList) nav(`/readlists/${readList}`);
    else if (data) nav(`/series/${data.book.seriesId}`);
    else nav(-1);
  }, [data, readList, nav]);

  const toggleFullscreen = useCallback(async () => {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  }, []);

  const togglePanel = useCallback((p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p)), []);

  // ---------- zoom ----------

  /** Zoom keeping the point (cx, cy) — default the centre — fixed on screen. */
  const setZoom = useCallback((z: number, cx?: number, cy?: number) => {
    const el = stageRef.current;
    const old = zoomRef.current;
    const nz = clampZoom(z);
    if (nz === old) return;
    zoomRef.current = nz;
    setZoomState(nz);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (cx ?? r.left + r.width / 2) - r.left;
    const py = (cy ?? r.top + r.height / 2) - r.top;
    const ratio = nz / old;
    const left = (el.scrollLeft + px) * ratio - px;
    const top = (el.scrollTop + py) * ratio - py;
    requestAnimationFrame(() => el.scrollTo({ left, top }));
  }, []);
  const zoomBy = useCallback((f: number) => setZoom(zoomRef.current * f), [setZoom]);

  // Ctrl/⌘ + wheel (and trackpad pinch, which arrives as ctrl+wheel) zooms.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || vertical) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom(zoomRef.current * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [vertical, setZoom, data]);

  // Drag to pan a page bigger than the window.
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const onMouseDown = (e: React.MouseEvent) => {
    const el = stageRef.current;
    if (e.button !== 0 || !el) return;
    if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
  };
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current;
      const el = stageRef.current;
      if (!d || !el || !(e.buttons & 1)) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
      if (d.moved) el.scrollTo({ left: d.left - dx, top: d.top - dy });
    };
    window.addEventListener("mousemove", move);
    return () => window.removeEventListener("mousemove", move);
  }, []);

  // ---------- touch: swipe to turn, pinch to zoom ----------

  const turnRef = useRef({ goLeft, goRight });
  turnRef.current = { goLeft, goRight };
  useEffect(() => {
    const el = stageRef.current;
    if (!el || vertical) return;
    type T = { x: number; y: number; at: number } | { pinch: number; zoom: number; cx: number; cy: number };
    let t: T | null = null;
    const gap = (ts: TouchList) => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]];
        t = { pinch: gap(e.touches), zoom: zoomRef.current, cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2 };
      } else if (e.touches.length === 1 && !t) {
        t = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now() };
      }
    };
    const move = (e: TouchEvent) => {
      if (t && "pinch" in t && e.touches.length === 2) {
        e.preventDefault();
        setZoom((t.zoom * gap(e.touches)) / t.pinch, t.cx, t.cy);
      }
    };
    const end = (e: TouchEvent) => {
      const s = t;
      if (e.touches.length === 0) t = null;
      if (!s || "pinch" in s) return;
      const c = e.changedTouches[0];
      const dx = c.clientX - s.x;
      const dy = c.clientY - s.y;
      // A quick horizontal swipe turns the page, unless the page itself scrolls sideways (zoomed in).
      const pans = el.scrollWidth > el.clientWidth + 2;
      if (!pans && Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy) && Date.now() - s.at < 700) {
        if (dx < 0) turnRef.current.goRight();
        else turnRef.current.goLeft();
      }
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [vertical, setZoom, data]);

  // ---------- keyboard ----------

  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case "ArrowLeft":
          if (!vertical) goLeft();
          break;
        case "ArrowRight":
          if (!vertical) goRight();
          break;
        case "ArrowDown":
          if (vertical) vstageRef.current?.scrollBy({ top: 120 });
          break;
        case "ArrowUp":
          if (vertical) vstageRef.current?.scrollBy({ top: -120 });
          break;
        case " ":
        case "PageDown":
          e.preventDefault();
          scrollOrTurn(e.shiftKey ? -1 : 1);
          break;
        case "PageUp":
          e.preventDefault();
          scrollOrTurn(-1);
          break;
        case "Home":
          if (vertical) vstageRef.current?.scrollTo({ top: 0 });
          else setIndex(0);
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
        case "t":
          togglePanel("thumbs");
          break;
        case "s":
          togglePanel("settings");
          break;
        case "?":
          togglePanel("help");
          break;
        case "+":
        case "=":
          if (vertical) update({ webtoonWidth: Math.min(100, settings.webtoonWidth + 5) });
          else zoomBy(1.25);
          break;
        case "-":
        case "_":
          if (vertical) update({ webtoonWidth: Math.max(25, settings.webtoonWidth - 5) });
          else zoomBy(0.8);
          break;
        case "0":
          setZoom(1);
          break;
        case "Escape": {
          if (panel) {
            setPanel(null);
            break;
          }
          const w = getCurrentWindow();
          if (await w.isFullscreen()) await w.setFullscreen(false);
          else exit();
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    vertical,
    goLeft,
    goRight,
    scrollOrTurn,
    spreads.length,
    toggleFullscreen,
    togglePanel,
    zoomBy,
    setZoom,
    update,
    settings.webtoonWidth,
    panel,
    exit,
  ]);

  // Auto-hide the toolbars after inactivity (not while a panel is open).
  useEffect(() => {
    if (!ui || panel) return;
    const t = setTimeout(() => setUi(false), 3000);
    return () => clearTimeout(t);
  }, [ui, index, panel]);
  const onMouseMove = (e: React.MouseEvent) => {
    if (e.clientY < 70 || e.clientY > window.innerHeight - 90) setUi(true);
  };

  const onStageClick = (e: React.MouseEvent) => {
    if (drag.current?.moved) {
      drag.current = null;
      return;
    }
    drag.current = null;
    if (panel) return setPanel(null);
    if (vertical) return setUi((u) => !u);
    const x = e.clientX / window.innerWidth;
    if (x < 0.3) goLeft();
    else if (x > 0.7) goRight();
    else setUi((u) => !u);
  };
  const onStageDoubleClick = (e: React.MouseEvent) => {
    const x = e.clientX / window.innerWidth;
    if (vertical || x < 0.3 || x > 0.7) return;
    setZoom(zoomRef.current > 1 ? 1 : 2, e.clientX, e.clientY);
  };

  // Bring the current page into view when the thumbnail grid opens.
  useEffect(() => {
    if (panel === "thumbs") document.querySelector(".thumbs-grid .on")?.scrollIntoView({ block: "center" });
  }, [panel]);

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
  const barsHidden = !ui && !panel;
  const thumbSrc = (n: number) => (data.offline ? pageUrl(serverId, bookId, n) : pageThumb(serverId, bookId, n));

  return (
    <div className={`reader bg-${settings.readerBg}`} onMouseMove={onMouseMove}>
      <header className={`reader-bar top ${barsHidden ? "hidden" : ""}`}>
        <button onClick={exit}>‹ Back</button>
        <div className="reader-title" title={title}>
          {title}
          {data.offline && <span className="offline-tag inline">Offline</span>}
        </div>
        {!vertical && zoom !== 1 && (
          <button onClick={() => setZoom(1)} title="Reset zoom (0)">
            {Math.round(zoom * 100)}%
          </button>
        )}
        <button className={panel === "thumbs" ? "on" : ""} onClick={() => togglePanel("thumbs")} title="Page thumbnails (T)">
          ▦ Pages
        </button>
        <button className={panel === "settings" ? "on" : ""} onClick={() => togglePanel("settings")} title="Reader settings (S)">
          ⚙ View
        </button>
        <button className={`desktop-only ${panel === "help" ? "on" : ""}`} onClick={() => togglePanel("help")} title="Keyboard shortcuts (?)">
          ?
        </button>
        <button className="desktop-only" onClick={toggleFullscreen} title="Fullscreen (F)">
          ⛶
        </button>
      </header>

      {/* Always rendered (hidden when closed) so its controls keep their state. */}
      <div className="reader-panel settings-panel" hidden={panel !== "settings"} onClick={(e) => e.stopPropagation()}>
        <label>
          Reading mode
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} title="Reading mode">
            <option value="ltr">Left to right</option>
            <option value="rtl">Right to left (manga)</option>
            <option value="vertical">Vertical scroll (webtoon)</option>
          </select>
        </label>
        {!vertical && (
          <label>
            Pages
            <select value={layout} onChange={(e) => setLayout(e.target.value as Layout)} title="Page layout (D)">
              <option value="single">Single page</option>
              <option value="double">Two pages</option>
            </select>
          </label>
        )}
        {!vertical && layout === "double" && (
          <label className="check">
            <input type="checkbox" checked={coverAlone} onChange={(e) => setCoverAlone(e.target.checked)} /> Show cover alone
          </label>
        )}
        {!vertical && (
          <label>
            Fit
            <select value={fit} onChange={(e) => setFit(e.target.value as Fit)} title="Fit">
              <option value="screen">Fit screen</option>
              <option value="width">Fit width</option>
              <option value="height">Fit height</option>
              <option value="original">Original size</option>
            </select>
          </label>
        )}
        {!vertical && (
          <label>
            Zoom
            <span className="zoom-row">
              <button onClick={() => zoomBy(0.8)} title="Zoom out (−)">
                −
              </button>
              <span className="zoom-value">{Math.round(zoom * 100)}%</span>
              <button onClick={() => zoomBy(1.25)} title="Zoom in (+)">
                +
              </button>
              <button onClick={() => setZoom(1)} title="Reset (0)">
                Reset
              </button>
            </span>
          </label>
        )}
        {vertical && (
          <label>
            Page width
            <span className="zoom-row">
              <input
                type="range"
                min={25}
                max={100}
                step={5}
                value={settings.webtoonWidth}
                onChange={(e) => update({ webtoonWidth: Number(e.target.value) })}
                title="Page width"
              />
              <span className="zoom-value">{settings.webtoonWidth}%</span>
            </span>
          </label>
        )}
        <label>
          Background
          <span className="segmented small">
            {(["black", "gray", "white"] as ReaderBg[]).map((bg) => (
              <button key={bg} className={settings.readerBg === bg ? "on" : ""} onClick={() => update({ readerBg: bg })}>
                {bg.charAt(0).toUpperCase() + bg.slice(1)}
              </button>
            ))}
          </span>
        </label>
      </div>

      {panel === "help" && (
        <div className="reader-panel help-panel" onClick={(e) => e.stopPropagation()}>
          <h2>Keyboard shortcuts</h2>
          <ShortcutList />
          <p className="hint">Click the left or right third of the page to turn it; click the middle to show the toolbars.</p>
        </div>
      )}

      {panel === "thumbs" && (
        <div className="thumbs-panel" onClick={() => setPanel(null)}>
          <div className="thumbs-grid" dir={mode === "rtl" ? "rtl" : "ltr"} onClick={(e) => e.stopPropagation()}>
            {pages.map((p) => (
              <button
                key={p.number}
                className={current.includes(p.number) ? "on" : ""}
                onClick={() => {
                  setPanel(null);
                  goToPage(p.number);
                }}
                title={`Page ${p.number}`}
              >
                <img loading="lazy" src={thumbSrc(p.number)} alt="" draggable={false} />
                <span>{p.number}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {vertical ? (
        <VerticalStage
          scrollRef={vstageRef}
          serverId={serverId}
          bookId={bookId}
          pages={pages}
          width={settings.webtoonWidth}
          startPage={startPage}
          onPage={(n) => setIndex(n - 1)}
          onEnd={showEnd}
          onClick={onStageClick}
        />
      ) : (
        <div
          ref={stageRef}
          className={`stage fit-${fit} ${mode === "rtl" ? "rtl" : ""} ${zoom > 1 ? "zoomed" : ""}`}
          onClick={onStageClick}
          onDoubleClick={onStageDoubleClick}
          onMouseDown={onMouseDown}
        >
          {current.map((n) => (
            <img
              key={n}
              className={`page n${current.length}`}
              src={pageUrl(serverId, bookId, n)}
              alt={`Page ${n}`}
              draggable={false}
              style={zoom !== 1 ? { zoom } : undefined}
            />
          ))}
        </div>
      )}

      <footer className={`reader-bar bottom ${barsHidden ? "hidden" : ""}`}>
        <span className="page-count">
          {pageLabel} / {total}
        </span>
        {!vertical && (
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
            <button className="primary" onClick={() => nav(readHref(end.next!), { replace: true })}>
              Next{readList ? " in read list" : ""}: {readList ? `${end.next.seriesTitle} ` : ""}
              {bookLabel(end.next)}
            </button>
          ) : (
            <p className="card-sub">
              {data.offline
                ? "Offline: next book unavailable."
                : readList
                  ? "This is the last book in the read list."
                  : "This is the last book in the series."}
            </p>
          )}
          <div className="row-actions">
            <button onClick={() => setEnd(null)}>Stay here</button>
            <button onClick={exit}>{readList ? "Back to read list" : "Back to series"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function VerticalStage(props: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  serverId: string;
  bookId: string;
  pages: BookPage[];
  width: number;
  startPage: number;
  onPage: (n: number) => void;
  onEnd: () => void;
  onClick: (e: React.MouseEvent) => void;
}) {
  const { scrollRef: ref, serverId, bookId, pages, width, startPage, onPage, onEnd, onClick } = props;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  // Jump to the resume page once.
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-page="${startPage}"]`);
    el?.scrollIntoView({ block: "start" });
  }, [startPage, ref]);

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
  }, [pages, ref]);

  return (
    <div ref={ref} className="vstage" style={{ "--webtoon-w": `${width}%` } as React.CSSProperties} onClick={onClick}>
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
