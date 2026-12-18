import { FormEvent, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { komga } from "../lib/api";
import { useAsync, useDownloads, useServer, useServers } from "../lib/store";

export default function Layout() {
  const server = useServer();
  const { servers, setCurrent } = useServers();
  const { active } = useDownloads();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const libs = useAsync(() => komga.libraries(server.id), [server.id]);
  const activeCount = Object.values(active).filter((p) => !p.error).length;

  const search = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(`/search?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">Komga Desktop</div>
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
          <input className="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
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
          <div className="nav-heading">This computer</div>
          <NavLink to="/downloads">
            Downloads {activeCount > 0 && <span className="badge">{activeCount}</span>}
          </NavLink>
          <NavLink to="/servers">Servers</NavLink>
        </nav>
      </aside>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
