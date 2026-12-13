// Count actual synchronous layout reads during a remote key, independent of machine speed.
import assert from "node:assert/strict";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, qaSession } from "./lib/qa.ts";

const { profiles: [profile] } = qaSession();
const browser = await launchBrowser();
try {
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  tv.setDefaultTimeout(15000);
  await tv.goto(baseUrl() + "/tv");
  await tv.getByRole("button", { name: profile.name, exact: true }).click();
  await tv.getByLabel("Password", { exact: true }).fill(profile.password);
  await tv.keyboard.press("Enter");
  await tv.locator(".tv-buttons [data-tv-start]:focus").waitFor();
  const go = (path: string) => tv.evaluate(path => {
    history.pushState({ idx: 1, key: path }, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, path);
  const measure = (key: string) => tv.evaluate(key => {
    const from = document.activeElement!;
    const original = Element.prototype.getBoundingClientRect;
    let reads = 0;
    Element.prototype.getBoundingClientRect = function () { reads++; return original.call(this); };
    try {
      from.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      if (from === document.activeElement) throw Error("No movement for " + key);
      return reads;
    } finally { Element.prototype.getBoundingClientRect = original; }
  }, key);
  await go("/library?tab=plan");
  const links = tv.locator('main a[href^="/title/"]');
  await links.first().focus();
  const right = await measure("ArrowRight");
  assert.equal(await links.nth(1).evaluate(el => el === document.activeElement), true);
  const down = await measure("ArrowDown");
  assert.equal(await links.nth(6).evaluate(el => el === document.activeElement), true);
  await measure("ArrowLeft");
  await measure("ArrowLeft");
  await tv.locator('nav[aria-label="Library"] a:focus').waitFor();
  await measure("ArrowRight");
  assert.equal(await links.nth(5).evaluate(el => el === document.activeElement), true);
  await measure("ArrowRight");
  await measure("ArrowUp");
  assert.equal(await links.nth(1).evaluate(el => el === document.activeElement), true);
  await links.evaluateAll(nodes => Promise.all(nodes.slice(0, 5).map(n => n.querySelector("img")?.decode().catch(() => {}))));
  await tv.waitForTimeout(350);
  await tv.screenshot({path: ".artifacts/tizen/library-1080.png", animations: "disabled"});
  await go("/search");
  await tv.locator(".tv-keys button").first().focus();
  await measure("ArrowRight");
  await tv.keyboard.press("Enter");
  assert.equal(await tv.locator("[data-search-field]").inputValue(), "b");
  await go("/title/movie/tt1160419");
  await tv.locator('[data-tv-actions] button[data-variant="primary"]').first().click();
  await tv.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 1);
  await tv.keyboard.press("Enter");
  await tv.keyboard.press("ArrowDown");
  await tv.locator("[data-player-play]:focus").waitFor();
  await tv.keyboard.press("ArrowRight");
  await tv.keyboard.press("Enter");
  await tv.locator(".source-list button[aria-current]:focus").waitFor();
  await tv.screenshot({ path: ".artifacts/tizen/sources-1080.png", animations: "disabled" });
  const sources = await measure("ArrowDown");
  await measure("ArrowUp");
  await tv.locator(".source-list button[aria-current]:focus").waitFor();
  console.log({right, down, sources});
  assert.equal(Math.max(right, down, sources) <= 4, true, "Remote moves should not measure every item");
} finally {
  await browser.close();
}
