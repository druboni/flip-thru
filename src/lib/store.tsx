import { listen } from "@tauri-apps/api/event";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as native from "./api";
import type { Book, DownloadManifest, Server } from "./types";

// ---------- servers ----------

interface ServerCtx {
  servers: Server[];
  current: Server | null;
  loaded: boolean;
  setCurrent: (id: string) => void;
  refresh: () => Promise<void>;
}

const ServerContext = createContext<ServerCtx>(null!);
const CURRENT_KEY = "currentServer";

export function ServerProvider({ children }: { children: ReactNode }) {
  const [servers, setServers] = useState<Server[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(() => localStorage.getItem(CURRENT_KEY));
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    setServers(await native.listServers());
    setLoaded(true);
  }, []);

  useEffect(() => {
    refresh();
    // Retry queued read-progress now and every two minutes.
    native.flushProgress().catch(() => {});
    const t = setInterval(() => native.flushProgress().catch(() => {}), 120_000);
    return () => clearInterval(t);
  }, [refresh]);

  const setCurrent = useCallback((id: string) => {
    localStorage.setItem(CURRENT_KEY, id);
    setCurrentId(id);
  }, []);

  const current = servers.find((s) => s.id === currentId) ?? servers[0] ?? null;
  const value = useMemo(() => ({ servers, current, loaded, setCurrent, refresh }), [servers, current, loaded, setCurrent, refresh]);
  return <ServerContext.Provider value={value}>{children}</ServerContext.Provider>;
}

export const useServers = () => useContext(ServerContext);

/** The active server; components using this are only rendered once one exists. */
export function useServer(): Server {
  const { current } = useServers();
  if (!current) throw new Error("no server");
  return current;
}

// ---------- downloads ----------

type Progress = { done: number; total: number; error?: string };
const key = (serverId: string, bookId: string) => `${serverId}/${bookId}`;

interface DownloadCtx {
  downloads: DownloadManifest[];
  active: Record<string, Progress>;
  isDownloaded: (serverId: string, bookId: string) => boolean;
  progress: (serverId: string, bookId: string) => Progress | undefined;
  start: (serverId: string, books: Book[]) => void;
  remove: (serverId: string, bookId: string) => Promise<void>;
  reload: () => Promise<void>;
}

const DownloadContext = createContext<DownloadCtx>(null!);

export function DownloadProvider({ children }: { children: ReactNode }) {
  const [downloads, setDownloads] = useState<DownloadManifest[]>([]);
  const [active, setActive] = useState<Record<string, Progress>>({});
  const [queue, setQueue] = useState<{ serverId: string; bookId: string }[]>([]);
  const [running, setRunning] = useState(false);

  const reload = useCallback(async () => setDownloads(await native.listDownloads()), []);

  useEffect(() => {
    reload();
    const un = listen<{ serverId: string; bookId: string; done: number; total: number }>("download-progress", (e) => {
      const { serverId, bookId, done, total } = e.payload;
      setActive((a) => ({ ...a, [key(serverId, bookId)]: { done, total } }));
    });
    return () => {
      un.then((f) => f());
    };
  }, [reload]);

  // Process one book at a time; each book downloads 4 pages in parallel natively.
  useEffect(() => {
    if (running || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    setRunning(true);
    const k = key(next.serverId, next.bookId);
    native
      .downloadBook(next.serverId, next.bookId)
      .then(() => {
        setActive(({ [k]: _, ...a }) => a);
        return reload();
      })
      .catch((err) => setActive((a) => ({ ...a, [k]: { done: 0, total: 0, error: String(err) } })))
      .finally(() => setRunning(false));
  }, [queue, running, reload]);

  const isDownloaded = useCallback(
    (s: string, b: string) => downloads.some((d) => d.serverId === s && d.book.id === b),
    [downloads],
  );

  const start = useCallback(
    (serverId: string, books: Book[]) => {
      const fresh = books.filter((b) => !isDownloaded(serverId, b.id) && !active[key(serverId, b.id)]?.total);
      setActive((a) => {
        const n = { ...a };
        fresh.forEach((b) => (n[key(serverId, b.id)] = { done: 0, total: b.media.pagesCount }));
        return n;
      });
      setQueue((q) => [...q, ...fresh.map((b) => ({ serverId, bookId: b.id }))]);
    },
    [isDownloaded, active],
  );

  const remove = useCallback(
    async (serverId: string, bookId: string) => {
      await native.deleteDownload(serverId, bookId);
      setActive(({ [key(serverId, bookId)]: _, ...a }) => a);
      await reload();
    },
    [reload],
  );

  const progress = useCallback((s: string, b: string) => active[key(s, b)], [active]);

  const value = useMemo(
    () => ({ downloads, active, isDownloaded, progress, start, remove, reload }),
    [downloads, active, isDownloaded, progress, start, remove, reload],
  );
  return <DownloadContext.Provider value={value}>{children}</DownloadContext.Provider>;
}

export const useDownloads = () => useContext(DownloadContext);

// ---------- small async helper ----------

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fn().then(
      (data) => alive && setState({ data, loading: false }),
      (e) => alive && setState({ error: String(e), loading: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}
