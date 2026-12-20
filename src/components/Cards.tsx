import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  bookLabel,
  bookThumb,
  collectionThumb,
  komga,
  readListThumb,
  seriesThumb,
} from "../lib/api";
import { useDownloads } from "../lib/downloads";
import type {
  Book,
  Collection,
  ReadList,
  ReadProgress,
  Series,
} from "../lib/types";
import { ListPicker } from "./ListPicker";
import { Menu, type MenuItem, useMenu } from "./Menu";

function MenuButton({ onClick }: { onClick: (e: React.MouseEvent) => void }) {
  return (
    <span className="card-menu" role="button" title="Actions" onClick={onClick}>
      ⋯
    </span>
  );
}

export function SeriesCard({
  serverId,
  s,
  onChange,
  extra,
}: {
  serverId: string;
  s: Series;
  /** One more menu action, e.g. removing it from the collection on screen. */
  extra?: MenuItem;
  onChange?: () => void;
}) {
  const { start } = useDownloads();
  const menu = useMenu();
  const [picking, setPicking] = useState(false);
  const [readOverride, setReadOverride] = useState<boolean | null>(null);
  const unread =
    readOverride === true
      ? 0
      : readOverride === false
        ? s.booksCount
        : s.booksUnreadCount + s.booksInProgressCount;
  const after = (read: boolean) => () => {
    setReadOverride(read);
    onChange?.();
  };
  return (
    <>
      <Link
        className="card"
        to={`/series/${s.id}`}
        title={s.metadata.title}
        onContextMenu={menu.onContextMenu}
        onTouchStart={menu.onTouchStart}
        onTouchMove={menu.onTouchMove}
        onTouchEnd={menu.onTouchEnd}
        onClickCapture={menu.onClickCapture}
      >
        <div className="cover">
          <img loading="lazy" src={seriesThumb(serverId, s.id)} alt="" />
          {unread > 0 && <span className="corner">{unread}</span>}
          <MenuButton onClick={menu.onButton} />
        </div>
        <div className="card-title">{s.metadata.title}</div>
        <div className="card-sub">
          {s.booksCount} book{s.booksCount === 1 ? "" : "s"}
        </div>
      </Link>
      {menu.at && (
        <Menu
          {...menu.at}
          onClose={menu.close}
          items={[
            unread > 0
              ? {
                  label: "Mark series as read",
                  onSelect: () =>
                    komga.markSeriesRead(serverId, s.id).then(after(true)),
                }
              : null,
            unread < s.booksCount
              ? {
                  label: "Mark series as unread",
                  onSelect: () =>
                    komga.markSeriesUnread(serverId, s.id).then(after(false)),
                }
              : null,
            {
              label: "Download unread books",
              onSelect: () =>
                komga.seriesBooks(serverId, s.id).then((r) =>
                  start(
                    serverId,
                    r.content.filter((b) => !b.readProgress?.completed),
                  ),
                ),
            },
            {
              label: "Download all books",
              onSelect: () =>
                komga
                  .seriesBooks(serverId, s.id)
                  .then((r) => start(serverId, r.content)),
            },
            {
              label: "Add to collection…",
              onSelect: () => setPicking(true),
            },
            extra ?? null,
          ]}
        />
      )}
      {picking && (
        <ListPicker
          kind="collection"
          serverId={serverId}
          itemId={s.id}
          title={s.metadata.title}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

export function BookCard({
  serverId,
  b,
  showSeries,
  readList,
  onChange,
  extra,
}: {
  serverId: string;
  b: Book;
  showSeries?: boolean;
  /** Read in the context of this read list: "next book" follows the list. */
  readList?: string;
  /** One more menu action, e.g. removing it from the read list on screen. */
  extra?: MenuItem;
  onChange?: () => void;
}) {
  const { isDownloaded, progress, start, remove, queue, cancel } =
    useDownloads();
  const [picking, setPicking] = useState(false);
  const nav = useNavigate();
  const menu = useMenu();
  const [rpOverride, setRpOverride] = useState<ReadProgress | null | undefined>(
    undefined,
  );
  const rp = rpOverride === undefined ? b.readProgress : rpOverride;
  const pct = rp
    ? rp.completed
      ? 100
      : Math.round((rp.page / Math.max(1, b.media.pagesCount)) * 100)
    : 0;
  const dl = progress(serverId, b.id);
  const downloaded = isDownloaded(serverId, b.id);
  const href = `/read/${serverId}/${b.id}${readList ? `?readlist=${readList}` : ""}`;
  const setRead = (completed: boolean) =>
    (completed
      ? komga.markBookRead(serverId, b.id)
      : komga.markBookUnread(serverId, b.id)
    ).then(() => {
      setRpOverride(
        completed ? { page: b.media.pagesCount, completed: true } : null,
      );
      onChange?.();
    });

  return (
    <>
      <Link
        className="card"
        to={href}
        title={bookLabel(b)}
        onContextMenu={menu.onContextMenu}
        onTouchStart={menu.onTouchStart}
        onTouchMove={menu.onTouchMove}
        onTouchEnd={menu.onTouchEnd}
        onClickCapture={menu.onClickCapture}
      >
        <div className={`cover ${rp?.completed ? "read" : ""}`}>
          <img loading="lazy" src={bookThumb(serverId, b.id)} alt="" />
          {!rp && <span className="corner unread-dot" />}
          {downloaded && <span className="offline-tag">Offline</span>}
          {dl && !dl.error && (
            <span className="offline-tag">
              {dl.total ? Math.round((dl.done / dl.total) * 100) : 0}%
            </span>
          )}
          {pct > 0 && pct < 100 && (
            <div className="progress">
              <div style={{ width: `${pct}%` }} />
            </div>
          )}
          <MenuButton onClick={menu.onButton} />
        </div>
        {showSeries && <div className="card-sub">{b.seriesTitle}</div>}
        <div className="card-title">{bookLabel(b)}</div>
      </Link>
      {menu.at && (
        <Menu
          {...menu.at}
          onClose={menu.close}
          items={[
            rp && !rp.completed
              ? {
                  label: "Read from the beginning",
                  onSelect: () => nav(`${href}${readList ? "&" : "?"}page=1`),
                }
              : null,
            !rp?.completed
              ? { label: "Mark as read", onSelect: () => setRead(true) }
              : null,
            rp
              ? { label: "Mark as unread", onSelect: () => setRead(false) }
              : null,
            downloaded
              ? {
                  label: "Remove download",
                  danger: true,
                  onSelect: () => remove(serverId, b.id),
                }
              : dl && !dl.error
                ? {
                    label: "Cancel download",
                    onSelect: () =>
                      cancel(
                        queue.filter(
                          (i) => i.serverId === serverId && i.bookId === b.id,
                        ),
                      ),
                  }
                : {
                    label: dl ? "Retry download" : "Download",
                    onSelect: () => start(serverId, [b]),
                  },
            {
              label: "Add to read list…",
              onSelect: () => setPicking(true),
            },
            showSeries
              ? {
                  label: "Go to series",
                  onSelect: () => nav(`/series/${b.seriesId}`),
                }
              : null,
            extra ?? null,
          ]}
        />
      )}
      {picking && (
        <ListPicker
          kind="readlist"
          serverId={serverId}
          itemId={b.id}
          title={`${b.seriesTitle} ${bookLabel(b)}`}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

export function CollectionCard({
  serverId,
  c,
}: {
  serverId: string;
  c: Collection;
}) {
  return (
    <Link className="card" to={`/collections/${c.id}`} title={c.name}>
      <div className="cover">
        <img loading="lazy" src={collectionThumb(serverId, c.id)} alt="" />
      </div>
      <div className="card-title">{c.name}</div>
      <div className="card-sub">{c.seriesIds.length} series</div>
    </Link>
  );
}

export function ReadListCard({
  serverId,
  r,
}: {
  serverId: string;
  r: ReadList;
}) {
  return (
    <Link className="card" to={`/readlists/${r.id}`} title={r.name}>
      <div className="cover">
        <img loading="lazy" src={readListThumb(serverId, r.id)} alt="" />
      </div>
      <div className="card-title">{r.name}</div>
      <div className="card-sub">{r.bookIds.length} books</div>
    </Link>
  );
}

export function Shelf({
  title,
  children,
  empty,
}: {
  title: string;
  children: React.ReactNode;
  empty?: boolean;
}) {
  if (empty) return null;
  return (
    <section className="shelf">
      <h2>{title}</h2>
      <div className="shelf-row">{children}</div>
    </section>
  );
}

export function Status({
  loading,
  error,
}: {
  loading?: boolean;
  error?: string;
}) {
  if (error) return <div className="status error">{error}</div>;
  if (loading) return <div className="status">Loading…</div>;
  return null;
}
