import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { BookCard, CollectionCard, ReadListCard, SeriesCard, Shelf, Status } from "../components/Cards";
import { bookLabel, bookThumb, formatBytes, komga, readListThumb, seriesThumb } from "../lib/api";
import { useAsync, useDownloads, useServer } from "../lib/store";
import type { Book, ReadStatus, Series } from "../lib/types";

// ---------- Home ----------

export function Home() {
  const { id: s } = useServer();
  const keep = useAsync(() => komga.keepReading(s), [s]);
  const deck = useAsync(() => komga.onDeck(s), [s]);
  const recent = useAsync(() => komga.newSeries(s), [s]);
  const updated = useAsync(() => komga.updatedSeries(s), [s]);
  const latest = useAsync(() => komga.latestBooks(s), [s]);
  const offline = keep.error && deck.error;

  return (
    <div className="page">
      {offline && (
        <div className="status error">
          Can't reach the server. <Link to="/downloads">Read your downloaded books</Link>.
        </div>
      )}
      <Status loading={keep.loading && deck.loading} />
      <Shelf title="Keep Reading" empty={!keep.data?.content.length}>
        {keep.data?.content.map((b) => <BookCard key={b.id} serverId={s} b={b} showSeries />)}
      </Shelf>
      <Shelf title="On Deck" empty={!deck.data?.content.length}>
        {deck.data?.content.map((b) => <BookCard key={b.id} serverId={s} b={b} showSeries />)}
      </Shelf>
      <Shelf title="Recently Added Books" empty={!latest.data?.content.length}>
        {latest.data?.content.map((b) => <BookCard key={b.id} serverId={s} b={b} showSeries />)}
      </Shelf>
      <Shelf title="Recently Added Series" empty={!recent.data?.content.length}>
        {recent.data?.content.map((x) => <SeriesCard key={x.id} serverId={s} s={x} />)}
      </Shelf>
      <Shelf title="Recently Updated Series" empty={!updated.data?.content.length}>
        {updated.data?.content.map((x) => <SeriesCard key={x.id} serverId={s} s={x} />)}
      </Shelf>
    </div>
  );
}

// ---------- Library (series grid with search & filters) ----------

const SORTS: Record<string, string> = {
  "metadata.titleSort,asc": "Title A–Z",
  "metadata.titleSort,desc": "Title Z–A",
  "createdDate,desc": "Recently added",
  "lastModifiedDate,desc": "Recently updated",
  "booksMetadata.releaseDate,desc": "Release date",
};

export function Library() {
  const { id: s } = useServer();
  const { libraryId = "all" } = useParams();
  const lib = libraryId === "all" ? undefined : libraryId;
  const [params, setParams] = useSearchParams();
  const search = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const publisher = params.get("publisher") ?? "";
  const genre = params.get("genre") ?? "";
  const sort = params.get("sort") ?? "metadata.titleSort,asc";
  const page = Number(params.get("page") ?? 0);
  const [searchInput, setSearchInput] = useState(search);

  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== "page") n.delete("page");
    setParams(n, { replace: true });
  };

  const data = useAsync(
    () =>
      komga.series(s, {
        libraryId: lib,
        search: search || undefined,
        readStatus: status ? (status.split(",") as ReadStatus[]) : undefined,
        publisher: publisher || undefined,
        genre: genre || undefined,
        sort,
        page,
      }),
    [s, lib, search, status, publisher, genre, sort, page],
  );
  const genres = useAsync(() => komga.genres(s, lib), [s, lib]);
  const publishers = useAsync(() => komga.publishers(s, lib), [s, lib]);
  const libs = useAsync(() => komga.libraries(s), [s]);
  const title = lib ? libs.data?.find((l) => l.id === lib)?.name ?? "Library" : "All libraries";

  return (
    <div className="page">
      <h1>
        {title} {data.data && <span className="count">{data.data.totalElements}</span>}
      </h1>
      <div className="filters">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            set("q", searchInput.trim());
          }}
        >
          <input placeholder="Filter series…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </form>
        <select value={status} onChange={(e) => set("status", e.target.value)}>
          <option value="">Any status</option>
          <option value="UNREAD,IN_PROGRESS">Unread</option>
          <option value="IN_PROGRESS">In progress</option>
          <option value="READ">Read</option>
        </select>
        <select value={publisher} onChange={(e) => set("publisher", e.target.value)}>
          <option value="">Any publisher</option>
          {publishers.data?.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select value={genre} onChange={(e) => set("genre", e.target.value)}>
          <option value="">Any genre</option>
          {genres.data?.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <select value={sort} onChange={(e) => set("sort", e.target.value)}>
          {Object.entries(SORTS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <Status loading={data.loading} error={data.error} />
      <div className="grid">{data.data?.content.map((x) => <SeriesCard key={x.id} serverId={s} s={x} />)}</div>
      {data.data && data.data.totalPages > 1 && (
        <div className="pager">
          <button disabled={data.data.first} onClick={() => set("page", String(page - 1))}>
            ‹ Prev
          </button>
          <span>
            Page {page + 1} of {data.data.totalPages}
          </span>
          <button disabled={data.data.last} onClick={() => set("page", String(page + 1))}>
            Next ›
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- Series detail ----------

const ROLE_LABELS: Record<string, string> = {
  writer: "Writer",
  penciller: "Art",
  inker: "Inks",
  colorist: "Colors",
  letterer: "Letters",
  cover: "Cover",
  editor: "Editor",
  translator: "Translator",
};

function credits(authors: { name: string; role: string }[]): [string, string][] {
  const byRole = new Map<string, string[]>();
  for (const a of authors) {
    const names = byRole.get(a.role) ?? [];
    if (!names.includes(a.name)) names.push(a.name);
    byRole.set(a.role, names);
  }
  const order = Object.keys(ROLE_LABELS);
  return [...byRole.entries()]
    .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
    .map(([role, names]) => [
      ROLE_LABELS[role] ?? role.charAt(0).toUpperCase() + role.slice(1),
      names.length > 4 ? `${names.slice(0, 4).join(", ")} +${names.length - 4}` : names.join(", "),
    ]);
}

export function SeriesPage() {
  const { id: s } = useServer();
  const { seriesId = "" } = useParams();
  const series = useAsync(() => komga.seriesById(s, seriesId), [s, seriesId]);
  const books = useAsync(() => komga.seriesBooks(s, seriesId), [s, seriesId]);
  const { start } = useDownloads();
  const nav = useNavigate();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [newestFirst, setNewestFirst] = useState(false);
  const x: Series | undefined = series.data;
  const list = books.data?.content ?? [];
  const resume = list.find((b) => b.readProgress && !b.readProgress.completed) ?? list.find((b) => !b.readProgress?.completed);
  let shown: Book[] = unreadOnly ? list.filter((b) => !b.readProgress?.completed) : list;
  if (newestFirst) shown = [...shown].reverse();

  const refresh = () => {
    series.reload();
    books.reload();
  };

  const year = x?.booksMetadata.releaseDate?.slice(0, 4);
  const tags = x ? [...new Set([...x.metadata.tags, ...(x.booksMetadata.tags ?? [])])] : [];
  const status = x?.metadata.status ? x.metadata.status.charAt(0) + x.metadata.status.slice(1).toLowerCase() : "";

  return (
    <div className="page">
      <Status loading={series.loading} error={series.error} />
      {x && (
        <div className="series-head">
          <img className="series-cover" src={seriesThumb(s, x.id)} alt="" />
          <div className="series-info">
            <h1>{x.metadata.title}</h1>
            <div className="card-sub meta-line">
              {x.metadata.publisher && (
                <Link to={`/library/all?publisher=${encodeURIComponent(x.metadata.publisher)}`}>{x.metadata.publisher}</Link>
              )}
              {[year, status, `${x.booksCount} books`, `${x.booksReadCount} read`].filter(Boolean).map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
            {credits(x.booksMetadata.authors).length > 0 && (
              <dl className="credits">
                {credits(x.booksMetadata.authors).map(([role, names]) => (
                  <div key={role}>
                    <dt>{role}</dt>
                    <dd>{names}</dd>
                  </div>
                ))}
              </dl>
            )}
            {(x.metadata.genres.length > 0 || tags.length > 0) && (
              <div className="chips">
                {x.metadata.genres.map((g) => (
                  <Link key={`g-${g}`} to={`/library/all?genre=${encodeURIComponent(g)}`} title="Show series in this genre">
                    {g}
                  </Link>
                ))}
                {tags.map((t) => (
                  <span key={`t-${t}`} className="tag">
                    #{t}
                  </span>
                ))}
              </div>
            )}
            <p className="summary">{x.metadata.summary || x.booksMetadata.summary}</p>
            <div className="row-actions">
              {resume && (
                <button className="primary" onClick={() => nav(`/read/${s}/${resume.id}`)}>
                  {resume.readProgress ? "Continue" : "Read"} {bookLabel(resume)}
                </button>
              )}
              <button onClick={() => start(s, list.filter((b) => !b.readProgress?.completed))}>Download unread</button>
              <button onClick={() => start(s, list)}>Download all</button>
              {x.booksReadCount < x.booksCount ? (
                <button onClick={() => komga.markSeriesRead(s, x.id).then(refresh)}>Mark all read</button>
              ) : (
                <button onClick={() => komga.markSeriesUnread(s, x.id).then(refresh)}>Mark all unread</button>
              )}
            </div>
          </div>
        </div>
      )}
      <Status loading={books.loading} error={books.error} />
      {list.length > 1 && (
        <div className="filters">
          <div className="segmented small">
            <button className={!unreadOnly ? "on" : ""} onClick={() => setUnreadOnly(false)}>
              All
            </button>
            <button className={unreadOnly ? "on" : ""} onClick={() => setUnreadOnly(true)}>
              Unread
            </button>
          </div>
          <button onClick={() => setNewestFirst((v) => !v)} title="Sort order">
            {newestFirst ? "Newest first ↓" : "Oldest first ↑"}
          </button>
        </div>
      )}
      <div className="grid">
        {shown.map((b) => (
          <BookCard key={b.id} serverId={s} b={b} onChange={series.reload} />
        ))}
      </div>
      {unreadOnly && shown.length === 0 && list.length > 0 && <div className="status">All caught up.</div>}
    </div>
  );
}

// ---------- Collections ----------

export function Collections() {
  const { id: s } = useServer();
  const data = useAsync(() => komga.collections(s), [s]);
  return (
    <div className="page">
      <h1>
        Collections {data.data && <span className="count">{data.data.totalElements}</span>}
      </h1>
      <Status loading={data.loading} error={data.error} />
      {data.data?.empty && <div className="status">No collections yet. Create them in Komga's web interface.</div>}
      <div className="grid">{data.data?.content.map((c) => <CollectionCard key={c.id} serverId={s} c={c} />)}</div>
    </div>
  );
}

export function CollectionPage() {
  const { id: s } = useServer();
  const { collectionId = "" } = useParams();
  const c = useAsync(() => komga.collection(s, collectionId), [s, collectionId]);
  const series = useAsync(() => komga.collectionSeries(s, collectionId), [s, collectionId]);
  return (
    <div className="page">
      <Status loading={c.loading} error={c.error} />
      {c.data && (
        <h1>
          {c.data.name} <span className="count">{c.data.seriesIds.length} series</span>
        </h1>
      )}
      <Status loading={series.loading} error={series.error} />
      <div className="grid">{series.data?.content.map((x) => <SeriesCard key={x.id} serverId={s} s={x} />)}</div>
    </div>
  );
}

// ---------- Read lists ----------

export function ReadLists() {
  const { id: s } = useServer();
  const data = useAsync(() => komga.readLists(s), [s]);
  return (
    <div className="page">
      <h1>
        Read Lists {data.data && <span className="count">{data.data.totalElements}</span>}
      </h1>
      <Status loading={data.loading} error={data.error} />
      {data.data?.empty && <div className="status">No read lists yet. Create them in Komga's web interface.</div>}
      <div className="grid">{data.data?.content.map((r) => <ReadListCard key={r.id} serverId={s} r={r} />)}</div>
    </div>
  );
}

export function ReadListPage() {
  const { id: s } = useServer();
  const { readListId = "" } = useParams();
  const rl = useAsync(() => komga.readList(s, readListId), [s, readListId]);
  const books = useAsync(() => komga.readListBooks(s, readListId), [s, readListId]);
  const { start } = useDownloads();
  const nav = useNavigate();
  const list = books.data?.content ?? [];
  const read = list.filter((b) => b.readProgress?.completed).length;
  const resume = list.find((b) => b.readProgress && !b.readProgress.completed) ?? list.find((b) => !b.readProgress?.completed);
  return (
    <div className="page">
      <Status loading={rl.loading} error={rl.error} />
      {rl.data && (
        <div className="series-head">
          <img className="series-cover" src={readListThumb(s, rl.data.id)} alt="" />
          <div className="series-info">
            <h1>{rl.data.name}</h1>
            <div className="card-sub">
              Read list · {rl.data.bookIds.length} books · {read} read
            </div>
            {rl.data.summary && <p className="summary">{rl.data.summary}</p>}
            <div className="row-actions">
              {resume && (
                <button className="primary" onClick={() => nav(`/read/${s}/${resume.id}?readlist=${readListId}`)}>
                  {resume.readProgress ? "Continue" : "Read"} {resume.seriesTitle} {bookLabel(resume)}
                </button>
              )}
              <button onClick={() => start(s, list.filter((b) => !b.readProgress?.completed))}>Download unread</button>
            </div>
          </div>
        </div>
      )}
      <Status loading={books.loading} error={books.error} />
      <div className="grid">
        {list.map((b) => (
          <BookCard key={b.id} serverId={s} b={b} showSeries readList={readListId} onChange={books.reload} />
        ))}
      </div>
    </div>
  );
}

// ---------- Search ----------

export function SearchPage() {
  const { id: s } = useServer();
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  const series = useAsync(() => komga.series(s, { search: q, size: 30, sort: "metadata.titleSort,asc" }), [s, q]);
  const books = useAsync(() => komga.searchBooks(s, q), [s, q]);
  return (
    <div className="page">
      <h1>Results for “{q}”</h1>
      <Status loading={series.loading} error={series.error} />
      <Shelf title={`Series (${series.data?.totalElements ?? 0})`} empty={!series.data?.content.length}>
        {series.data?.content.map((x) => <SeriesCard key={x.id} serverId={s} s={x} />)}
      </Shelf>
      <Shelf title={`Books (${books.data?.totalElements ?? 0})`} empty={!books.data?.content.length}>
        {books.data?.content.map((b) => <BookCard key={b.id} serverId={s} b={b} showSeries />)}
      </Shelf>
      {!series.loading && !books.loading && !series.data?.content.length && !books.data?.content.length && (
        <div className="status">Nothing found.</div>
      )}
    </div>
  );
}

// ---------- Downloads ----------

export function Downloads() {
  const { downloads, active, remove } = useDownloads();
  const total = downloads.reduce((n, d) => n + d.sizeBytes, 0);
  const failed = Object.entries(active).filter(([, p]) => p.error);
  const running = Object.entries(active).filter(([, p]) => !p.error);
  const finished = downloads.filter((d) => d.book.readProgress?.completed);
  const [busy, setBusy] = useState(false);
  const deleteFinished = async () => {
    setBusy(true);
    for (const d of finished) await remove(d.serverId, d.book.id).catch(() => {});
    setBusy(false);
  };

  return (
    <div className="page">
      <h1>
        Downloads <span className="count">{formatBytes(total)}</span>
      </h1>
      {finished.length > 0 && (
        <div className="row-actions" style={{ marginBottom: 16 }}>
          <button className="danger" disabled={busy} onClick={deleteFinished}>
            Delete {finished.length} finished book{finished.length === 1 ? "" : "s"}
          </button>
        </div>
      )}
      {running.length > 0 && <div className="status">Downloading {running.length} book(s)…</div>}
      {failed.map(([k, p]) => (
        <div key={k} className="status error">
          Download failed: {p.error}
        </div>
      ))}
      {downloads.length === 0 && <div className="status">No downloaded books. Use “Download” on a series page.</div>}
      <div className="download-list">
        {downloads.map((d) => {
          const rp = d.book.readProgress;
          return (
            <div key={`${d.serverId}/${d.book.id}`} className="download-row">
              <Link to={`/read/${d.serverId}/${d.book.id}`}>
                <img src={bookThumb(d.serverId, d.book.id)} alt="" />
              </Link>
              <div className="download-info">
                <div className="card-sub">{d.book.seriesTitle}</div>
                <Link to={`/read/${d.serverId}/${d.book.id}`}>
                  <strong>{bookLabel(d.book)}</strong>
                </Link>
                <div className="card-sub">
                  {d.pages.length} pages · {formatBytes(d.sizeBytes)}
                  {rp && ` · ${rp.completed ? "read" : `page ${rp.page}`}`}
                </div>
              </div>
              <button className="danger" onClick={() => remove(d.serverId, d.book.id)}>
                Delete
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
