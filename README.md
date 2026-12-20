# Flip Thru

A comic reader for [Komga](https://komga.org), for macOS, Windows, Linux and Raspberry Pi. It also runs on iPhone,
iPad and Android if you build it yourself ([Android](#android), [iOS](#ios)). Flip Thru is an independent client and is
not affiliated with the Komga project. Built with Tauri 2 + React/TypeScript.

## Download

**[Download the latest release](https://github.com/druboni/flip-thru/releases/latest)**

- **Windows:** `…_x64-setup.exe` (per-user install, no admin needed) or `…_x64_en-US.msi` (system-wide)
- **macOS:** `…_universal.dmg` (Apple Silicon and Intel)
- **Linux (x86-64):** `…_amd64.AppImage` (any distribution: make it executable and run it), `…_amd64.deb`
  (Debian, Ubuntu, Mint) or `….x86_64.rpm` (Fedora, openSUSE). Needs WebKitGTK 4.1, i.e. Ubuntu 22.04 / Debian 12 or newer
- **Raspberry Pi and other 64-bit ARM Linux:** `…_arm64.deb` (Raspberry Pi OS) or `…_aarch64.AppImage`. Requires a
  **Raspberry Pi 4 or newer** (4 GB of memory recommended) with the 64-bit desktop version of Raspberry Pi OS, Bookworm
  or newer

The builds aren't code-signed yet. On Windows, click **More info → Run anyway** at the SmartScreen warning.
On macOS, right-click the app in Applications and choose **Open**, or use
**System Settings → Privacy & Security → Open Anyway**.

## Features

- Multiple servers, each with an optional fallback URL (e.g. LAN first, public address second)
- Credentials stored in the OS keychain (macOS Keychain / Windows Credential Manager /
  GNOME Keyring, KWallet or KeePassXC on Linux; without one, a file only your user can read)
- Home shelves: Keep Reading, On Deck, recently added books, recently added/updated series
- Library browsing with search, read-status/publisher/genre filters and sorting
- Series pages with credits, tags, release year, clickable genres/publisher, unread-only filter and sort order
- Collections and read lists; reading from a read list continues to the next book in the list. Create, change and
  delete them from a cover's ⋯ menu (needs a Komga admin account)
- Reading stats: books and pages per month, streaks, recently finished
- Right-click (or the ⋯ button) on any book or series: mark read/unread, download or remove, read from the beginning
- Reader: left-to-right, right-to-left (manga), vertical scroll (webtoon, adjustable width);
  single or two-page spreads (wide pages stand alone, optional cover-alone); fit screen/width/height/original;
  zoom with drag-to-pan; page thumbnail grid; black/gray/white background; page preloading
- Panel by panel: double-click or double-tap a panel near the middle of the page (or press and hold any panel on a
  touchscreen) to zoom in on it, then click or tap to go from panel to panel.
  Panels are found from the gutters between them; pages that can't be split show whole
- On a touchscreen, drag a page sideways and it follows your finger while the next one slides in beside it;
  let go past a quarter of the screen (or flick) to turn, or short of that to stay
- Automatic two-page spreads on a tablet held sideways
- Trim blank page margins; brightness and warmth for reading at night; bookmarks (kept on each device)
- Read progress synced to Komga; queued and retried when offline
- Offline downloads: read downloaded books with no connection; delete finished books in one click. The queue can be
  paused, survives closing the app, and continues half-finished books from the pages it has
- Auto-download: keep the next few unread books of a series on the device, optionally removing them once read
- Light, dark or system theme; adjustable cover size; window size and position remembered

## Keyboard

| Key | Action |
| --- | --- |
| ← / → | Previous/next page (swapped in manga mode) |
| Space / Shift+Space, PgDn / PgUp | Next / previous; scrolls tall or zoomed pages first |
| Home / End | First / last page |
| T | Page thumbnails |
| S | Reader settings (mode, layout, fit, zoom, background) |
| P | Panel by panel |
| B | Bookmark this page |
| C | Trim blank margins |
| D | Toggle single/two-page |
| + / − / 0 | Zoom in / out / reset (also Ctrl/⌘ + scroll or pinch; double-click zooms pages without separate panels) |
| F | Fullscreen |
| ? | Shortcut list |
| Esc | Close the open menu, leave panel view, leave fullscreen, then back to series |
| Ctrl/⌘+F or / | Search (library view) |

Click the left/right third of the page to turn pages; click the middle to show/hide the toolbars.
In panel view, click to go to the next panel, or the side the story comes from to go back.

## How it works

- `src-tauri/src/state.rs`: server list (`<app data>/servers.json`), keychain secrets, authenticated
  HTTP with URL fallback.
- `src-tauri/src/protocol.rs`: `kimg://` URI scheme. The webview loads images through it so credentials
  never touch the frontend, and downloaded pages/thumbnails are served from disk first.
- `src-tauri/src/downloads.rs`: offline storage at `<app data>/downloads/<server>/<book>/`; unfinished books wait in
  `<book>.partial`.
- `src-tauri/src/lib.rs`: commands, including a generic `api` passthrough plus the read-progress queue
  (`<app data>/pending-progress.json`).
- `src/lib/docs.ts`: bookmarks, the download queue and auto-download rules, saved as `<app data>/doc-*.json`.
- `src/lib/panels.ts`: margin and panel detection from a page's pixels.
- `src/`: React UI (`pages/Reader.tsx` is the reader).

App data: `~/Library/Application Support/com.briansmith.flipthru` on macOS,
`%APPDATA%\com.briansmith.flipthru` on Windows, `~/.local/share/com.briansmith.flipthru` on Linux.

If the window stays blank on Linux (seen with some NVIDIA drivers), start it with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

## Develop

Prerequisites: Node 20+, Rust (rustup), Xcode command-line tools on macOS / WebView2 + MSVC build tools on Windows /
`libwebkit2gtk-4.1-dev librsvg2-dev patchelf` on Linux.

```sh
npm install
npm run tauri dev      # run with hot reload
npm run tauri build    # .app/.dmg on macOS, .msi/.exe on Windows, .deb/.rpm/.AppImage on Linux
```

Each platform's packages must be built on that platform; the `build` GitHub Actions workflow builds
macOS, Windows and both kinds of Linux (run it manually or push a `v*` tag).

## Test server and tests

`dev/test-server/` runs a throwaway Komga on `http://localhost:25601` with a generated library
(LTR comic with a two-page spread, RTL manga, webtoon strips, pages with panels and margins, a 120-page book, 70 filler series).
Pages show `<book>-<page>` so ordering is easy to check. Needs Java 17+.

```sh
dev/test-server/start.sh            # first run downloads the Komga jar; Ctrl-C to stop
dev/test-server/setup.sh            # once: admin account, library, reading directions, API key
node --test dev/*.test.ts           # panel detection and reading stats (no server needed)
node dev/smoke.ts                   # every Komga endpoint the UI uses (src/lib/komga.ts)
cd src-tauri && cargo test          # auth, URL fallback, image protocol, downloads, offline progress
```

Login: `admin@test.local` / `testpass123` (API key in `dev/test-server/data/apikey.txt`).
Delete `dev/test-server/data` to reset. Tests skip themselves if the server isn't running.

`READONLY=1 KOMGA_URL=… KOMGA_USER=… KOMGA_PASS=… node dev/smoke.ts` checks a real server
without changing read progress.

The UI tests in `e2e/` drive the real app with WebdriverIO. They need `tauri-driver`, which only supports Windows and
Linux, so the `e2e` GitHub Actions workflow runs them on every push to `main`: on Windows, Linux and 64-bit ARM Linux.

## Android

The same app builds for Android phones and tablets (Android 7+), with a phone layout: slide-out menu,
swipe to turn pages, pinch to zoom, long-press a cover for its menu. On Android, credentials are kept
in the app's private storage rather than a system keychain.

Build it on a Mac with Android Studio installed (for the SDK) plus the NDK and Rust Android target:

```sh
sdkmanager --install "ndk;30.0.16248370"
rustup target add aarch64-linux-android
export NDK_HOME=$ANDROID_HOME/ndk/30.0.16248370
npm run tauri android build -- --target aarch64 --apk
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Release builds are
signed with the key named in `src-tauri/gen/android/keystore.properties` (git-ignored; `storeFile`,
`password`, `keyAlias`). Without that file the APK is unsigned and won't install. Keep the key:
updates must be signed with the same one, or Android makes you uninstall (losing downloads) first.

For a quick debug build on an emulator or a USB-connected phone: `npm run tauri android dev`.

## iOS

The same app builds for iPhone and iPad (iOS 15+) with an on-screen ‹ Back button and long-press
menus. iPhones get the phone layout; iPads keep the sidebar open and show larger covers. Credentials go in the iOS Keychain. It asks for Local Network access the first time
it reaches a LAN address; that's needed for a server like `http://192.168.x.x:25600`.

Needs Xcode (with an iOS Simulator runtime matching its SDK), CocoaPods (`brew install cocoapods`)
and the Rust iOS targets:

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm run tauri ios build -- --target aarch64        # signed .ipa for a registered iPhone or iPad
xcrun devicectl device install app --device <UDID> "src-tauri/gen/apple/build/arm64/Flip Thru.ipa"
npm run tauri ios build -- --debug --target aarch64-sim   # simulator build
```

Signing uses the Apple team in `bundle.iOS.developmentTeam` (tauri.conf.json); the device must be
registered in that team's development profile, with Developer Mode on. Extra Info.plist keys live in `src-tauri/Info.ios.plist`.

## Not yet supported

EPUB (text) books, app auto-update, desktop code signing.
