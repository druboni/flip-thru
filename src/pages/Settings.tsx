import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import { type CoverSize, type ReaderBg, type Theme, useSettings } from "../lib/settings";

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([v, label]) => (
        <button key={v} type="button" className={value === v ? "on" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export const SHORTCUTS: [string, string][] = [
  ["← / →", "Previous / next page (reversed in manga mode)"],
  ["Space / Shift+Space", "Next / previous page, scrolling tall pages first"],
  ["Home / End", "First / last page"],
  ["T", "Page thumbnails"],
  ["S", "Reader settings"],
  ["P", "Panel by panel"],
  ["B", "Bookmark this page"],
  ["C", "Trim blank margins"],
  ["D", "Single / two-page layout"],
  ["+ / − / 0", "Zoom in / out / reset (also Ctrl or ⌘ + scroll, double-click)"],
  ["F", "Fullscreen"],
  ["?", "Show shortcuts"],
  ["Esc", "Close panel, leave fullscreen, or exit the reader"],
];

export function ShortcutList() {
  return (
    <dl className="shortcuts">
      {SHORTCUTS.map(([k, v]) => (
        <div key={k}>
          <dt>
            <kbd>{k}</kbd>
          </dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function SettingsPage() {
  const { settings, update } = useSettings();
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);

  return (
    <div className="page settings">
      <h1>Settings</h1>

      <section>
        <h2>Appearance</h2>
        <label className="setting">
          <span>Theme</span>
          <Segmented<Theme>
            value={settings.theme}
            options={[
              ["dark", "Dark"],
              ["light", "Light"],
              ["system", "Match system"],
            ]}
            onChange={(theme) => update({ theme })}
          />
        </label>
        <label className="setting">
          <span>Cover size</span>
          <Segmented<CoverSize>
            value={settings.coverSize}
            options={[
              ["small", "Small"],
              ["medium", "Medium"],
              ["large", "Large"],
            ]}
            onChange={(coverSize) => update({ coverSize })}
          />
        </label>
      </section>

      <section>
        <h2>Reader</h2>
        <label className="setting">
          <span>Background</span>
          <Segmented<ReaderBg>
            value={settings.readerBg}
            options={[
              ["black", "Black"],
              ["gray", "Gray"],
              ["white", "White"],
            ]}
            onChange={(readerBg) => update({ readerBg })}
          />
        </label>
        <label className="setting">
          <span>Webtoon width</span>
          <span className="range-row">
            <input
              type="range"
              min={25}
              max={100}
              step={5}
              value={settings.webtoonWidth}
              onChange={(e) => update({ webtoonWidth: Number(e.target.value) })}
            />
            <span className="hint">{settings.webtoonWidth}%</span>
          </span>
        </label>
        <label className="setting check-setting">
          <input type="checkbox" checked={settings.smartScroll} onChange={(e) => update({ smartScroll: e.target.checked })} />
          <span>Space scrolls through tall or zoomed pages before turning the page</span>
        </label>
        <label className="setting check-setting">
          <input type="checkbox" checked={settings.crop} onChange={(e) => update({ crop: e.target.checked })} />
          <span>Trim blank margins around pages</span>
        </label>
        <p className="hint">Reading mode and page layout are set per series from the reader's settings panel (S).</p>
      </section>

      <section>
        <h2>Keyboard shortcuts</h2>
        <ShortcutList />
      </section>

      <p className="hint">Flip Thru {version}</p>
    </div>
  );
}
