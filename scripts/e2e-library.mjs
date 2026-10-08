// Run against an isolated local backend and a disposable Library-QA profile with history.
// KRIDA_QA_TOKEN=<local session> KRIDA_QA_CONVEX_URL=http://127.0.0.1:3220 node scripts/e2e-library.mjs http://127.0.0.1:5187
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { ConvexHttpClient } from "convex/browser";

const base = process.argv[2];
const backend = process.env.KRIDA_QA_CONVEX_URL;
const token = process.env.KRIDA_QA_TOKEN;
for (const url of [base, backend]) assert.ok(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname), "Local URLs only");
assert.ok(token, "Set KRIDA_QA_TOKEN for a disposable profile");
const client = new ConvexHttpClient(backend);
const me = await client.query("profiles:me", { token });
assert.match(me?.name ?? "", /^Library[ -]QA/);
const backlog = await client.query("library:toRate", { token });
const item = backlog.items.find((i) => i.type === "movie");
assert.ok(item, "Seed at least one unrated finished movie");
const out = ".critly/local/library-qa";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
await context.addInitScript((value) => localStorage.setItem("krida.session", value), token);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const check = (ok, label) => { assert.ok(ok, label); console.log(`PASS ${label}`); };
const query = (name, args = {}) => client.query(name, { token, ...args });
const waitFor = async (predicate) => {
  for (let i = 0; i < 80; i++) { if (await predicate()) return; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error("Read-back timed out");
};
const row = () => page.locator("main li").filter({ has: page.getByRole("link", { name: item.name, exact: true }) });
const overflow = async () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
try {
  await page.goto(`${base}/library?tab=rate`);
  await row().getByRole("group", { name: `Score ${item.name}` }).waitFor();
  for (const name of backlog.tooFew.names) check(await page.locator("main li").filter({ has: page.getByRole("link", { name, exact: true }) }).count() === 0, `${name} is excluded from rating rows`);
  const y = (await row().boundingBox()).y;
  await row().getByRole("button", { name: /^8 out of 10/ }).click();
  await row().getByRole("button", { name: "Undo" }).waitFor();
  check((await query("ratings:details", { id: item.id })).rating === 8, "score persisted independently");
  check(Math.abs((await row().boundingBox()).y - y) < 2, "scoring keeps the row in place");
  await page.screenshot({ path: `${out}/to-rate-desktop.png` });
  await row().getByRole("button", { name: "Undo" }).click();
  await waitFor(async () => (await query("ratings:details", { id: item.id })).rating === null);
  await row().getByRole("button", { name: "Didn’t watch it" }).click();
  await row().getByRole("button", { name: "Undo" }).waitFor();
  await waitFor(async () => !(await query("library:overview", { separateStatuses: true })).watched.some((i) => i.id === item.id));
  check(!(await query("library:toRate")).items.some((i) => i.id === item.id), "didn't watch hides the title in independent queries");
  await row().getByRole("button", { name: "Undo" }).click();
  await waitFor(async () => (await query("library:overview", { separateStatuses: true })).watched.some((i) => i.id === item.id));
  console.log("PASS undo restores watched history");

  for (const width of [320, 390, 768, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    check(!(await overflow()), `rating page fits ${width}px`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${out}/to-rate-mobile.png` });
  await row().getByRole("button", { name: "Rate", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("group", { name: `Score ${item.name}` }).waitFor();
  await page.screenshot({ path: `${out}/rating-sheet-mobile.png` });
  await page.keyboard.press("7");
  await waitFor(async () => (await query("ratings:details", { id: item.id })).rating === 7);
  console.log("PASS keyboard score saved from mobile sheet");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.reload();
  await page.getByRole("heading", { name: "Library", exact: true }).waitFor();
  await page.getByRole("heading", { name: /titles? to rate|No titles waiting/ }).waitFor();
  check(await row().count() === 0, "rated title stays out after reload");

  await page.goto(`${base}/library?tab=next`);
  await page.getByRole("group", { name: "Watch status" }).waitFor();
  for (const status of ["Watching", "Rewatching", "On hold", "Dropped"]) {
    await page.getByRole("group", { name: "Watch status" }).getByRole("button", { name: new RegExp(status) }).click();
    check(!(await overflow()), `${status} fits mobile`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/library?tab=rate`);
  check(await page.getByRole("tab", { name: /Watched/ }).getAttribute("aria-selected") === "true", "To rate opens inside Watched");
  check(await page.getByRole("button", { name: /To rate/ }).getAttribute("aria-pressed") === "true", "To rate view is selected");
  await page.getByRole("button", { name: "Diary" }).click();
  const search = page.getByRole("searchbox", { name: "Search your Library" });
  await search.fill("zzqx no such title");
  await page.getByRole("tabpanel").getByRole("button", { name: "Clear search" }).click();
  check(await search.inputValue() === "", "clearing a search with no matches empties the field");
  const overview = await query("library:overview", { separateStatuses: true });
  const sample = overview.watched.find((i) => i.name.length > 4);
  await search.fill(sample.name);
  await page.locator("main p[title]").filter({ hasText: sample.name }).first().waitFor();
  check(await page.locator("main ul li").count() <= overview.watched.filter((i) => i.name.toLowerCase().includes(sample.name.toLowerCase())).length + 1, "search narrows the diary");
  await search.press("Escape");
  await page.getByRole("tab", { name: /My list/ }).click();
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("title");
  const names = await page.locator("main ul li p[title]").evaluateAll((els) => els.slice(0, 5).map((e) => e.getAttribute("title")));
  check(names.every((n, i) => i === 0 || names[i - 1].localeCompare(n, undefined, { sensitivity: "base", ignorePunctuation: true }) <= 0), "My list sorts by title");
  await page.goto(`${base}/library?tab=stats`);
  await page.getByRole("heading", { name: "Your time in other worlds" }).waitFor({ timeout: 60_000 });
  await page.screenshot({ path: `${out}/stats-desktop.png`, fullPage: true });
  await page.getByRole("combobox", { name: "Stats period" }).selectOption(String(new Date().getFullYear()));
  await page.getByText("Read monthly values", { exact: true }).click();
  check(await page.locator("table tbody tr").count() === 12, "year selector exposes 12 monthly values");
  await page.setViewportSize({ width: 390, height: 844 });
  check(!(await overflow()), "stats fits mobile");
  await page.screenshot({ path: `${out}/stats-mobile.png`, fullPage: true });
  await page.getByRole("button", { name: "Your Wrapped", exact: true }).click();
  await page.getByRole("heading", { name: /All those evenings/ }).waitFor();
  check(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight), "Wrapped is a scrollable retrospective");
  await page.screenshot({ path: `${out}/wrapped-mobile.png` });
  const downloadReady = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save your card" }).click();
  const download = await downloadReady;
  await download.saveAs(`${out}/wrapped-card.png`);
  check((await download.failure()) === null, "Wrapped card downloads as PNG");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  check(await page.getByRole("button", { name: "Your Wrapped", exact: true }).evaluate((el) => el === document.activeElement), "closing Wrapped restores focus");
  check(errors.length === 0, `no page errors: ${errors.join("; ")}`);
} finally {
  await client.mutation("ratings:save", { token, item: { id: item.id, type: item.type, name: item.name }, rating: null });
  await client.mutation("library:restoreWatched", { token, id: item.id });
  await browser.close();
}
