import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

// App-wide preferences, kept in localStorage.

export type Theme = "dark" | "light" | "system";
export type CoverSize = "small" | "medium" | "large";
export type ReaderBg = "black" | "gray" | "white";

export interface Settings {
  theme: Theme;
  coverSize: CoverSize;
  readerBg: ReaderBg;
  /** Webtoon page width, percent of the window. */
  webtoonWidth: number;
  /** Space / Page Down scroll through a tall or zoomed page before turning. */
  smartScroll: boolean;
  /** Trim blank page margins in the reader. */
  crop: boolean;
  /** Reader brightness, percent. */
  brightness: number;
  /** Reader warmth (less blue light), percent. */
  warmth: number;
}

const DEFAULTS: Settings = {
  theme: "dark",
  coverSize: "medium",
  readerBg: "black",
  webtoonWidth: 60, smartScroll: true, crop: false, brightness: 100, warmth: 0 };
const KEY = "settings";
const COVER_PX: Record<CoverSize, number> = { small: 120, medium: 150, large: 190 };

function load(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

interface Ctx {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
}
const SettingsContext = createContext<Ctx>(null!);

function useSystemDark() {
  const mq = useMemo(() => window.matchMedia("(prefers-color-scheme: dark)"), []);
  const [dark, setDark] = useState(mq.matches);
  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [mq]);
  return dark;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(load);
  const systemDark = useSystemDark();

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => {
      const n = { ...s, ...patch };
      localStorage.setItem(KEY, JSON.stringify(n));
      return n;
    });
  }, []);

  const resolved = settings.theme === "system" ? (systemDark ? "dark" : "light") : settings.theme;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.style.setProperty("--card-w", `${COVER_PX[settings.coverSize]}px`);
  }, [resolved, settings.coverSize]);

  const value = useMemo(() => ({ settings, update }), [settings, update]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);
