import { FormEvent, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { komga } from "../lib/api";
import { useDownloads } from "../lib/downloads";
import { useAsync, useServer, useServers } from "../lib/store";

export default function Layout() {
  const server = useServer();
  const { servers, setCurrent } = useServers();
  const { queue } = useDownloads();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const libs = useAsync(() => komga.libraries(server.id), [server.id]);
  const activeCount = queue.filter((i) => !i.error).length;
  const searchRef = useRef<HTMLInputElement>(null);
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  // The phone layout's slide-out menu closes whenever you navigate.
  useEffect(() => setDrawer(false), [loc.pathname, loc.search]);

  // Ctrl/⌘+F or "/" focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (((e.metaKey || e.ctrlKey) && e.key === "f") || (e.key === "/" && !typing)) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const search = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(`/search?q=${encodeURIComponent(q.trim())}`);
  };

  // Phones and tablets without a Back button need one on screen.
  const canGoBack = loc.key !== "default" && loc.pathname !== "/";

  return (
    <div className={`app ${drawer ? "drawer-open" : ""}`}>
      <header className="mobile-bar">
        {canGoBack && (
          <button className="icon-button mobile-back" onClick={() => nav(-1)} aria-label="Back">
            ‹
          </button>
        )}
        <button className="icon-button" onClick={() => setDrawer(true)} aria-label="Menu">
          ☰
        </button>
        <form onSubmit={search}>
          <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
        </form>
      </header>
      <div className="backdrop" onClick={() => setDrawer(false)} />
      <aside className="sidebar">
        <div className="brand">
          Flip Thru
          {canGoBack && (
            <button className="icon-button tablet-back" onClick={() => nav(-1)} aria-label="Back">
              ‹ Back
            </button>
          )}
        </div>
        {servers.length > 1 ? (
          <select
            className="server-select"
            value={server.id}
            onChange={(e) => {
              setCurrent(e.target.value);
              nav("/");
            }}
          >
            {servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="server-name">{server.name}</div>
        )}

        <form onSubmit={search}>
          <input ref={searchRef} className="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>

        <nav>
          <NavLink to="/" end>
            Home
          </NavLink>
          <div className="nav-heading">Libraries</div>
          <NavLink to="/library/all">All libraries</NavLink>
          {libs.data?.map((l) => (
            <NavLink key={l.id} to={`/library/${l.id}`}>
              {l.name}
            </NavLink>
          ))}
          {libs.error && <div className="nav-error">Offline: {libs.error}</div>}
          <div className="nav-heading">Lists</div>
          <NavLink to="/collections">Collections</NavLink>
          <NavLink to="/readlists">Read Lists</NavLink>
          <NavLink to="/stats">Reading Stats</NavLink>
          <div className="nav-heading">This device</div>
          <NavLink to="/downloads">
            Downloads {activeCount > 0 && <span className="badge">{activeCount}</span>}
          </NavLink>
          <NavLink to="/bookmarks">Bookmarks</NavLink>
          <NavLink to="/servers">Servers</NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>
      </aside>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
