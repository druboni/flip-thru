// End-to-end tests that drive the real app through tauri-driver (WebDriver).
// tauri-driver supports Windows and Linux only, so these run in CI
// (.github/workflows/e2e.yml) against the local test Komga.
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = process.platform === "win32" ? "komga-desktop.exe" : "komga-desktop";
let tauriDriver;

export const config = {
  hostname: "127.0.0.1",
  port: 4444,
  specs: ["./specs/**/*.e2e.mjs"],
  maxInstances: 1,
  capabilities: [
    {
      maxInstances: 1,
      "wdio:enforceWebDriverClassic": true,
      "tauri:options": {
        application: path.resolve(here, "../src-tauri/target/debug", exe),
      },
    },
  ],
  logLevel: process.env.WDIO_LOG ?? "info",
  reporters: ["spec"],
  framework: "mocha",
  mochaOpts: { ui: "bdd", timeout: 180_000, bail: false },
  waitforTimeout: 20_000,

  beforeSession: () => {
    // msedgedriver is found on PATH (set up in CI), as in Tauri's example.
    tauriDriver = spawn(path.resolve(os.homedir(), ".cargo", "bin", "tauri-driver"), [], {
      stdio: [null, process.stdout, process.stderr],
    });
  },
  afterSession: () => tauriDriver?.kill(),
};
