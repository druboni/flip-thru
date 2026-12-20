import { useSyncExternalStore } from "react";
import { loadDoc, saveDoc } from "./api";

/** A small JSON document in the app's data folder, shared by every component. */
export interface Doc<T> {
  get: () => T;
  /** Resolves once the saved value is loaded. */
  ready: () => Promise<void>;
  update: (fn: (v: T) => T) => Promise<void>;
  use: () => T;
}

export function makeDoc<T>(name: string, initial: T): Doc<T> {
  let value = initial;
  let loading: Promise<void> | null = null;
  let damaged = false;
  let writes: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((f) => f());

  const ready = () =>
    (loading ??= loadDoc<T>(name).then(
      (v) => {
        if (v !== null) value = v;
        emit();
      },
      (e) => {
        // Don't overwrite a file we couldn't read; changes last until the app closes.
        damaged = true;
        console.warn(`Could not load ${name}: ${e}`);
      },
    ));

  const update = async (fn: (v: T) => T) => {
    await ready();
    const next = fn(value);
    if (next === value) return;
    value = next;
    emit();
    if (damaged) return;
    const write = writes.then(() => saveDoc(name, next));
    writes = write.catch(() => {});
    await write;
  };

  const subscribe = (f: () => void) => {
    listeners.add(f);
    ready();
    return () => {
      listeners.delete(f);
    };
  };
  const get = () => value;
  return { get, ready, update, use: () => useSyncExternalStore(subscribe, get) };
}
