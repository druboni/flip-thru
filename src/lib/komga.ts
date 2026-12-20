// Komga REST endpoints used by the app. Kept free of Tauri imports so the
// dev smoke test (dev/smoke.ts) can exercise the exact same paths over fetch.
import type { Book, BookPage, Collection, Library, Paged, ReadList, ReadStatus, Series } from "./types";

export type Call = <T>(serverId: string, path: string, method?: string, body?: unknown) => Promise<T>;


function qs(params: Record<string, string | number | boolean | string[] | undefined | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => u.append(k, x));
    else u.append(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

export interface SeriesQuery {
  libraryId?: string;
  search?: string;
  readStatus?: ReadStatus[];
  publisher?: string;
  genre?: string;
  sort?: string;
  page?: number;
  size?: number;
}

export function makeKomga(api: Call) {
  return {
  libraries: (s: string) => api<Library[]>(s, "/api/v1/libraries"),

  series: (s: string, q: SeriesQuery = {}) =>
    api<Paged<Series>>(
      s,
      "/api/v1/series" +
        qs({
          library_id: q.libraryId,
          search: q.search,
          read_status: q.readStatus,
          publisher: q.publisher,
          genre: q.genre,
          sort: q.sort ?? "metadata.titleSort,asc",
          page: q.page ?? 0,
          size: q.size ?? 60,
        }),
    ),
  seriesById: (s: string, id: string) => api<Series>(s, `/api/v1/series/${id}`),
  seriesBooks: (s: string, id: string) =>
    api<Paged<Book>>(s, `/api/v1/series/${id}/books` + qs({ unpaged: true, sort: "metadata.numberSort,asc" })),
  newSeries: (s: string, libraryId?: string) =>
    api<Paged<Series>>(s, "/api/v1/series/new" + qs({ library_id: libraryId, size: 20 })),
  updatedSeries: (s: string, libraryId?: string) =>
    api<Paged<Series>>(s, "/api/v1/series/updated" + qs({ library_id: libraryId, size: 20 })),
  markSeriesRead: (s: string, id: string) => api<void>(s, `/api/v1/series/${id}/read-progress`, "POST"),
  markSeriesUnread: (s: string, id: string) => api<void>(s, `/api/v1/series/${id}/read-progress`, "DELETE"),

  keepReading: (s: string, libraryId?: string) =>
    api<Paged<Book>>(
      s,
      "/api/v1/books" + qs({ library_id: libraryId, read_status: ["IN_PROGRESS"], sort: "readProgress.readDate,desc", size: 20 }),
    ),
  onDeck: (s: string, libraryId?: string) =>
    api<Paged<Book>>(s, "/api/v1/books/ondeck" + qs({ library_id: libraryId, size: 20 })),
  searchBooks: (s: string, search: string) =>
    api<Paged<Book>>(s, "/api/v1/books" + qs({ search, size: 30, sort: "metadata.title,asc" })),
  book: (s: string, id: string) => api<Book>(s, `/api/v1/books/${id}`),
  bookPages: (s: string, id: string) => api<BookPage[]>(s, `/api/v1/books/${id}/pages`),
  nextBook: (s: string, id: string) => api<Book>(s, `/api/v1/books/${id}/next`).catch(() => null),
  prevBook: (s: string, id: string) => api<Book>(s, `/api/v1/books/${id}/previous`).catch(() => null),
  markBookUnread: (s: string, id: string) => api<void>(s, `/api/v1/books/${id}/read-progress`, "DELETE"),
  markBookRead: (s: string, id: string) => api<void>(s, `/api/v1/books/${id}/read-progress`, "PATCH", { completed: true }),
  latestBooks: (s: string, libraryId?: string) =>
    api<Paged<Book>>(s, "/api/v1/books/latest" + qs({ library_id: libraryId, size: 20 })),

  collections: (s: string) => api<Paged<Collection>>(s, "/api/v1/collections" + qs({ unpaged: true })),
  collection: (s: string, id: string) => api<Collection>(s, `/api/v1/collections/${id}`),
  collectionSeries: (s: string, id: string) =>
    api<Paged<Series>>(s, `/api/v1/collections/${id}/series` + qs({ unpaged: true })),

  readLists: (s: string) => api<Paged<ReadList>>(s, "/api/v1/readlists" + qs({ unpaged: true })),
  readList: (s: string, id: string) => api<ReadList>(s, `/api/v1/readlists/${id}`),
  readListBooks: (s: string, id: string) => api<Paged<Book>>(s, `/api/v1/readlists/${id}/books` + qs({ unpaged: true })),
  readListNext: (s: string, id: string, bookId: string) =>
    api<Book>(s, `/api/v1/readlists/${id}/books/${bookId}/next`).catch(() => null),

  // Changing lists needs an admin account on the Komga server.
  createCollection: (s: string, name: string, seriesIds: string[]) =>
    api<Collection>(s, "/api/v1/collections", "POST", { name, ordered: false, seriesIds }),
  setCollectionSeries: (s: string, id: string, seriesIds: string[]) =>
    api<void>(s, `/api/v1/collections/${id}`, "PATCH", { seriesIds }),
  deleteCollection: (s: string, id: string) => api<void>(s, `/api/v1/collections/${id}`, "DELETE"),
  createReadList: (s: string, name: string, bookIds: string[]) =>
    api<ReadList>(s, "/api/v1/readlists", "POST", { name, summary: "", ordered: true, bookIds }),
  setReadListBooks: (s: string, id: string, bookIds: string[]) =>
    api<void>(s, `/api/v1/readlists/${id}`, "PATCH", { bookIds }),
  deleteReadList: (s: string, id: string) => api<void>(s, `/api/v1/readlists/${id}`, "DELETE"),

  /** Books with a read date (finished or in progress), most recent first. */
  readHistory: (s: string, page: number, size: number) =>
    api<Paged<Book>>(
      s,
      "/api/v1/books" + qs({ read_status: ["READ", "IN_PROGRESS"], sort: "readProgress.readDate,desc", page, size }),
    ),

  genres: (s: string, libraryId?: string) => api<string[]>(s, "/api/v1/genres" + qs({ library_id: libraryId })),
  publishers: (s: string, libraryId?: string) => api<string[]>(s, "/api/v1/publishers" + qs({ library_id: libraryId })),
};
}


