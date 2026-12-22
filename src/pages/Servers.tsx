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
  const [showAlt, setShowAlt] = useState(!!existing?.altUrl);
  const [reveal, setReveal] = useState(false);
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
        <input name="name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Server URL
        <input
          name="url"
          required
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="http://192.168.1.10:25600"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      {showAlt ? (
        <label>
          Fallback URL <span className="hint">optional, used when the first one can't be reached (e.g. your public address)</span>
          <input
            name="altUrl"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://komga.example.com"
            value={altUrl}
            onChange={(e) => setAltUrl(e.target.value)}
          />
        </label>
      ) : (
        <button type="button" className="link-button" onClick={() => setShowAlt(true)}>
          + Add an address for when you're away from home
        </button>
      )}
      <div className="segmented">
        <button type="button" className={kind === "basic" ? "on" : ""} onClick={() => setKind("basic")}>
          Password
        </button>
        <button type="button" className={kind === "apikey" ? "on" : ""} onClick={() => setKind("apikey")}>
          API key
        </button>
      </div>
      {kind === "basic" ? (
        <>
          <label>
            Email / username
            <input
              name="username"
              required
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label>
            Password
            <span className="reveal-field">
              <input
                name="password"
                required
                autoComplete="current-password"
                type={reveal ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" onClick={() => setReveal((r) => !r)} aria-label={reveal ? "Hide password" : "Show password"}>
                {reveal ? "Hide" : "Show"}
              </button>
            </span>
          </label>
        </>
      ) : (
        <label>
          API key <span className="hint">Komga → Account settings → API Keys</span>
          <input name="apikey" required type="password" value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
      )}
      {error && <div className="status error">{error}</div>}
      <button className="primary" disabled={busy}>
        {busy ? "Connecting…" : existing ? "Save" : "Connect"}
      </button>
      <p className="hint">Credentials are stored securely on this device.</p>
    </form>
  );
}

/** Points of a comic-style starburst, centred in a 200 × 200 box. */
const burst = Array.from({ length: 28 }, (_, i) => {
  const a = (i / 28) * Math.PI * 2;
  const r = i % 2 ? 72 : 98;
  return `${(100 + r * Math.cos(a)).toFixed(1)},${(100 + r * Math.sin(a) * 0.62).toFixed(1)}`;
}).join(" ");

/** Comic covers drawn in CSS, fanned out behind the sign-in card. */
const COVERS = [
  { hue: "#e63946", title: "POW!", n: 1 },
  { hue: "#2a9df4", title: "ZAP!", n: 27 },
  { hue: "#f4b400", title: "BAM!", n: 100 },
  { hue: "#7b2ff7", title: "WHAM!", n: 52 },
  { hue: "#12b886", title: "KRAK!", n: 8 },
];

/** First-run screen shown when no servers exist. */
export function Welcome() {
  const { refresh, setCurrent } = useServers();
  return (
    <div className="welcome-screen">
      <div className="welcome-art" aria-hidden>
        {COVERS.map((c, i) => (
          <div key={c.title} className={`deco-cover c${i}`} style={{ "--hue": c.hue } as React.CSSProperties}>
            <span className="deco-issue">#{c.n}</span>
            <span className="deco-title">{c.title}</span>
            <span className="deco-panels" />
          </div>
        ))}
      </div>
      <div className="welcome">
        <div className="logo-wrap">
          <svg className="logo-burst" viewBox="0 0 200 124" aria-hidden>
            <polygon points={burst} transform="translate(0 -38)" />
          </svg>
          <h1 className="logo">Flip Thru</h1>
        </div>
        <p className="tagline">Your Komga comics, one flip away.</p>
        <div className="welcome-card">
          <h2>Connect your Komga server</h2>
          <ServerForm
            onDone={async (s) => {
              setCurrent(s.id);
              await refresh();
            }}
          />
        </div>
      </div>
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
