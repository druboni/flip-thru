import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { removeServer, saveServer } from "../lib/api";
import { useServers } from "../lib/store";
import type { AuthKind, Server } from "../lib/types";

function ServerForm({ existing, onDone }: { existing?: Server; onDone: (s: Server) => void }) {
  const [name, setName] = useState(existing?.name ?? "Komga");
  const [url, setUrl] = useState(existing?.url ?? "");
  const [altUrl, setAltUrl] = useState(existing?.altUrl ?? "");
  const [kind, setKind] = useState<AuthKind>(existing?.authKind ?? "basic");
  const [username, setUsername] = useState(existing?.username ?? "");
  const [password, setPassword] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const s = await saveServer({
        id: existing?.id,
        name,
        url,
        altUrl,
        auth: kind === "basic" ? { kind, username, password } : { kind, key },
      });
      onDone(s);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="server-form" onSubmit={submit}>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Server URL
        <input required placeholder="http://192.168.1.10:25600" value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label>
        Fallback URL <span className="hint">optional, used when the first one can't be reached (e.g. your public address)</span>
        <input placeholder="https://komga.example.com" value={altUrl} onChange={(e) => setAltUrl(e.target.value)} />
      </label>
      <div className="segmented">
        <button type="button" className={kind === "basic" ? "on" : ""} onClick={() => setKind("basic")}>
          Username & password
        </button>
        <button type="button" className={kind === "apikey" ? "on" : ""} onClick={() => setKind("apikey")}>
          API key
        </button>
      </div>
      {kind === "basic" ? (
        <>
          <label>
            Email / username
            <input required value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label>
            Password
            <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        </>
      ) : (
        <label>
          API key <span className="hint">Komga → Account settings → API Keys</span>
          <input required type="password" value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
      )}
      {error && <div className="status error">{error}</div>}
      <button className="primary" disabled={busy}>
        {busy ? "Connecting…" : existing ? "Save" : "Connect"}
      </button>
      <p className="hint">Credentials are stored in your system keychain.</p>
    </form>
  );
}

/** First-run screen shown when no servers exist. */
export function Welcome() {
  const { refresh, setCurrent } = useServers();
  return (
    <div className="welcome">
      <h1>Flip Thru</h1>
      <p>A comic reader for Komga. Connect to your Komga server to get started.</p>
      <ServerForm
        onDone={async (s) => {
          setCurrent(s.id);
          await refresh();
        }}
      />
    </div>
  );
}

export default function Servers() {
  const { servers, current, setCurrent, refresh } = useServers();
  const [editing, setEditing] = useState<Server | "new" | null>(null);
  const nav = useNavigate();

  const done = async (s: Server) => {
    setEditing(null);
    await refresh();
    setCurrent(s.id);
  };

  return (
    <div className="page">
      <h1>Servers</h1>
      <div className="server-list">
        {servers.map((s) => (
          <div key={s.id} className={`server-row ${s.id === current?.id ? "current" : ""}`}>
            <div>
              <strong>{s.name}</strong>
              <div className="card-sub">
                {s.url}
                {s.altUrl ? ` · fallback ${s.altUrl}` : ""} · {s.authKind === "basic" ? s.username : "API key"}
              </div>
            </div>
            <div className="row-actions">
              {s.id !== current?.id && (
                <button
                  onClick={() => {
                    setCurrent(s.id);
                    nav("/");
                  }}
                >
                  Use
                </button>
              )}
              <button onClick={() => setEditing(s)}>Edit</button>
              <button
                className="danger"
                onClick={async () => {
                  if (!confirm(`Remove ${s.name}? Downloaded books for it stay on disk until deleted.`)) return;
                  await removeServer(s.id);
                  await refresh();
                }}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
      {editing ? (
        <>
          <h2>{editing === "new" ? "Add server" : `Edit ${editing.name}`}</h2>
          <ServerForm key={editing === "new" ? "new" : editing.id} existing={editing === "new" ? undefined : editing} onDone={done} />
          <button onClick={() => setEditing(null)}>Cancel</button>
        </>
      ) : (
        <button className="primary" onClick={() => setEditing("new")}>
          Add server
        </button>
      )}
    </div>
  );
}
