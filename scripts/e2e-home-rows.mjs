// Home's rows fill in as they come within reach: nothing moves while they do, every card can still be reached
// (arrows, scrolling, Tab), Back returns to the same spot, and Play is prepared only when the pointer rests on
// it. Also checks that a title page asks for its sources once. Uses a disposable dev profile with a long Plan to watch.
// Usage: node scripts/e2e-home-rows.mjs <base> <profile> <password>
import { chromium } from "playwright-core";

const [base, profile, pw] = process.argv.slice(2);
if (!base || !profile || !pw) throw new Error("Usage: e2e-home-rows.mjs <base> <profile> <password>");
const br = await chromium.launch({ channel: "chrome" });
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed = true;
};

// Counts Convex calls by name and adds up layout shifts, from the moment the page loads.
function instrument() {
  window.__calls = {};
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    send(data) {
      try {
        const m = JSON.parse(data);
        if (m.type === "Mutation" || m.type === "Action") (window.__calls[m.udfPath] ??= []).push(m.args?.[0] ?? {});
      } catch {}
      return super.send(data);
    }
  };
  window.__cls = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
  }).observe({ type: "layout-shift", buffered: true });
}

async function open(width, height) {
  const context = await br.newContext({ viewport: { width, height } });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  await page.goto(base);
  await page.getByRole("button", { name: profile }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.locator("main section[aria-labelledby] [data-rail] a[href^='/title/']").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  return page;
}
const calls = (page, name) => page.evaluate((n) => window.__calls[n] ?? [], name);
const heights = (page) => page.$$eval("main section[aria-labelledby]", (s) => s.map((e) => Math.round(e.getBoundingClientRect().height)));
const cards = (page) => page.$$eval("main [data-rail] > div", (d) => d.length);

for (const [width, height] of [[1440, 900], [390, 844]]) {
  const at = `${width}px:`;
  const page = await open(width, height);
  const before = await heights(page);
  const initialCards = await cards(page);
  await page.evaluate(() => (window.__cls = 0));
  // Scroll the whole page the way a wheel does, then come back up.
  for (let y = 0; y < (await page.evaluate(() => document.documentElement.scrollHeight)); y += 400) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(500);
  const after = await heights(page);
  const changed = before.map((h, i) => [i, h, after[i]]).filter(([, h, a]) => Math.abs(h - a) > 1);
  check(changed.length === 0, `${at} no row changes height as it fills in ${changed.length ? JSON.stringify(changed) : ""}`);
  const cls = await page.evaluate(() => window.__cls);
  check(cls < 0.01, `${at} scrolling Home shifts nothing (CLS ${cls.toFixed(4)})`);
  const allCards = await cards(page);
  check(allCards > initialCards * 2, `${at} rows fill in as they come near (${initialCards} cards at first, ${allCards} after scrolling)`);
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${at} nothing overflows sideways`);
  await page.close();
}

{
  const page = await open(1440, 900);
  // A long row: the arrow pages to its very end, and only then hides.
  const row = page.locator("main section").filter({ has: page.getByRole("heading", { name: "Plan to watch", exact: true }) });
  const scroller = row.locator("[data-rail]");
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  const forward = row.getByRole("button", { name: "Scroll forward" });
  let presses = 0;
  while (presses < 60 && (await forward.evaluate((b) => !b.className.includes("pointer-events-none")))) {
    await forward.click();
    await page.waitForTimeout(450);
    presses++;
  }
  const end = await scroller.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
  const rendered = await scroller.locator(":scope > div").count();
  check(end && presses > 1, `the forward arrow pages to the end of Plan to watch (${presses} presses, ${rendered} cards)`);

  // Tab walks card by card, past the first batch.
  await scroller.evaluate((el) => (el.scrollLeft = 0));
  await scroller.locator("a").first().focus();
  const hrefs = [];
  // Each card is its link and then its buttons.
  for (let i = 0; i < 60; i++) {
    const href = await page.evaluate(() => document.activeElement?.closest("[data-rail]") && document.activeElement.getAttribute("href"));
    if (href && !hrefs.includes(href)) hrefs.push(href);
    await page.keyboard.press("Tab");
  }
  check(hrefs.length >= 14, `Tab reaches cards past the first batch (${hrefs.length} cards in a row)`);

  check((await calls(page, "sources:warm")).length === 0, "Home doesn't fetch sources for every title");

  // Back returns to the same spot, deep in the page.
  await page.evaluate(() => scrollTo(0, 0));
  const deep = page.locator("main section[aria-labelledby]").nth(12);
  await deep.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const y = await page.evaluate(() => scrollY);
  await deep.locator("a[href^='/title/']").first().click();
  await page.locator("main h1").waitFor();
  await page.goBack();
  await page.waitForTimeout(1500);
  const back = await page.evaluate(() => scrollY);
  check(Math.abs(back - y) < 3, `Back returns to the same spot (${y} → ${back})`);
  check((await deep.locator("[data-rail] > div").count()) > 1, "the row there is filled in");

  // Play is prepared after resting on it, once; a pass over it prepares nothing.
  const play = page.locator("section[aria-label='Featured'] button").filter({ hasText: /^(Play|Resume|Play next episode)$/ }).first();
  await page.evaluate(() => scrollTo(0, 0));
  await play.hover();
  await page.waitForTimeout(100);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(600);
  check((await calls(page, "rooms:warm")).length === 0, "brushing past Play prepares nothing");
  await play.hover();
  await page.waitForTimeout(1200);
  await page.mouse.move(5, 5);
  await play.hover();
  await page.waitForTimeout(1200);
  const warmed = await calls(page, "rooms:warm");
  check(warmed.length === 1 && !!warmed[0].media?.videoId, `resting on Play prepares it once (${warmed.map((w) => w.media?.videoId).join(", ")})`);
  await page.close();
}

{
  // A title page asks for the sources of what its Play button would play, once.
  const page = await open(1440, 900);
  const href = await page.locator("main [data-rail] a[href^='/title/series/']").first().getAttribute("href");
  await page.goto(base + href);
  const playButton = page.locator("main button").filter({ hasText: /^(Play|Resume)/ }).first();
  await playButton.waitFor();
  await page.waitForTimeout(1500);
  const asked = await calls(page, "sources:warm");
  const label = (await playButton.textContent())?.trim() ?? "";
  const episode = /S(\d+) E(\d+)/.exec(label);
  check(asked.length === 1, `a title page fetches its sources once (${asked.map((a) => a.videoId).join(", ")})`);
  check(!!episode && asked[0]?.videoId.endsWith(`:${episode[1]}:${episode[2]}`), `...for the episode Play shows (${label})`);
  await page.close();
}

check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
await br.close();
process.exit(failed ? 1 : 0);
