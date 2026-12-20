import { bookLabel } from "./api";
import { makeDoc } from "./docs";
import type { Book } from "./types";

export interface Bookmark {
  serverId: string;
  bookId: string;
  seriesId: string;
  seriesTitle: string;
  title: string;
  page: number;
  pages: number;
  addedAt: number;
}

export const bookmarks = makeDoc<Bookmark[]>("bookmarks", []);

const same = (a: Bookmark, serverId: string, bookId: string, page: number) =>
  a.serverId === serverId && a.bookId === bookId && a.page === page;

export const removeBookmark = (b: Bookmark) =>
  bookmarks.update((list) => list.filter((x) => !same(x, b.serverId, b.bookId, b.page)));

export const toggleBookmark = (serverId: string, book: Book, page: number, pages: number) =>
  bookmarks.update((list) =>
    list.some((x) => same(x, serverId, book.id, page))
      ? list.filter((x) => !same(x, serverId, book.id, page))
      : [
          ...list,
          {
            serverId,
            bookId: book.id,
            seriesId: book.seriesId,
            seriesTitle: book.seriesTitle,
            title: bookLabel(book),
            page,
            pages,
            addedAt: Date.now(),
          },
        ],
  );
