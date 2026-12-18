// Subset of Komga's REST DTOs (api/v1) that the app uses.

export type AuthKind = "basic" | "apikey";

export interface Server {
  id: string;
  name: string;
  url: string;
  altUrl?: string | null;
  authKind: AuthKind;
  username?: string | null;
}

export type Auth =
  | { kind: "basic"; username: string; password: string }
  | { kind: "apikey"; key: string };

export interface Paged<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
  first: boolean;
  last: boolean;
  empty: boolean;
}

export interface Library {
  id: string;
  name: string;
  unavailable?: boolean;
}

export type ReadingDirection = "LEFT_TO_RIGHT" | "RIGHT_TO_LEFT" | "VERTICAL" | "WEBTOON" | "";
export type ReadStatus = "UNREAD" | "IN_PROGRESS" | "READ";

export interface Series {
  id: string;
  libraryId: string;
  name: string;
  booksCount: number;
  booksReadCount: number;
  booksUnreadCount: number;
  booksInProgressCount: number;
  metadata: {
    title: string;
    status: string;
    summary: string;
    readingDirection: ReadingDirection;
    publisher: string;
    genres: string[];
    tags: string[];
    language: string;
    ageRating?: number | null;
  };
  booksMetadata: {
    summary: string;
    releaseDate?: string | null;
    authors: { name: string; role: string }[];
    tags?: string[];
  };
}

export interface ReadProgress {
  page: number;
  completed: boolean;
  readDate?: string;
}

export interface Book {
  id: string;
  seriesId: string;
  seriesTitle: string;
  libraryId: string;
  name: string;
  number: number;
  size: string;
  sizeBytes: number;
  media: { status: string; mediaType: string; pagesCount: number; mediaProfile?: string };
  metadata: {
    title: string;
    number: string;
    numberSort: number;
    summary: string;
    releaseDate?: string | null;
    authors?: { name: string; role: string }[];
  };
  readProgress: ReadProgress | null;
}

export interface BookPage {
  number: number;
  fileName?: string;
  mediaType: string;
  width?: number | null;
  height?: number | null;
}

export interface DownloadManifest {
  serverId: string;
  book: Book;
  series: Series | null;
  pages: (BookPage & { file: string })[];
  thumbnail: string | null;
  sizeBytes: number;
  downloadedAt: number;
}

export interface Collection {
  id: string;
  name: string;
  ordered: boolean;
  seriesIds: string[];
  filtered: boolean;
}

export interface ReadList {
  id: string;
  name: string;
  summary: string;
  ordered: boolean;
  bookIds: string[];
  filtered: boolean;
}
