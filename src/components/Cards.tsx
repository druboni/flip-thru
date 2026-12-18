import { Link } from "react-router-dom";
import { bookLabel, bookThumb, seriesThumb } from "../lib/api";
import { useDownloads } from "../lib/store";
import type { Book, Series } from "../lib/types";

export function SeriesCard({ serverId, s }: { serverId: string; s: Series }) {
  const unread = s.booksUnreadCount + s.booksInProgressCount;
  return (
    <Link className="card" to={`/series/${s.id}`} title={s.metadata.title}>
      <div className="cover">
        <img loading="lazy" src={seriesThumb(serverId, s.id)} alt="" />
        {unread > 0 && <span className="corner">{unread}</span>}
      </div>
      <div className="card-title">{s.metadata.title}</div>
      <div className="card-sub">
        {s.booksCount} book{s.booksCount === 1 ? "" : "s"}
      </div>
    </Link>
  );
}

export function BookCard({ serverId, b, showSeries }: { serverId: string; b: Book; showSeries?: boolean }) {
  const { isDownloaded, progress } = useDownloads();
  const rp = b.readProgress;
  const pct = rp ? (rp.completed ? 100 : Math.round((rp.page / Math.max(1, b.media.pagesCount)) * 100)) : 0;
  const dl = progress(serverId, b.id);
  return (
    <Link className="card" to={`/read/${serverId}/${b.id}`} title={bookLabel(b)}>
      <div className={`cover ${rp?.completed ? "read" : ""}`}>
        <img loading="lazy" src={bookThumb(serverId, b.id)} alt="" />
        {!rp && <span className="corner unread-dot" />}
        {isDownloaded(serverId, b.id) && <span className="offline-tag">Offline</span>}
        {dl && !dl.error && <span className="offline-tag">{dl.total ? Math.round((dl.done / dl.total) * 100) : 0}%</span>}
        {pct > 0 && pct < 100 && (
          <div className="progress">
            <div style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      {showSeries && <div className="card-sub">{b.seriesTitle}</div>}
      <div className="card-title">{bookLabel(b)}</div>
    </Link>
  );
}

export function Shelf({ title, children, empty }: { title: string; children: React.ReactNode; empty?: boolean }) {
  if (empty) return null;
  return (
    <section className="shelf">
      <h2>{title}</h2>
      <div className="shelf-row">{children}</div>
    </section>
  );
}

export function Status({ loading, error }: { loading?: boolean; error?: string }) {
  if (error) return <div className="status error">{error}</div>;
  if (loading) return <div className="status">Loading…</div>;
  return null;
}
