import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { analyzePage, loadPage, pageInfoNow, type PageInfo, usePageInfo } from "../lib/analysis";
import { bookmarks, toggleBookmark } from "../lib/bookmarks";
import { BOOK_FINISHED } from "../lib/downloads";
import { orderPanels, panelAt } from "../lib/panels";
import { CroppedPage, PanelView, useSize } from "../components/PageViews";
import { bookLabel, getDownload, komga, pageThumb, pageUrl, saveProgress } from "../lib/api";
import { type ReaderBg, useSettings } from "../lib/settings";
import type { Book, BookPage, Series } from "../lib/types";
import { ShortcutList } from "./Settings";

type Mode = "ltr" | "rtl" | "vertical";
/** "auto": two pages on a tablet held sideways, otherwise one. */
type Layout = "auto" | "single" | "double";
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

const AUTO_DOUBLE = "(pointer: coarse) and (orientation: landscape) and (min-height: 700px)";
function useMedia(query: string) {
  const mq = useMemo(() => window.matchMedia(query), [query]);
  const [on, setOn] = useState(mq.matches);
  useEffect(() => {
    const f = () => setOn(mq.matches);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [mq]);
  return on;
}
/** Kept while moving from book to book, cleared on leaving the reader. */
const PANELS_KEY = "reader.panels";
/** As a panel number: the last one on the page, however many it has. */
const LAST = Number.MAX_SAFE_INTEGER;

// ---------- spreads ----------

const isWide = (p?: BookPage) => !!p?.width && !!p?.height && p.width > p.height;

/** Groups pages into what is shown at once. Wide pages always stand alone. */
function buildSpreads(pages: BookPage[], layout: "single" | "double", coverAlone: boolean): number[][] {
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
  const [layout, setLayout] = useState<Layout>(() =>
    // "reader.layout" was written as "single" for everyone before "auto" existed.
    loadPref("reader.pages", localStorage.getItem("reader.layout") === "double" ? "double" : "auto"),
  );
  const [fit, setFit] = useState<Fit>(() => loadPref("reader.fit", "screen"));
  const [coverAlone, setCoverAlone] = useState(() => localStorage.getItem("reader.coverAlone") !== "false");
  const [page, setPage] = useState(1);
  const [guided, setGuidedState] = useState(() => sessionStorage.getItem(PANELS_KEY) === "on");
  const [panelIndex, setPanelIndex] = useState(0);
  const [startPage, setStartPage] = useState(1);
  const [ui, setUi] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const [zoom, setZoomState] = useState(1);
  const [end, setEnd] = useState<{ next: Book | null } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const vstageRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(1);
  /** The spread sliding in beside the page while it is dragged sideways. */
  const [slide, setSlide] = useState<{ pages: number[]; side: "left" | "right" } | null>(null);
  const peekRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadBook(serverId, bookId).then(
      (d) => {
        setData(d);
        const seriesMode = localStorage.getItem(`reader.mode.${d.book.seriesId}`) as Mode | null;
        setModeState(seriesMode ?? defaultMode(d.series));
        const fromUrl = Number(params.get("page"));
        const rp = d.book.readProgress;
        const first = fromUrl || (rp && !rp.completed ? rp.page : 1);
        setStartPage(first);
        setPage(first);
      },
      (e) => setError(String(e)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, bookId]);

  const setMode = (m: Mode) => {
    setModeState(m);
    if (data) localStorage.setItem(`reader.mode.${data.book.seriesId}`, m);
  };
  useEffect(() => localStorage.setItem("reader.pages", layout), [layout]);
  useEffect(() => localStorage.setItem("reader.fit", fit), [fit]);
  useEffect(() => localStorage.setItem("reader.coverAlone", String(coverAlone)), [coverAlone]);

  const pages = data?.pages ?? [];
  const vertical = mode === "vertical";
  const panelMode = guided && !vertical;
  const autoDouble = useMedia(AUTO_DOUBLE);
  const shownLayout = vertical || panelMode ? "single" : layout === "auto" ? (autoDouble ? "double" : "single") : layout;
  const spreads = useMemo(
    () => buildSpreads(pages, shownLayout, coverAlone),
    [pages, shownLayout, coverAlone],
  );
  const total = pages.length;
  // The page is what's remembered, so changing the layout keeps the reading position.
  const index = Math.max(0, spreads.findIndex((sp) => sp.includes(page)));
  const setIndex = useCallback((i: number) => setPage(spreads[i]?.[0] ?? 1), [spreads]);
  const current = spreads[index] ?? [1];
  const currentPage = Math.max(...current);

  // Opened from a bookmark: looking back at an earlier page doesn't move the saved place.
  const peek = params.has("bookmark");
  const keepUpTo = useMemo(() => {
    const rp = data?.book.readProgress;
    return peek && rp ? (rp.completed ? Infinity : rp.page) : 0;
  }, [data, peek]);

  // Save progress: debounced while paging, immediately on the last page, and
  // flushed when the reader closes so a quick "Next book" can't drop it.
  // Queued natively if the server is unreachable.
  const pendingSave = useRef<{ page: number; completed: boolean } | null>(null);
  const flushSave = useCallback(() => {
    const p = pendingSave.current;
    if (!p) return;
    pendingSave.current = null;
    saveProgress(serverId, bookId, p.page, p.completed)
      .catch(() => {})
      .finally(() => p.completed && window.dispatchEvent(new Event(BOOK_FINISHED)));
  }, [serverId, bookId]);
  useEffect(() => {
    if (!data || !total || currentPage <= keepUpTo) return;
    const completed = currentPage >= total;
    pendingSave.current = { page: currentPage, completed };
    if (completed) return flushSave();
    const t = setTimeout(flushSave, 800);
    return () => clearTimeout(t);
  }, [data, currentPage, total, keepUpTo, flushSave]);
  useEffect(() => flushSave, [flushSave]);

  // Preload the next few spreads; start each page at its top (top-right in manga mode).
  useEffect(() => {
    if (vertical) return;
    for (const sp of spreads.slice(index + 1, index + 4)) {
      for (const n of sp) loadPage(pageUrl(serverId, bookId, n)).catch(() => {});
    }
    const el = stageRef.current;
    el?.scrollTo({ top: 0, left: mode === "rtl" ? el.scrollWidth : 0 });
  }, [index, spreads, vertical, mode, serverId, bookId]);

  // ---------- margins and panels ----------

  const stage = useSize(stageRef, [data, vertical]);
  const urlOf = (n: number) => pageUrl(serverId, bookId, n);
  const infos = usePageInfo(
    current.map(urlOf),
    [...(spreads[index + 1] ?? []), ...(spreads[index + 2] ?? [])].map(urlOf),
    !!data && !vertical && (panelMode || settings.crop),
  );
  const info = panelMode ? infos[0] : undefined;
  const panels = useMemo(() => (info ? orderPanels(info.panels, mode === "rtl") : []), [info, mode]);
  const panelNo = Math.min(panelIndex, Math.max(0, panels.length - 1));

  const setGuided = useCallback((on: boolean, at = 0) => {
    if (on) sessionStorage.setItem(PANELS_KEY, "on");
    else sessionStorage.removeItem(PANELS_KEY);
    setGuidedState(on);
    setPanelIndex(at);
  }, []);

  /** Zooms in on the panel under a point. False if that page has no separate panels. */
  const enterPanelAt = useCallback(
    async (target: EventTarget | null, x: number, y: number): Promise<boolean> => {
      const img = target instanceof HTMLImageElement && target.dataset.page ? target : null;
      if (!img) return false;
      const n = Number(img.dataset.page);
      const r = img.getBoundingClientRect();
      const found = await analyzePage(pageUrl(serverId, bookId, n)).catch(() => null);
      if (!found || found.panels.length < 2) return false;
      const ordered = orderPanels(found.panels, mode === "rtl");
      setPage(n);
      setGuided(true, panelAt(ordered, (x - r.left) / r.width, (y - r.top) / r.height));
      return true;
    },
    [serverId, bookId, mode, setGuided],
  );

  // ---------- navigation ----------

  const showEnd = useCallback(async () => {
    let next: Book | null = null;
    if (!data?.offline)
      next = readList ? await komga.readListNext(serverId, readList, bookId) : await komga.nextBook(serverId, bookId);
    setEnd({ next });
  }, [data, readList, serverId, bookId]);

  const next = useCallback(() => {
    if (end) return;
    if (panelMode && panelNo < panels.length - 1) {
      setPanelIndex(panelNo + 1);
      return;
    }
    if (index < spreads.length - 1) {
      setPanelIndex(0);
      setIndex(index + 1);
    } else showEnd();
  }, [index, spreads.length, setIndex, showEnd, end, panelMode, panelNo, panels.length]);
  const prev = useCallback(() => {
    if (end) setEnd(null);
    else if (panelMode && panelNo > 0) setPanelIndex(panelNo - 1);
    else if (index > 0) {
      setPanelIndex(LAST);
      setIndex(index - 1);
    }
  }, [index, setIndex, end, panelMode, panelNo]);
  const goLeft = mode === "rtl" ? next : prev;
  const goRight = mode === "rtl" ? prev : next;

  const goToPage = useCallback(
    (n: number) => {
      setEnd(null);
      if (vertical) {
        vstageRef.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: "start" });
      } else {
        setPanelIndex(0);
        setPage(n);
      }
    },
    [vertical],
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
    sessionStorage.removeItem(PANELS_KEY);
    if (peek) nav("/bookmarks");
    else if (readList) nav(`/readlists/${readList}`);
    else if (data) nav(`/series/${data.book.seriesId}`);
    else nav(-1);
  }, [data, readList, peek, nav]);

  const toggleFullscreen = useCallback(async () => {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  }, []);

  const marks = bookmarks.use().filter((b) => b.serverId === serverId && b.bookId === bookId);
  const marked = new Set(marks.map((b) => b.page));
  const isMarked = current.some((n) => marked.has(n));
  const toggleMark = useCallback(() => {
    if (!data) return;
    const on = bookmarks.get().find((b) => b.serverId === serverId && b.bookId === bookId && current.includes(b.page));
    toggleBookmark(serverId, data.book, on?.page ?? current[0], total);
  }, [data, serverId, bookId, current, total]);
  const [marksOnly, setMarksOnly] = useState(false);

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

  /** The spread a swipe towards that side would show, or null at the start or end of the book. */
  const neighbor = useCallback(
    (side: "left" | "right") => {
      const forward = (side === "right") !== (mode === "rtl");
      return spreads[index + (forward ? 1 : -1)] ?? null;
    },
    [spreads, index, mode],
  );
  const turnRef = useRef({ goLeft, goRight, enterPanelAt, panelMode, setGuided, neighbor, end: !!end });
  turnRef.current = { goLeft, goRight, enterPanelAt, panelMode, setGuided, neighbor, end: !!end };
  /** A long press already did something; ignore the tap that ends it. */
  const pressed = useRef(false);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || vertical) return;
    type T =
      | { x: number; y: number; at: number; drag?: { side: "left" | "right" | null; has: boolean } }
      | { pinch: number; zoom: number; cx: number; cy: number };
    let t: T | null = null;
    /** Finishes the slide under way at once, so a quick next swipe isn't lost. */
    let pending: (() => void) | null = null;
    const finishNow = () => {
      for (let i = 0; pending && i < 3; i++) pending();
    };
    const gap = (ts: TouchList) => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
    let press = 0;
    const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    /** Puts the page dx from its place, and the spread beside it next to it. */
    const place = (dx: number, side: "left" | "right" | null, ms = 0) => {
      const peek = peekRef.current;
      const ease = ms ? `transform ${ms}ms cubic-bezier(0.2, 0.7, 0.3, 1)` : "none";
      el.style.transition = ease;
      el.style.transform = dx ? `translateX(${dx}px)` : "";
      if (peek && side) {
        peek.style.transition = ease;
        peek.style.transform = `translateX(${dx + (side === "right" ? el.clientWidth : -el.clientWidth)}px)`;
      }
    };
    const after = (ms: number, f: () => void) => {
      if (!ms) return f();
      let done = false;
      const once = () => {
        if (done) return;
        done = true;
        pending = null;
        el.removeEventListener("transitionend", once);
        f();
      };
      pending = once;
      el.addEventListener("transitionend", once);
      window.setTimeout(once, ms + 80);
    };
    /** Lets the slid-in copy go once the real page underneath has drawn the new pages. */
    const handOver = (pages: number[]) => {
      const t0 = Date.now();
      let frame = 0;
      const finish = () => {
        cancelAnimationFrame(frame);
        pending = null;
        el.style.opacity = "";
        setSlide(null);
      };
      const check = () => {
        const imgs = pages.map((n) => el.querySelector<HTMLImageElement>(`img[data-page="${n}"]`));
        if ((imgs.every((i) => i?.complete) && Date.now() - t0 > 30) || Date.now() - t0 > 600) finish();
        else frame = requestAnimationFrame(check);
      };
      pending = finish;
      frame = requestAnimationFrame(check);
    };
    const release = (dx: number, s: { at: number; drag: { side: "left" | "right" | null; has: boolean } }) => {
      const { side, has } = s.drag;
      const w = el.clientWidth;
      const quick = Date.now() - s.at < 300 && Math.abs(dx) > 40;
      const go = side && (Math.abs(dx) > w * 0.25 || quick);
      const turn = side === "right" ? turnRef.current.goRight : turnRef.current.goLeft;
      if (go && has) {
        // Finish the slide, then turn the page underneath while the copy covers it.
        const target = side === "right" ? -w : w;
        const ms = still() ? 0 : Math.max(120, Math.min(320, (Math.abs(target - dx) / w) * 380));
        place(target, side, ms);
        after(ms, () => {
          const pages = turnRef.current.neighbor(side!) ?? [];
          el.style.opacity = "0";
          place(0, null);
          turn();
          handOver(pages);
        });
        return;
      }
      // Back into place. Past the last page, that leads on to the end screen.
      const ms = still() ? 0 : 220;
      place(0, side, ms);
      after(ms, () => {
        setSlide(null);
        if (go && side) turn();
      });
    };

    const start = (e: TouchEvent) => {
      clearTimeout(press);
      pressed.current = false;
      // React redraws before the first move arrives, so a drag from here starts on the new page.
      if (pending) finishNow();
      if (e.touches.length === 2) {
        if (t && "drag" in t && t.drag) {
          place(0, t.drag.side);
          setSlide(null);
        }
        const [a, b] = [e.touches[0], e.touches[1]];
        t = { pinch: gap(e.touches), zoom: zoomRef.current, cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2 };
      } else if (e.touches.length === 1 && !t) {
        const { clientX: x, clientY: y, target } = e.touches[0];
        t = { x, y, at: Date.now() };
        // Press and hold a panel to zoom in on it.
        if (!turnRef.current.panelMode && zoomRef.current === 1)
          press = window.setTimeout(() => {
            pressed.current = true;
            turnRef.current.enterPanelAt(target, x, y).then((ok) => {
              if (!ok) pressed.current = false;
            });
          }, 450);
      }
    };
    const move = (e: TouchEvent) => {
      if (!t) return;
      if ("x" in t) {
        const dx = e.touches[0].clientX - t.x;
        const dy = e.touches[0].clientY - t.y;
        if (Math.hypot(dx, dy) > 10) clearTimeout(press);
        // Drag the page sideways when it can't scroll that way itself (zoomed in) and isn't in panel view.
        const pans = el.scrollWidth > el.clientWidth + 2;
        if (!t.drag && !pans && !turnRef.current.panelMode && !turnRef.current.end && !pressed.current
            && Math.abs(dx) > 10 && Math.abs(dx) > 1.2 * Math.abs(dy))
          t.drag = { side: null, has: false };
        if (t.drag) {
          e.preventDefault();
          const side = dx < 0 ? "right" : dx > 0 ? "left" : t.drag.side;
          if (side && side !== t.drag.side) {
            const pages = turnRef.current.neighbor(side);
            t.drag = { side, has: !!pages };
            setSlide(pages ? { pages, side } : null);
          }
          // Nothing that way: the page gives a little, then resists.
          place(t.drag.has ? dx : dx * 0.3, t.drag.side);
        }
        return;
      }
      if (e.touches.length === 2) {
        e.preventDefault();
        if (turnRef.current.panelMode) {
          // Pinching in goes back to the whole page.
          if (gap(e.touches) < t.pinch * 0.75) turnRef.current.setGuided(false);
          return;
        }
        setZoom((t.zoom * gap(e.touches)) / t.pinch, t.cx, t.cy);
      }
    };
    const end = (e: TouchEvent) => {
      clearTimeout(press);
      const s = t;
      if (e.touches.length === 0) t = null;
      if (!s || "pinch" in s) return;
      const c = e.changedTouches[0];
      const dx = c.clientX - s.x;
      const dy = c.clientY - s.y;
      if (s.drag) {
        if (e.type === "touchcancel") release(0, { at: 0, drag: s.drag });
        else release(dx, { at: s.at, drag: s.drag });
        return;
      }
      if (pressed.current) return;
      // In panel view (or zoomed in) a quick horizontal swipe still turns.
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
      el.style.transform = "";
      el.style.transition = "";
      el.style.opacity = "";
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
          else goToPage(1);
          break;
        case "End":
          if (!vertical) goToPage(total);
          break;
        case "f":
          toggleFullscreen();
          break;
        case "d":
          setLayout(shownLayout === "single" ? "double" : "single");
          break;
        case "p":
          if (!vertical) setGuided(!panelMode);
          break;
        case "b":
          toggleMark();
          break;
        case "c":
          update({ crop: !settings.crop });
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
          if (panelMode) {
            setGuided(false);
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
    goToPage,
    total,
    shownLayout,
    panelMode,
    setGuided,
    toggleMark,
    settings.crop,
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
  }, [ui, index, panelIndex, panel]);
  const onMouseMove = (e: React.MouseEvent) => {
    if (e.clientY < 70 || e.clientY > window.innerHeight - 90) setUi(true);
  };

  const lastTap = useRef({ at: 0, x: 0, y: 0 });
  const onStageClick = (e: React.MouseEvent) => {
    if (pressed.current) {
      pressed.current = false;
      return;
    }
    if (drag.current?.moved) {
      drag.current = null;
      return;
    }
    drag.current = null;
    if (panel) return setPanel(null);
    if (vertical) return setUi((u) => !u);
    const x = e.clientX / window.innerWidth;
    if (panelMode) {
      // Anywhere moves on, except the side the story comes from.
      if (mode === "rtl") return x > 0.7 ? prev() : next();
      return x < 0.3 ? prev() : next();
    }
    if (x < 0.3) goLeft();
    else if (x > 0.7) goRight();
    else {
      setUi((u) => !u);
      const tap = { at: Date.now(), x: e.clientX, y: e.clientY };
      const double = tap.at - lastTap.current.at < 350 && Math.hypot(tap.x - lastTap.current.x, tap.y - lastTap.current.y) < 40;
      lastTap.current = double ? { at: 0, x: 0, y: 0 } : tap;
      if (!double) return;
      if (zoomRef.current !== 1) return setZoom(1);
      enterPanelAt(e.target, tap.x, tap.y).then((ok) => ok || setZoom(2, tap.x, tap.y));
    }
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

  /** The pages of one spread, as the stage shows them. */
  const spreadView = (nums: number[], infoOf: (PageInfo | undefined)[]) =>
    nums.map((n, i) => !panelMode && infoOf[i] ? (
            <CroppedPage
              key={n}
              src={urlOf(n)}
              page={n}
              info={infoOf[i]}
              fit={fit}
              count={nums.length}
              zoom={zoom}
              stage={stage}
            />
          ) : (
            <img
              key={n}
              data-page={n}
              crossOrigin="anonymous"
              className={`page n${nums.length}`}
              src={urlOf(n)}
              alt={`Page ${n}`}
              draggable={false}
              style={zoom !== 1 && !panelMode ? { zoom } : undefined}
            />
          ));

  return (
    <div className={`reader bg-${settings.readerBg}`} onMouseMove={onMouseMove}>
      <header className={`reader-bar top ${barsHidden ? "hidden" : ""}`}>
        <button onClick={exit}>‹ Back</button>
        <div className="reader-title" title={title}>
          {title}
          {data.offline && <span className="offline-tag inline">Offline</span>}
        </div>
        {!vertical && !panelMode && zoom !== 1 && (
          <button onClick={() => setZoom(1)} title="Reset zoom (0)">
            {Math.round(zoom * 100)}%
          </button>
        )}
        <button className={panel === "thumbs" ? "on" : ""} onClick={() => togglePanel("thumbs")} title="Page thumbnails (T)">
          ▦<span className="label"> Pages</span>
        </button>
        {!vertical && (
          <button className={panelMode ? "on" : ""} onClick={() => setGuided(!panelMode)} title="Panel by panel (P)">
            ⊞<span className="label"> Panels</span>
          </button>
        )}
        <button className={isMarked ? "on" : ""} onClick={toggleMark} title={isMarked ? "Remove bookmark (B)" : "Bookmark this page (B)"}>
          {isMarked ? "★" : "☆"}
        </button>
        <button className={panel === "settings" ? "on" : ""} onClick={() => togglePanel("settings")} title="Reader settings (S)">
          ⚙<span className="label"> View</span>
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
          <label className="check">
            <input type="checkbox" checked={panelMode} onChange={(e) => setGuided(e.target.checked)} /> Panel by panel
          </label>
        )}
        {!vertical && !panelMode && (
          <label>
            Pages
            <select value={layout} onChange={(e) => setLayout(e.target.value as Layout)} title="Page layout (D)">
              <option value="auto">Automatic (now {autoDouble ? "two pages" : "single"})</option>
              <option value="single">Single page</option>
              <option value="double">Two pages</option>
            </select>
          </label>
        )}
        {!vertical && shownLayout === "double" && (
          <label className="check">
            <input type="checkbox" checked={coverAlone} onChange={(e) => setCoverAlone(e.target.checked)} /> Show cover alone
          </label>
        )}
        {!vertical && !panelMode && (
          <label className="check">
            <input type="checkbox" checked={settings.crop} onChange={(e) => update({ crop: e.target.checked })} /> Trim blank margins
          </label>
        )}
        {!vertical && !panelMode && (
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
        {!vertical && !panelMode && (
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
          Brightness
          <span className="zoom-row">
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={settings.brightness}
              onChange={(e) => update({ brightness: Number(e.target.value) })}
              title="Brightness"
            />
            <span className="zoom-value">{settings.brightness}%</span>
          </span>
        </label>
        <label>
          Warmth
          <span className="zoom-row">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={settings.warmth}
              onChange={(e) => update({ warmth: Number(e.target.value) })}
              title="Warmth"
            />
            <span className="zoom-value">{settings.warmth}%</span>
          </span>
        </label>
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
          <p className="hint">Click the left or right third of the page to turn it; click the middle to show the toolbars. Double-click a panel to zoom in on it, then click to go panel by panel.</p>
        </div>
      )}

      {panel === "thumbs" && (
        <div className="thumbs-panel" onClick={() => setPanel(null)}>
          {marks.length > 0 && (
            <div className="segmented small thumbs-filter" onClick={(e) => e.stopPropagation()}>
              <button className={marksOnly ? "" : "on"} onClick={() => setMarksOnly(false)}>
                All pages
              </button>
              <button className={marksOnly ? "on" : ""} onClick={() => setMarksOnly(true)}>
                ★ Bookmarks ({marks.length})
              </button>
            </div>
          )}
          <div className="thumbs-grid" dir={mode === "rtl" ? "rtl" : "ltr"} onClick={(e) => e.stopPropagation()}>
            {pages.filter((p) => !marksOnly || !marks.length || marked.has(p.number)).map((p) => (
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
                <span>
                  {marked.has(p.number) && "★ "}
                  {p.number}
                </span>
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
          onPage={setPage}
          onEnd={showEnd}
          onClick={onStageClick}
        />
      ) : (
        <div
          ref={stageRef}
          className={`stage fit-${fit} ${mode === "rtl" ? "rtl" : ""} ${zoom > 1 && !panelMode ? "zoomed" : ""}`}
          onClick={onStageClick}
          onMouseDown={onMouseDown}
        >
          {panelMode && info && (
            <PanelView
              key={current[0]}
              src={urlOf(current[0])}
              page={current[0]}
              info={info}
              panel={panels[panelNo] ?? info.crop}
              stage={stage}
            />
          )}
          {!(panelMode && info) && spreadView(current, infos)}
        </div>
      )}
      {!vertical && slide && (
        <div
          ref={peekRef}
          aria-hidden
          className={`stage peek fit-${fit} ${mode === "rtl" ? "rtl" : ""}`}
          style={{ transform: `translateX(${slide.side === "right" ? "100%" : "-100%"})` }}
        >
          {spreadView(slide.pages, slide.pages.map((n) => (settings.crop ? pageInfoNow(urlOf(n)) : undefined)))}
        </div>
      )}

      {panelMode && !end && (
        <div className={`panel-pill ${barsHidden ? "" : "raised"}`}>
          <button onClick={() => setGuided(false)}>✕ Full page</button>
          <button onClick={() => setUi((u) => !u)} title="Show or hide the toolbars">
            {!info ? "…" : panels.length ? `Panel ${panelNo + 1} / ${panels.length}` : "Whole page"}
          </button>
        </div>
      )}
      {isMarked && <div className="ribbon" aria-label="Bookmarked" />}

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
            onChange={(e) => {
              setPanelIndex(0);
              setIndex(Number(e.target.value));
            }}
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
      {(settings.brightness < 100 || settings.warmth > 0) && (
        <div className="night" style={{ background: nightColor(settings.brightness, settings.warmth) }} />
      )}
    </div>
  );
}

/** Multiplied over everything in the reader: darker, and with less green and blue as it gets warmer. */
function nightColor(brightness: number, warmth: number) {
  const b = (brightness / 100) * 255;
  return `rgb(${b}, ${b * (1 - 0.0025 * warmth)}, ${b * (1 - 0.006 * warmth)})`;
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
          crossOrigin="anonymous"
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
