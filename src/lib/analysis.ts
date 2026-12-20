import { useEffect, useState } from "react";
import { analyzePixels, type PageAnalysis } from "./panels";

export interface PageInfo extends PageAnalysis {
  width: number;
  height: number;
}

/** Plenty to find gutters, small enough to take a few milliseconds. */
const MAX_SIDE = 900;
const started = new Map<string, Promise<PageInfo>>();
const finished = new Map<string, PageInfo>();

/** Loads a page image. Same CORS mode everywhere, so the webview can reuse it. */
export function loadPage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("page failed to load"));
    img.src = url;
  });
}

/** A page's analysis if it is already done, without starting it. */
export const pageInfoNow = (url: string): PageInfo | undefined => finished.get(url);

export function analyzePage(url: string): Promise<PageInfo> {
  let p = started.get(url);
  if (!p) {
    p = loadPage(url).then((img) => {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      const k = Math.min(1, MAX_SIDE / Math.max(width, height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(width * k));
      c.height = Math.max(1, Math.round(height * k));
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const info = { width, height, ...analyzePixels(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height) };
      finished.set(url, info);
      return info;
    });
    started.set(url, p);
    p.catch(() => started.delete(url));
  }
  return p;
}

/** Analysis of the pages on screen (undefined until ready), working ahead on the next ones. */
export function usePageInfo(urls: string[], ahead: string[], enabled: boolean): (PageInfo | undefined)[] {
  const [, redraw] = useState(0);
  const key = urls.join("\n");
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    (async () => {
      if (urls.some((u) => !finished.has(u))) {
        await Promise.all(urls.map((u) => analyzePage(u).catch(() => {})));
        if (alive) redraw((n) => n + 1);
      }
      for (const u of ahead) {
        if (!alive) return;
        await analyzePage(u).catch(() => {});
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return urls.map((u) => (enabled ? finished.get(u) : undefined));
}
