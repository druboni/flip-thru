// Walks through the app against the generated test library
// (dev/test-server/make_comics.py). Pages render "<book>-<page>", and the
// reader's page counter is read with execute() because the toolbars
// auto-hide (WebDriver reports hidden text as empty).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const KOMGA = "http://localhost:25601";
const AUTH = "Basic " + Buffer.from("admin@test.local:testpass123").toString("base64");
const SHOTS = path.resolve("screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

let n = 0;
const shot = (name) => browser.saveScreenshot(path.join(SHOTS, `${String(++n).padStart(2, "0")}-${name}.png`));
const text = (sel) => browser.execute((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);
const count = (sel) => browser.execute((s) => document.querySelectorAll(s).length, sel);
const blur = () => browser.execute(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
const go = (hash) => browser.execute((h) => (location.hash = h), hash);
const key = async (k, times = 1) => {
  for (let i = 0; i < times; i++) {
    await browser.keys(k);
    await browser.pause(150);
  }
};
async function waitText(sel, expected, timeout = 15_000) {
  await browser.waitUntil(async () => (await text(sel)) === expected, {
    timeout,
    timeoutMsg: `${sel}: expected "${expected}", got "${await text(sel)}"`,
  });
}
async function waitCount(sel, expected, timeout = 20_000) {
  await browser.waitUntil(async () => (await count(sel)) === expected, {
    timeout,
    timeoutMsg: `${sel}: expected ${expected} elements, got ${await count(sel)}`,
  });
}
/** Every on-screen <img> matching sel loaded with real pixels. Off-screen
 *  covers are loading="lazy" and legitimately never load. */
const visibleImages = (sel) =>
  browser.execute((s) => {
    const onScreen = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    };
    const imgs = [...document.querySelectorAll(s)].filter(onScreen);
    return { total: imgs.length, broken: imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src) };
  }, sel);
async function imagesLoaded(sel, timeout = 20_000) {
  let last;
  await browser
    .waitUntil(async () => {
      last = await visibleImages(sel);
      return last.total > 0 && last.broken.length === 0;
    }, { timeout })
    .catch(() => {
      throw new Error(`images not loaded (${sel}): ${last?.total ?? 0} on screen, broken: ${JSON.stringify(last?.broken)}`);
    });
}
async function komga(p) {
  const r = await fetch(KOMGA + p, { headers: { Authorization: AUTH } });
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}
/** Back to Home with the sidebar, whatever state a previous test left. */
async function home() {
  await go("#/");
  await $(".search").waitForDisplayed();
}
async function openSeries(title) {
  await home();
  await $(".search").setValue(title);
  await browser.keys("Enter");
  const card = await $(`.card[title="${title}"]`);
  await card.waitForDisplayed();
  await card.click();
  await browser.waitUntil(async () => (await text(".series-info h1")) === title, { timeoutMsg: `series page for ${title}` });
}
/** WebKitWebDriver's right click arrives as a left click, so Linux uses the real mouse (xdotool). */
async function rightClick(sel) {
  if (process.platform !== "linux") return $(sel).click({ button: "right" });
  await $(sel).waitForDisplayed();
  const [x, y] = await browser.execute((s) => {
    window.__mouse = [];
    for (const t of ["mousedown", "mouseup", "click", "auxclick", "contextmenu"])
      addEventListener(t, (e) => window.__mouse.push(`${t}:${e.button}`), { capture: true, once: true });
    const r = document.querySelector(s).getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
  }, sel);
  const win = execSync("xdotool search --onlyvisible --name '^Flip Thru$'").toString().trim().split("\n").pop();
  execSync(`xdotool mousemove --window ${win} ${x} ${y} click 3`);
  await browser.pause(300);
  console.log(`right click at ${x},${y} in window ${win}: ${await browser.execute(() => window.__mouse.join(" "))}`);
}
/** Page layout lives in the reader's settings panel (S). */
async function setLayout(value) {
  await key("s");
  await $(".settings-panel").waitForDisplayed();
  await $('select[title^="Page layout"]').selectByAttribute("value", value);
  await blur();
  await key("s");
  await $(".settings-panel").waitForDisplayed({ reverse: true });
}
async function errors() {
  return browser.execute(() => window.__errs ?? []);
}

describe("Flip Thru", () => {
  before(async () => {
    await browser.execute(() => {
      window.__errs = [];
      addEventListener("error", (e) => window.__errs.push(`error: ${e.message}`));
      addEventListener("unhandledrejection", (e) => window.__errs.push(`rejection: ${e.reason}`));
      const orig = console.error;
      console.error = (...a) => {
        window.__errs.push(`console.error: ${a.join(" ")}`);
        orig(...a);
      };
    });
  });

  afterEach(async function () {
    if (this.currentTest?.state === "failed") await shot(`FAILED-${this.currentTest.title.replace(/\W+/g, "_")}`);
  });

  it("connects to the test server from the welcome screen", async () => {
    await $("h1.logo").waitForDisplayed({ timeout: 60_000 });
    await shot("welcome");
    await $(".server-form input[name=name]").setValue("Test Komga");
    await $(".server-form input[name=url]").setValue(KOMGA);
    await $(".server-form input[name=username]").setValue("admin@test.local");
    await $(".server-form input[name=password]").setValue("testpass123");
    await $("button=Connect").click();
    await $(".brand").waitForDisplayed({ timeout: 30_000 });
    await $("a=Test Comics").waitForDisplayed();
    await $("h2=Recently Added Series").waitForDisplayed();
    await imagesLoaded(".shelf .cover img");
    await shot("home");
  });

  it("library grid pages and filters", async () => {
    await home();
    await $("a=All libraries").click();
    await waitCount(".grid .card", 60);
    await waitText("h1 .count", "75");
    await imagesLoaded(".grid .cover img", 40_000);
    await shot("library-page1");
    await $("button=Next ›").click();
    await waitCount(".grid .card", 15);
    await (await $$(".filters select"))[1].selectByVisibleText("Manga House");
    await waitCount(".grid .card", 1);
    await shot("library-publisher-filter");
  });

  it("series page loads covers through the kimg protocol", async () => {
    await openSeries("Test LTR Comic");
    await waitCount(".grid .card", 3);
    await imagesLoaded(".series-cover, .grid .cover img");
    await shot("series");
  });

  it("reader: single pages, spreads, progress, next book", async () => {
    await $('.card[title="Test LTR Comic #1"]').click();
    await imagesLoaded(".stage img.page");
    await waitText(".page-count", "1 / 12");
    await shot("reader-page1");
    await key("ArrowRight");
    await waitText(".page-count", "2 / 12");

    await setLayout("double");
    // Spreads with cover alone: [1] [2,3] [4,5] [6 wide] [7,8] [9,10] [11,12]
    await key("Home");
    await waitText(".page-count", "1 / 12");
    await key("ArrowRight", 3);
    await waitText(".page-count", "6 / 12");
    await waitCount(".stage img.page", 1);
    await imagesLoaded(".stage img.page");
    await shot("reader-wide-page6");
    await key("ArrowRight");
    await waitText(".page-count", "7–8 / 12");
    await waitCount(".stage img.page", 2);
    await imagesLoaded(".stage img.page");
    await shot("reader-spread-7-8");
    // The two pages touch and keep their shape (800x1200).
    const pair = await browser.execute(() =>
      [...document.querySelectorAll(".stage img.page")].map((i) => {
        const r = i.getBoundingClientRect();
        return { left: r.left, right: r.right, ratio: r.width / r.height, padding: getComputedStyle(i).padding };
      }),
    );
    expect(Math.abs(pair[0].right - pair[1].left)).toBeLessThan(1);
    for (const p of pair) {
      expect(Math.abs(p.ratio - 2 / 3)).toBeLessThan(0.01);
      expect(p.padding).toBe("0px");
    }

    // Progress reaches Komga (debounced ~0.8s).
    const book1 = (await komga("/api/v1/series?search=Test%20LTR%20Comic")).content[0];
    const books = (await komga(`/api/v1/series/${book1.id}/books?unpaged=true&sort=metadata.numberSort,asc`)).content;
    await browser.waitUntil(async () => (await komga(`/api/v1/books/${books[0].id}`)).readProgress?.page === 8, {
      timeout: 10_000,
      timeoutMsg: "read progress page 8 not saved to Komga",
    });

    await key("End");
    await waitText(".page-count", "11–12 / 12");
    await key("ArrowRight");
    await $(".end-panel").waitForDisplayed();
    await shot("reader-end-panel");
    await $("button*=Next:").click();
    await waitText(".page-count", "1 / 12");
    await browser.waitUntil(async () => (await text(".reader-title"))?.includes("#2"), { timeoutMsg: "did not open book 2" });
    await browser.waitUntil(async () => (await komga(`/api/v1/books/${books[0].id}`)).readProgress?.completed === true, {
      timeout: 10_000,
      timeoutMsg: "book 1 not marked completed",
    });

    await setLayout("single");
    await key("Escape");
    await $(".series-info h1").waitForDisplayed();
  });

  it("manga opens right-to-left", async () => {
    await openSeries("Test Manga");
    await $('.card[title="Test Manga #1"]').click();
    await imagesLoaded(".stage img.page");
    expect(await $('select[title="Reading mode"]').getValue()).toBe("rtl");
    await key("ArrowLeft");
    await waitText(".page-count", "2 / 16");
    await key("ArrowRight");
    await waitText(".page-count", "1 / 16");
    await shot("manga-rtl");
    await key("Escape");
  });

  it("webtoon opens in vertical scroll and tracks the page", async () => {
    await openSeries("Test Webtoon");
    await $('.card[title="Test Webtoon #1"]').click();
    await waitCount(".vstage img", 10);
    expect(await $('select[title="Reading mode"]').getValue()).toBe("vertical");
    await browser.execute(() => (document.querySelector(".vstage").scrollTop = 9000));
    await browser.waitUntil(async () => (await text(".page-count")) !== "1 / 10", { timeoutMsg: "page counter did not follow scrolling" });
    await imagesLoaded(".vstage img[data-page='3'], .vstage img[data-page='4']");
    await shot("webtoon-scrolled");
    await key("Escape");
  });

  it("reader: page thumbnails, zoom and shortcuts", async () => {
    await openSeries("Test Manga");
    await $('.card[title="Test Manga #2"]').click();
    await imagesLoaded(".stage img.page");
    await waitText(".page-count", "1 / 16");
    await key("t");
    await waitCount(".thumbs-grid button", 16);
    await imagesLoaded(".thumbs-grid img");
    await shot("reader-thumbnails");
    await (await $$(".thumbs-grid button"))[4].click();
    await waitText(".page-count", "5 / 16");
    await waitCount(".thumbs-grid", 0);

    const zoom = () => browser.execute(() => document.querySelector(".stage img.page").style.zoom);
    await key("+");
    await browser.waitUntil(async () => (await zoom()) === "1.25", { timeoutMsg: "zoom in did not apply" });
    await imagesLoaded(".stage img.page");
    await shot("reader-zoomed");
    await key("0");
    await browser.waitUntil(async () => (await zoom()) === "", { timeoutMsg: "zoom did not reset" });

    await key("?");
    await $(".help-panel").waitForDisplayed();
    await shot("reader-shortcuts");
    await key("Escape");
    await $(".help-panel").waitForDisplayed({ reverse: true });
    await key("Escape");
    await $(".series-info h1").waitForDisplayed();
  });

  it("reader: panel by panel, trimmed margins, bookmarks", async () => {
    await openSeries("Test Panels");
    await $('.card[title="Test Panels #1"]').click();
    await imagesLoaded(".stage img.page");
    await key("ArrowRight");
    await waitText(".page-count", "2 / 4");
    const pill = ".panel-pill button:last-child";
    await key("p");
    await waitText(pill, "Panel 1 / 6");
    await key("ArrowRight", 5);
    await waitText(pill, "Panel 6 / 6");
    await shot("reader-panel");
    await key("ArrowRight");
    await waitText(".page-count", "3 / 4");
    await waitText(pill, "Panel 1 / 3");
    await key("ArrowLeft");
    await waitText(pill, "Panel 6 / 6");
    await key("Escape");
    await waitCount(".panel-view", 0);

    await key("c");
    await waitCount(".page.cropped", 1);
    await shot("reader-trimmed");
    await key("c");
    await waitCount(".page.cropped", 0);

    await key("b");
    await waitCount(".ribbon", 1);
    await key("Escape");
    await $(".series-info h1").waitForDisplayed();
    await $("a=Bookmarks").click();
    await waitCount(".bookmark-book .card", 1);
    await imagesLoaded(".bookmark-book img");
    await shot("bookmarks");
    await $('.bookmark-foot button').click();
    await waitCount(".bookmark-book", 0);
  });

  it("book menu marks a book read and unread", async () => {
    await openSeries("Test Manga");
    const series = (await komga("/api/v1/series?search=Test%20Manga")).content.find((x) => x.name === "Test Manga");
    const book2 = (await komga(`/api/v1/series/${series.id}/books?unpaged=true&sort=metadata.numberSort,asc`)).content[1];
    await rightClick('.card[title="Test Manga #2"]');
    await $(".menu").waitForDisplayed();
    await shot("book-menu");
    await $(".menu").$("button=Mark as read").click();
    await browser.waitUntil(async () => (await komga(`/api/v1/books/${book2.id}`)).readProgress?.completed === true, {
      timeout: 10_000,
      timeoutMsg: "book not marked read",
    });
    await $('.card[title="Test Manga #2"] .cover.read').waitForExist();
    await rightClick('.card[title="Test Manga #2"]');
    await $(".menu").$("button=Mark as unread").click();
    await browser.waitUntil(async () => (await komga(`/api/v1/books/${book2.id}`)).readProgress === null, {
      timeout: 10_000,
      timeoutMsg: "book not marked unread",
    });
  });

  it("collections and read lists", async () => {
    await home();
    await $("a=Collections").click();
    await $('.card[title="Test Collection"]').waitForDisplayed();
    await imagesLoaded(".grid .cover img");
    await $('.card[title="Test Collection"]').click();
    await waitCount(".grid .card", 3);
    await imagesLoaded(".grid .cover img");
    await shot("collection");

    await $("a=Read Lists").click();
    await $('.card[title="Test Read List"]').waitForDisplayed();
    await $('.card[title="Test Read List"]').click();
    await waitCount(".grid .card", 4);
    await imagesLoaded(".series-cover, .grid .cover img");
    await shot("read-list");

    // Reading from a read list continues to the next book in the list, not the series.
    await (await $$(".grid .card"))[0].click();
    await imagesLoaded(".stage img.page");
    await key("End");
    await waitText(".page-count", "12 / 12");
    await key("ArrowRight");
    await $(".end-panel").waitForDisplayed();
    expect(await text(".end-panel button.primary")).toContain("Test Manga");
    await shot("read-list-next");
    await $(".end-panel button.primary").click();
    await browser.waitUntil(async () => (await text(".reader-title"))?.startsWith("Test Manga"), { timeoutMsg: "did not open Test Manga" });
    await key("Escape");
    await browser.waitUntil(async () => (await text(".series-info h1")) === "Test Read List", { timeoutMsg: "Esc did not return to the read list" });
  });

  it("settings: light theme and cover size", async () => {
    await home();
    await $("a=Settings").click();
    await $("button=Light").click();
    await browser.waitUntil(async () => (await browser.execute(() => document.documentElement.dataset.theme)) === "light");
    await $("button=Large").click();
    await home();
    await imagesLoaded(".shelf .cover img");
    await shot("home-light-large");
    expect(await browser.execute(() => getComputedStyle(document.documentElement).getPropertyValue("--card-w").trim())).toBe("190px");
    await $("a=Settings").click();
    await $("button=Dark").click();
    await $("button=Medium").click();
    await browser.waitUntil(async () => (await browser.execute(() => document.documentElement.dataset.theme)) === "dark");
  });

  it("downloads a series", async () => {
    await home();
    await openSeries("Test LTR Comic");
    await $("button=Download all").click();
    await $("a*=Downloads").click();
    await waitCount(".download-row", 3, 90_000);
    await imagesLoaded(".download-row img");
    await shot("downloads");
  });

  it("no JavaScript errors so far", async () => {
    const errs = await errors();
    expect(errs).toEqual([]);
  });

  it("reads a downloaded book with the server stopped", async () => {
    execSync(process.platform === "win32" ? "taskkill /F /IM java.exe" : "pkill -f 'komga-[0-9]'", { stdio: "ignore" });
    await browser.waitUntil(
      async () => {
        try {
          await fetch(KOMGA + "/api/v1/claim");
          return false;
        } catch {
          return true;
        }
      },
      { timeout: 20_000, timeoutMsg: "Komga still running" },
    );
    await go("#/downloads");
    await $('.download-row a[href*="/read/"]').waitForDisplayed();
    await (await $$(".download-row a"))[1].click();
    await imagesLoaded(".stage img.page", 30_000);
    await $(".reader-title .offline-tag").waitForExist();
    await key("ArrowRight");
    await waitText(".page-count", "2 / 12");
    await imagesLoaded(".stage img.page");
    await shot("offline-reader");
  });
});
