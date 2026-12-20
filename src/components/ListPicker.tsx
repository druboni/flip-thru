import { FormEvent, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { komga } from "../lib/api";
import { useAsync } from "../lib/store";
import { Status } from "./Cards";

type Kind = "readlist" | "collection";
interface List {
  id: string;
  name: string;
  ids: string[];
  /** Part of the list is hidden from this account, so saving it would drop those items. */
  filtered: boolean;
}

export async function fetchLists(kind: Kind, serverId: string): Promise<List[]> {
  if (kind === "readlist")
    return (await komga.readLists(serverId)).content.map((r) => ({ ...r, ids: r.bookIds }));
  return (await komga.collections(serverId)).content.map((c) => ({ ...c, ids: c.seriesIds }));
}

export const listError = (e: unknown) =>
  /HTTP 403/.test(String(e)) ? "Your Komga account isn't allowed to change lists. It needs to be an admin." : String(e);

/** Adds or removes one item, starting from the list as it is on the server now. */
export async function changeList(kind: Kind, serverId: string, listId: string, itemId: string, add: boolean) {
  const list = (await fetchLists(kind, serverId)).find((l) => l.id === listId);
  if (!list) throw new Error("That list no longer exists.");
  if (list.filtered) throw new Error("Part of this list is hidden from your account, so it can't be changed here.");
  if (list.ids.includes(itemId) === add) return;
  const ids = add ? [...list.ids, itemId] : list.ids.filter((x) => x !== itemId);
  if (!ids.length) throw new Error("A list can't be empty. Delete the list instead.");
  if (kind === "readlist") await komga.setReadListBooks(serverId, listId, ids);
  else await komga.setCollectionSeries(serverId, listId, ids);
}

/** Dialog to put a book on read lists, or a series in collections. */
export function ListPicker(props: { kind: Kind; serverId: string; itemId: string; title: string; onClose: () => void }) {
  const { kind, serverId, itemId, title, onClose } = props;
  const what = kind === "readlist" ? "read list" : "collection";
  const lists = useAsync(() => fetchLists(kind, serverId), [kind, serverId]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      lists.reload();
      return true;
    } catch (e) {
      setError(listError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const ok = await run(() =>
      kind === "readlist" ? komga.createReadList(serverId, n, [itemId]) : komga.createCollection(serverId, n, [itemId]),
    );
    if (ok) setName("");
  };

  return createPortal(
    <div className="dialog-back" onClick={onClose}>
      <div className="dialog" role="dialog" aria-label={`Add to ${what}`} onClick={(e) => e.stopPropagation()}>
        <h2>Add to {what}</h2>
        <div className="card-sub">{title}</div>
        <Status loading={lists.loading && !lists.data} error={lists.error ?? error} />
        <div className="dialog-list">
          {lists.data?.map((l) => (
            <label key={l.id} className="check">
              <input
                type="checkbox"
                checked={l.ids.includes(itemId)}
                disabled={busy || l.filtered}
                onChange={(e) => {
                  const add = e.target.checked;
                  run(() => changeList(kind, serverId, l.id, itemId, add));
                }}
              />
              {l.name} <span className="count">{l.ids.length}</span>
            </label>
          ))}
          {lists.data?.length === 0 && <div className="status">No {what}s yet.</div>}
        </div>
        <form onSubmit={create}>
          <input placeholder={`New ${what}…`} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary" disabled={busy || !name.trim()}>
            Create
          </button>
        </form>
        <p className="hint">Lists are saved on the Komga server, so everyone who uses it sees the change.</p>
        <button onClick={onClose}>Done</button>
      </div>
    </div>,
    document.body,
  );
}

/** Deletes a whole list, asking first. The comics themselves aren't touched. */
export function DeleteList({ kind, serverId, id, onDeleted }: { kind: Kind; serverId: string; id: string; onDeleted: () => void }) {
  const what = kind === "readlist" ? "read list" : "collection";
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const del = () =>
    (kind === "readlist" ? komga.deleteReadList(serverId, id) : komga.deleteCollection(serverId, id)).then(onDeleted, (e) =>
      setError(listError(e)),
    );
  if (!asking)
    return (
      <button className="danger" onClick={() => setAsking(true)}>
        Delete {what}
      </button>
    );
  return (
    <>
      <span className="confirm">Delete this {what} for everyone on the server? The comics stay.</span>
      <button className="danger" onClick={del}>
        Yes, delete
      </button>
      <button onClick={() => setAsking(false)}>Cancel</button>
      <Status error={error} />
    </>
  );
}
