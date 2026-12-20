import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { makeKomga } from "./komga";
import type { Auth, Book, DownloadManifest, Server } from "./types";

// ---------- native commands ----------

export const listServers = () => invoke<Server[]>("list_servers");
export const saveServer = (args: { id?: string; name: string; url: string; altUrl?: string; auth: Auth }) =>
  invoke<Server>("save_server", args);
export const removeServer = (id: string) => invoke<void>("remove_server", { id });

export const downloadBook = (serverId: string, bookId: string) =>
  invoke<DownloadManifest>("download_book", { serverId, bookId });
export const listDownloads = () => invoke<DownloadManifest[]>("list_downloads");
export const getDownload = (serverId: string, bookId: string) =>
  invoke<DownloadManifest | null>("get_download", { serverId, bookId });
export const deleteDownload = (serverId: string, bookId: string) =>
  invoke<void>("delete_download", { serverId, bookId });

export const stopDownload = (serverId: string, bookId: string) => invoke<void>("stop_download", { serverId, bookId });
export const discardDownload = (serverId: string, bookId: string) =>
  invoke<void>("discard_download", { serverId, bookId });

export const loadDoc = <T>(name: string) => invoke<T | null>("load_doc", { name });
export const saveDoc = (name: string, value: unknown) => invoke<void>("save_doc", { name, value });
export const mainAddressReachable = (serverId: string) => invoke<boolean>("main_address_reachable", { serverId });

export const saveProgress = (serverId: string, bookId: string, page: number, completed: boolean) =>
  invoke<boolean>("save_progress", { serverId, bookId, page, completed });
export const flushProgress = () => invoke<number>("flush_progress");

export function api<T>(serverId: string, path: string, method = "GET", body?: unknown): Promise<T> {
  return invoke<T>("api", { serverId, method, path, body: body ?? null });
}

// ---------- images (served by the kimg:// protocol, auth added natively) ----------

// "kimg://localhost/" on macOS/Linux, "http://kimg.localhost/" on Windows.
const IMG_BASE = convertFileSrc("", "kimg");

export const imageUrl = (serverId: string, path: string) => `${IMG_BASE}${serverId}${path}`;
export const seriesThumb = (serverId: string, id: string) => imageUrl(serverId, `/api/v1/series/${id}/thumbnail`);
export const bookThumb = (serverId: string, id: string) => imageUrl(serverId, `/api/v1/books/${id}/thumbnail`);
export const pageUrl = (serverId: string, bookId: string, n: number) =>
  imageUrl(serverId, `/api/v1/books/${bookId}/pages/${n}`);
export const pageThumb = (serverId: string, bookId: string, n: number) =>
  imageUrl(serverId, `/api/v1/books/${bookId}/pages/${n}/thumbnail`);
export const collectionThumb = (serverId: string, id: string) => imageUrl(serverId, `/api/v1/collections/${id}/thumbnail`);
export const readListThumb = (serverId: string, id: string) => imageUrl(serverId, `/api/v1/readlists/${id}/thumbnail`);

// ---------- Komga endpoints (definitions live in komga.ts) ----------

export const komga = makeKomga(api);
export type { SeriesQuery } from "./komga";

export function bookLabel(b: Book): string {
  const t = b.metadata.title || b.name;
  const n = b.metadata.number;
  return n && !t.includes(n) ? `#${n} · ${t}` : t;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
