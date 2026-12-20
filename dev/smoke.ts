// Smoke test: calls every Komga endpoint the app uses (via the same
// src/lib/komga.ts definitions) and checks the results make sense.
//
//   node dev/smoke.ts                      # against the local test server
//   KOMGA_URL=… KOMGA_USER=… KOMGA_PASS=… READONLY=1 node dev/smoke.ts
//
// READONLY=1 skips everything that changes read progress.
import { makeKomga, type Call } from "../src/lib/komga.ts";

const URL = process.env.KOMGA_URL ?? "http://localhost:25601";
const USER = process.env.KOMGA_USER ?? "admin@test.local";
const PASS = process.env.KOMGA_PASS ?? "testpass123";
const READONLY = !!process.env.READONLY;
const TEST_SERVER = !process.env.KOMGA_URL; // data-specific assertions only apply to the generated library
const auth = "Basic " + Buffer.from(`${USER}:${PASS}`).toString("base64");

const call: Call = async <T,>(_s: string, path: string, method = "GET", body?: unknown): Promise<T> => {
  const r = await fetch(URL + path, {
    method,
    headers: { Authorization: auth, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} → HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const text = await r.text();
  return (text ? JSON.parse(text) : null) as T;
};
const k = makeKomga(call);
const S = "test";

let pass = 0;
let fail = 0;
async function check(name: string, fn: () => Promise<string | void>) {
  try {
    const note = await fn();
    pass++;
    console.log(`  ok   ${name}${note ? `  (${note})` : ""}`);
  } catch (e) {
    fail++;
    console.log(`  FAIL ${name}\n       ${(e as Error).message}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
async function image(path: string) {
  const r = await fetch(URL + path, { headers: { Authorization: auth } });
  assert(r.ok, `${path} → HTTP ${r.status}`);
  const ct = r.headers.get("content-type") ?? "";
  assert(ct.startsWith("image/"), `${path} content-type ${ct}`);
  return `${ct}, ${(await r.arrayBuffer()).byteLength} B`;
}

console.log(`Komga smoke test → ${URL}${READONLY ? " (read-only)" : ""}`);

const libs = await k.libraries(S);
const libId = libs[0]?.id;
await check("libraries", async () => {
  assert(libs.length > 0, "no libraries");
  return `${libs.length}: ${libs.map((l) => l.name).join(", ")}`;
});

const all = await k.series(S);
await check("series (default sort, page 0)", async () => {
  assert(all.content.length > 0, "empty");
  const titles = all.content.map((s) => s.metadata.title);
  assert(JSON.stringify(titles) === JSON.stringify([...titles].sort((a, b) => a.localeCompare(b))) || !TEST_SERVER, "not sorted by title");
  return `${all.totalElements} series, ${all.totalPages} pages`;
});
await check("series paging (page 1)", async () => {
  const p1 = await k.series(S, { page: 1 });
  if (TEST_SERVER) assert(p1.content.length > 0 && p1.number === 1, "page 1 empty");
  return `${p1.content.length} on page 1`;
});
await check("series by library", async () => `${(await k.series(S, { libraryId: libId })).totalElements}`);
await check("series sorts", async () => {
  for (const sort of ["metadata.titleSort,desc", "createdDate,desc", "lastModifiedDate,desc", "booksMetadata.releaseDate,desc"]) await k.series(S, { sort });
});
await check("series search", async () => {
  const r = await k.series(S, { search: TEST_SERVER ? "Manga" : all.content[0].metadata.title.split(" ")[0] });
  if (TEST_SERVER) assert(r.content.some((s) => s.metadata.title === "Test Manga"), "Test Manga not found");
  return `${r.totalElements} hits`;
});
const publishers = await k.publishers(S);
const genres = await k.genres(S);
await check("publishers / genres", async () => {
  if (TEST_SERVER) assert(publishers.includes("Manga House") && genres.some((g) => g.toLowerCase() === "comedy"), `got ${publishers} / ${genres}`);
  return `${publishers.length} publishers, ${genres.length} genres`;
});
await check("series filter by publisher", async () => {
  const p = TEST_SERVER ? "Manga House" : publishers[0];
  if (!p) return "no publishers";
  const r = await k.series(S, { publisher: p });
  assert(r.content.every((s) => s.metadata.publisher === p), "publisher filter leaked other series");
  return `${p}: ${r.totalElements}`;
});
await check("series filter by genre", async () => {
  const g = TEST_SERVER ? "Comedy" : genres[0];
  if (!g) return "no genres";
  const r = await k.series(S, { genre: g });
  if (TEST_SERVER) assert(r.totalElements === 35, `expected 35 Comedy, got ${r.totalElements}`);
  return `${g}: ${r.totalElements}`;
});
await check("series filter by read status", async () => {
  const r = await k.series(S, { readStatus: ["UNREAD", "IN_PROGRESS"] });
  return `${r.totalElements} unread/in progress`;
});
await check("new / updated series", async () => `${(await k.newSeries(S)).content.length} / ${(await k.updatedSeries(S)).content.length}`);

const target = TEST_SERVER ? (await k.series(S, { search: "Test LTR Comic" })).content[0] : all.content[0];
const books = (await k.seriesBooks(S, target.id)).content;
await check("series by id + books", async () => {
  const s = await k.seriesById(S, target.id);
  assert(s.id === target.id, "id mismatch");
  assert(books.length > 0, "no books");
  assert(books.every((b, i) => i === 0 || b.metadata.numberSort >= books[i - 1].metadata.numberSort), "books not in number order");
  return `${s.metadata.title}: ${books.length} books, direction=${s.metadata.readingDirection || "(unset)"}`;
});
await check("reading directions", async () => {
  if (!TEST_SERVER) return "skipped";
  const dir = async (name: string) => (await k.series(S, { search: name })).content.find((s) => s.metadata.title === name)!.metadata.readingDirection;
  assert((await dir("Test Manga")) === "RIGHT_TO_LEFT", "manga not RTL");
  assert((await dir("Test Webtoon")) === "WEBTOON", "webtoon not WEBTOON");
});

const b1 = books[0];
const pages = await k.bookPages(S, b1.id);
await check("book + pages", async () => {
  const b = await k.book(S, b1.id);
  assert(b.id === b1.id, "id mismatch");
  assert(pages.length === b.media.pagesCount, `pages ${pages.length} != pagesCount ${b.media.pagesCount}`);
  assert(pages.every((p) => p.width && p.height), "pages missing dimensions (spreads/aspect ratio need them)");
  const wide = pages.filter((p) => p.width! > p.height!).map((p) => p.number);
  if (TEST_SERVER) assert(JSON.stringify(wide) === "[6]", `expected wide page [6], got ${wide}`);
  return `${pages.length} pages, wide: [${wide}]`;
});
await check("next / previous book", async () => {
  const next = await k.nextBook(S, b1.id);
  const prev = await k.prevBook(S, b1.id);
  if (books.length > 1) assert(next?.id === books[1].id, "next is not book 2");
  assert(prev === null, "first book has a previous");
  return `next=${next?.metadata.title ?? "none"}`;
});
await check("thumbnails + page image", async () => {
  const a = await image(`/api/v1/series/${target.id}/thumbnail`);
  const b = await image(`/api/v1/books/${b1.id}/thumbnail`);
  const c = await image(`/api/v1/books/${b1.id}/pages/1`);
  return `${a} | ${b} | ${c}`;
});
await check("search books", async () => `${(await k.searchBooks(S, target.metadata.title)).totalElements} hits`);
await check("page thumbnail", async () => image(`/api/v1/books/${b1.id}/pages/2/thumbnail`));
await check("recently added books", async () => {
  const r = await k.latestBooks(S);
  assert(r.content.length > 0, "empty");
  return `${r.content.length}`;
});
await check("collections", async () => {
  const cs = await k.collections(S);
  if (TEST_SERVER) assert(cs.content.some((c) => c.name === "Test Collection"), "Test Collection missing (re-run setup.sh)");
  const c = cs.content[0];
  if (!c) return "none";
  assert((await k.collection(S, c.id)).id === c.id, "id mismatch");
  const series = await k.collectionSeries(S, c.id);
  assert(series.content.length === c.seriesIds.length, `series ${series.content.length} != ${c.seriesIds.length}`);
  if (TEST_SERVER) assert(series.content.map((x) => x.metadata.title).join() === "Test LTR Comic,Test Manga,Test Webtoon", "collection order");
  return `${cs.totalElements}; ${c.name}: ${series.content.length} series | ${await image(`/api/v1/collections/${c.id}/thumbnail`)}`;
});
await check("read lists + next in list", async () => {
  const rls = await k.readLists(S);
  if (TEST_SERVER) assert(rls.content.some((r) => r.name === "Test Read List"), "Test Read List missing (re-run setup.sh)");
  const r = rls.content[0];
  if (!r) return "none";
  assert((await k.readList(S, r.id)).id === r.id, "id mismatch");
  const bs = (await k.readListBooks(S, r.id)).content;
  assert(bs.map((b) => b.id).join() === r.bookIds.join(), "books not in list order");
  if (bs.length > 1) assert((await k.readListNext(S, r.id, bs[0].id))?.id === bs[1].id, "next in list is wrong");
  assert((await k.readListNext(S, r.id, bs[bs.length - 1].id)) === null, "last book has a next");
  if (TEST_SERVER) assert(bs[1].seriesTitle === "Test Manga", "list should jump series");
  return `${rls.totalElements}; ${r.name}: ${bs.length} books | ${await image(`/api/v1/readlists/${r.id}/thumbnail`)}`;
});

if (!READONLY) {
  await check("read progress → keep reading / on deck", async () => {
    await call(S, `/api/v1/books/${b1.id}/read-progress`, "PATCH", { page: 3, completed: false });
    const b = await k.book(S, b1.id);
    assert(b.readProgress?.page === 3 && !b.readProgress.completed, `progress is ${JSON.stringify(b.readProgress)}`);
    const keep = await k.keepReading(S);
    assert(keep.content[0]?.id === b1.id, "book not first in Keep Reading");
    await call(S, `/api/v1/books/${b1.id}/read-progress`, "PATCH", { page: pages.length, completed: true });
    const deck = await k.onDeck(S);
    if (books.length > 1) assert(deck.content.some((x) => x.id === books[1].id), "book 2 not On Deck after finishing book 1");
    return `keepReading=${keep.content.length}, onDeck=${deck.content.length}`;
  });
  await check("mark book read / unread", async () => {
    const last = books[books.length - 1];
    await k.markBookRead(S, last.id);
    const b = await k.book(S, last.id);
    assert(b.readProgress?.completed, `not completed: ${JSON.stringify(b.readProgress)}`);
    await k.markBookUnread(S, last.id);
    assert((await k.book(S, last.id)).readProgress === null, "still has progress");
  });
  await check("mark series read / unread", async () => {
    await k.markSeriesRead(S, target.id);
    assert((await k.seriesById(S, target.id)).booksReadCount === books.length, "not all read");
    assert((await k.series(S, { readStatus: ["READ"] })).content.some((s) => s.id === target.id), "READ filter misses it");
    await k.markSeriesUnread(S, target.id);
    assert((await k.seriesById(S, target.id)).booksReadCount === 0, "still read");
    await k.markBookUnread(S, b1.id).catch(() => {}); // already unread: fine either way
  });
}

if (!READONLY && TEST_SERVER) {
  await check("create, change and delete a collection and a read list", async () => {
    const [a, b] = (await k.series(S, { size: 2 })).content.map((x) => x.id);
    const c = await k.createCollection(S, `Smoke ${Date.now()}`, [a]);
    await k.setCollectionSeries(S, c.id, [a, b]);
    assert((await k.collection(S, c.id)).seriesIds.length === 2, "series not added");
    await k.setCollectionSeries(S, c.id, [b]);
    assert((await k.collection(S, c.id)).seriesIds.join() === b, "series not removed");
    await k.deleteCollection(S, c.id);
    const r = await k.createReadList(S, `Smoke ${Date.now()}`, [books[1].id]);
    await k.setReadListBooks(S, r.id, [books[1].id, books[0].id]);
    assert((await k.readList(S, r.id)).bookIds.join() === [books[1].id, books[0].id].join(), "list order not kept");
    await k.deleteReadList(S, r.id);
    assert(!(await k.readLists(S)).content.some((x) => x.id === r.id), "read list not deleted");
  });
  await check("reading history, newest first", async () => {
    await k.markBookRead(S, books[0].id);
    await call(S, `/api/v1/books/${books[1].id}/read-progress`, "PATCH", { page: 2, completed: false });
    const h = (await k.readHistory(S, 0, 10)).content;
    assert(h[0].id === books[1].id && h[1].id === books[0].id, "wrong order");
    assert(!Number.isNaN(Date.parse(h[0].readProgress?.readDate ?? "")), `bad readDate ${h[0].readProgress?.readDate}`);
    await k.markSeriesUnread(S, target.id);
    return h[0].readProgress?.readDate;
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
