import { listen } from "@tauri-apps/api/event";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as native from "./api";
import { komga } from "./api";
import { makeDoc } from "./docs";
import { useServers } from "./store";
import type { Book, DownloadManifest } from "./types";

// ---------- saved state ----------

export interface QueueItem {
  serverId: string;
  bookId: string;
  seriesId: string;
  seriesTitle: string;
  title: string;
  pages: number;
  error?: string;
}
/** Survives closing the app; the book in progress continues from its finished pages. */
const queueDoc = makeDoc<{ paused: boolean; items: QueueItem[] }>("download-queue", { paused: false, items: [] });

export interface AutoRule {
  serverId: string;
  seriesId: string;
  title: string;
  /** How many unread books to keep on this device. */
  keep: number;
  removeFinished: boolean;
  /** Books this rule downloaded; only these are ever removed by it. */
  got: string[];
  /** Books the user removed by hand: don't fetch them again. */
  skip: string[];
}
export const autoDoc = makeDoc<{ homeOnly: boolean; rules: AutoRule[] }>("auto-download", { homeOnly: true, rules: [] });

const isRule = (r: AutoRule, serverId: string, seriesId: string) => r.serverId === serverId && r.seriesId === seriesId;

export const setAutoRule = (serverId: string, seriesId: string, title: string, patch: { keep?: number; removeFinished?: boolean }) =>
  autoDoc.update((d) => {
    const old = d.rules.find((r) => isRule(r, serverId, seriesId));
    const rest = d.rules.filter((r) => r !== old);
    const rule: AutoRule = { serverId, seriesId, title, keep: 3, removeFinished: false, got: [], skip: [], ...old, ...patch };
    return { ...d, rules: rule.keep > 0 ? [...rest, rule] : rest };
  });

const patchRule = (serverId: string, seriesId: string, fn: (r: AutoRule) => AutoRule) =>
  autoDoc.update((d) =>
    d.rules.some((r) => isRule(r, serverId, seriesId))
      ? { ...d, rules: d.rules.map((r) => (isRule(r, serverId, seriesId) ? fn(r) : r)) }
      : d,
  );

/** Fired by the reader when a book is finished, so the next ones can be fetched. */
export const BOOK_FINISHED = "book-finished";

// ---------- provider ----------

type Progress = { done: number; total: number; error?: string };
const keyOf = (serverId: string, bookId: string) => `${serverId}/${bookId}`;
const itemKey = (i: QueueItem) => keyOf(i.serverId, i.bookId);

interface DownloadCtx {
  downloads: DownloadManifest[];
  queue: QueueItem[];
  paused: boolean;
  isDownloaded: (serverId: string, bookId: string) => boolean;
  progress: (serverId: string, bookId: string) => Progress | undefined;
  start: (serverId: string, books: Book[]) => void;
  setPaused: (p: boolean) => void;
  cancel: (items: QueueItem[]) => void;
  retryFailed: () => void;
  remove: (serverId: string, bookId: string) => Promise<void>;
  reload: () => Promise<DownloadManifest[]>;
}

const DownloadContext = createContext<DownloadCtx>(null!);

export function DownloadProvider({ children }: { children: ReactNode }) {
  const { servers } = useServers();
  const [downloads, setDownloads] = useState<DownloadManifest[]>([]);
  const [pagesDone, setPagesDone] = useState<Record<string, number>>({});
  const [tick, setTick] = useState(0);
  const { items: queue, paused } = queueDoc.use();
  const auto = autoDoc.use();
  const running = useRef<string | null>(null);
  const cancelled = useRef(new Set<string>());

  const reload = useCallback(async () => {
    const list = await native.listDownloads();
    setDownloads(list);
    return list;
  }, []);

  useEffect(() => {
    reload();
    const un = listen<{ serverId: string; bookId: string; done: number }>("download-progress", (e) => {
      const { serverId, bookId, done } = e.payload;
      setPagesDone((a) => ({ ...a, [keyOf(serverId, bookId)]: done }));
    });
    return () => {
      un.then((f) => f());
    };
  }, [reload]);

  // One book at a time; each fetches four pages in parallel natively.
  useEffect(() => {
    if (paused || running.current) return;
    const next = queue.find((i) => !i.error);
    if (!next) return;
    const k = itemKey(next);
    running.current = k;
    const drop = () => queueDoc.update((q) => ({ ...q, items: q.items.filter((i) => itemKey(i) !== k) }));
    (async () => {
      try {
        await native.downloadBook(next.serverId, next.bookId);
        // Cancelled as the last page arrived: undo it.
        if (cancelled.current.has(k)) await native.deleteDownload(next.serverId, next.bookId);
        else await drop();
        await reload();
      } catch (err) {
        if (cancelled.current.has(k)) await native.discardDownload(next.serverId, next.bookId);
        else if (String(err) !== "stopped")
          await queueDoc.update((q) => ({
            ...q,
            items: q.items.map((i) => (itemKey(i) === k ? { ...i, error: String(err) } : i)),
          }));
      } finally {
        cancelled.current.delete(k);
        running.current = null;
        setPagesDone(({ [k]: _, ...a }) => a);
        setTick((t) => t + 1);
      }
    })();
  }, [queue, paused, reload, tick]);

  const isDownloaded = useCallback(
    (s: string, b: string) => downloads.some((d) => d.serverId === s && d.book.id === b),
    [downloads],
  );

  const enqueue = useCallback((serverId: string, books: Book[], have: DownloadManifest[]) => {
    const ids = new Set(books.map((b) => b.id));
    return queueDoc.update((q) => {
      // Asking again for a book that failed retries it.
      const items = q.items.map((i) => (i.serverId === serverId && ids.has(i.bookId) && i.error ? { ...i, error: undefined } : i));
      const fresh = books.filter(
        (b) =>
          !have.some((d) => d.serverId === serverId && d.book.id === b.id) &&
          !items.some((i) => i.serverId === serverId && i.bookId === b.id),
      );
      return {
        ...q,
        items: [
          ...items,
          ...fresh.map((b) => ({
            serverId,
            bookId: b.id,
            seriesId: b.seriesId,
            seriesTitle: b.seriesTitle,
            title: native.bookLabel(b),
            pages: b.media.pagesCount,
          })),
        ],
      };
    });
  }, []);

  const start = useCallback((serverId: string, books: Book[]) => void enqueue(serverId, books, downloads), [enqueue, downloads]);

  const setPaused = useCallback((p: boolean) => {
    queueDoc.update((q) => ({ ...q, paused: p }));
    const [s, b] = (running.current ?? "").split("/");
    if (p && b) native.stopDownload(s, b);
  }, []);

  /** Books taken away by hand stay away, even if their series downloads automatically. */
  const skipAuto = (serverId: string, seriesId: string, bookId: string) =>
    patchRule(serverId, seriesId, (r) => ({ ...r, got: r.got.filter((x) => x !== bookId), skip: [...new Set([...r.skip, bookId])] }));

  const cancel = useCallback((items: QueueItem[]) => {
    const keys = new Set(items.map(itemKey));
    for (const i of items) {
      if (running.current === itemKey(i)) {
        cancelled.current.add(itemKey(i));
        native.stopDownload(i.serverId, i.bookId);
      } else native.discardDownload(i.serverId, i.bookId);
      skipAuto(i.serverId, i.seriesId, i.bookId);
    }
    queueDoc.update((q) => ({ ...q, items: q.items.filter((i) => !keys.has(itemKey(i))) }));
  }, []);

  const retryFailed = useCallback(
    () =>
      void queueDoc.update((q) =>
        q.items.some((i) => i.error) ? { ...q, items: q.items.map((i) => ({ ...i, error: undefined })) } : q,
      ),
    [],
  );

  const remove = useCallback(
    async (serverId: string, bookId: string) => {
      const d = downloads.find((x) => x.serverId === serverId && x.book.id === bookId);
      await native.deleteDownload(serverId, bookId);
      if (d) await skipAuto(serverId, d.book.seriesId, bookId);
      await reload();
    },
    [downloads, reload],
  );

  // ---------- automatic downloads ----------

  const busy = useRef(false);
  const again = useRef(false);
  const runAuto = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      await Promise.all([autoDoc.ready(), queueDoc.ready()]);
      const { rules, homeOnly } = autoDoc.get();
      if (!rules.length) return;
      // The server has to know what was read offline before anything is removed.
      const unsent = await native.flushProgress();
      for (const server of servers) {
        const mine = rules.filter((r) => r.serverId === server.id);
        if (!mine.length) continue;
        if (homeOnly && server.altUrl && !(await native.mainAddressReachable(server.id))) continue;
        for (const rule of mine) {
          const books = (await komga.seriesBooks(server.id, rule.seriesId).catch(() => null))?.content;
          if (!books) continue;
          const open = location.hash;
          let have = await native.listDownloads();
          if (rule.removeFinished && unsent === 0) {
            const gone: string[] = [];
            for (const b of books) {
              if (!b.readProgress?.completed || !rule.got.includes(b.id) || open.includes(b.id)) continue;
              if (have.some((d) => d.serverId === server.id && d.book.id === b.id)) await native.deleteDownload(server.id, b.id);
              gone.push(b.id);
            }
            if (gone.length) {
              await patchRule(server.id, rule.seriesId, (r) => ({ ...r, got: r.got.filter((x) => !gone.includes(x)) }));
              have = await reload();
            }
          }
          const want = books
            .filter((b) => !b.readProgress?.completed && b.media.pagesCount > 0 && b.media.mediaProfile !== "EPUB")
            .slice(0, rule.keep)
            .filter(
              (b) =>
                !rule.skip.includes(b.id) &&
                !have.some((d) => d.serverId === server.id && d.book.id === b.id) &&
                !queueDoc.get().items.some((i) => i.serverId === server.id && i.bookId === b.id),
            );
          if (!want.length) continue;
          await patchRule(server.id, rule.seriesId, (r) => ({ ...r, got: [...new Set([...r.got, ...want.map((b) => b.id)])] }));
          await enqueue(server.id, want, have);
        }
      }
    } catch (e) {
      console.warn(`Automatic downloads: ${e}`);
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        runAuto();
      }
    }
  }, [servers, reload, enqueue]);

  // On start, when a rule changes, after finishing a book, on coming back to the app, and every half hour.
  const ruleKey = JSON.stringify([auto.homeOnly, auto.rules.map((r) => [r.serverId, r.seriesId, r.keep, r.removeFinished])]);
  useEffect(() => {
    runAuto();
  }, [runAuto, ruleKey]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // iOS cuts connections while the app is in the background; carry on from the pages we have.
      retryFailed();
      runAuto();
    };
    const t = setInterval(runAuto, 30 * 60_000);
    window.addEventListener(BOOK_FINISHED, runAuto);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      window.removeEventListener(BOOK_FINISHED, runAuto);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [runAuto, retryFailed]);

  const progress = useCallback(
    (s: string, b: string): Progress | undefined => {
      const i = queue.find((x) => x.serverId === s && x.bookId === b);
      return i && { done: pagesDone[keyOf(s, b)] ?? 0, total: i.pages, error: i.error };
    },
    [queue, pagesDone],
  );

  const value = useMemo(
    () => ({ downloads, queue, paused, isDownloaded, progress, start, setPaused, cancel, retryFailed, remove, reload }),
    [downloads, queue, paused, isDownloaded, progress, start, setPaused, cancel, retryFailed, remove, reload],
  );
  return <DownloadContext.Provider value={value}>{children}</DownloadContext.Provider>;
}

export const useDownloads = () => useContext(DownloadContext);
