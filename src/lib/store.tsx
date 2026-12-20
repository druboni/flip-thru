import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as native from "./api";
import type { Server } from "./types";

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
