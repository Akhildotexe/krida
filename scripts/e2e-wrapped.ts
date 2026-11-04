// Claude's Wrapped: once published, Wrapped shows its chapters in order with "Written by Claude" in the header, posters
// from the history, the persona card at the end and a card that still downloads; it fits a phone, belongs to its own
// profile, and the off switch brings the computed Wrapped back.
// Needs the QA app (npm run qa -- up). Run: node --import ./scripts/picks/resolve.mjs scripts/e2e-wrapped.ts
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Story } from "../convex/lib/statsShape.ts";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";
import { convexCli, readTable } from "./picks/job.ts";
import { historyLines, type Tables } from "./picks/people.ts";

const out = join(dirname(fileURLToPath(import.meta.url)), "../.artifacts/e2e-wrapped");
mkdirSync(out, { recursive: true });
const s = qaSession();
const [one, two] = s.profiles as [typeof s.profiles[number], typeof s.profiles[number]];
const run = (name: string, args: unknown) => {
  const r = convexCli(["run", name, JSON.stringify(args)], false);
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
};

const profiles = readTable<{ _id: string; name: string }>("profiles", false);
const me = profiles.find((p) => p.name === one.name)!._id;
const tables: Tables = {
  tracked: readTable("tracked", false), viewing: readTable("viewing", false), library: readTable("library", false),
  feedback: readTable("feedback", false), progress: readTable("progress", false), unwatched: readTable("unwatched", false),
};
const watched = historyLines(tables, me).filter((l) => l.state !== "plantowatch").slice(0, 4);
if (watched.length < 4) throw new Error(`${one.name} needs four watched titles in the QA seed`);
const ref = (i: number, caption?: string) => ({ id: watched[i]!.id, type: watched[i]!.type, name: watched[i]!.name, ...(caption ? { caption } : {}) });
const story: Story = {
  writtenAt: Date.now(),
  chapters: [
    { layout: "cover", eyebrow: "Your year in Krida", title: "A year of comfort and big swings.", detail: "Scroll for the parts that stuck.", refs: watched.map((_, i) => ref(i)) },
    { layout: "title", eyebrow: "The one you kept coming back to", title: watched[0]!.name, detail: "Nothing else came close.", refs: [ref(0)] },
    { layout: "titles", eyebrow: "Three that defined it", title: "The ones you'll bring up at parties", refs: [ref(1, "Stayed up for it"), ref(2, "Rated it high"), ref(3, "Finished in a week")] },
    { layout: "figure", eyebrow: "When you watch", figure: "11 pm", title: "Late nights are your prime time.", refs: [] },
    { layout: "words", eyebrow: "Something we noticed", title: "You never leave a show half done.", detail: "Even the slow ones.", refs: [] },
  ],
  persona: { name: "The midnight completist", line: "You start late, and you always finish.", tags: ["Night owl", "Finisher"] },
};

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const { check, finish } = checks(page);
const open = async () => {
  await page.goto(`${s.url}/library`);
  await page.getByRole("button", { name: "Wrapped", exact: true }).first().click();
  return page.getByRole("dialog");
};
try {
  run("aiWrapped:publish", { profileId: me, story });
  await signIn(page, s.url, one);
  const dialog = await open();
  await page.getByRole("heading", { level: 1, name: story.chapters[0]!.title }).waitFor({ timeout: 30_000 });
  check("the header says Claude wrote it", await dialog.getByText("Krida Wrapped · Written by Claude").isVisible());
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, "cover.png") });
  const headings = await dialog.getByRole("heading").allTextContents();
  check("every chapter shows, in Claude's order, then the persona", JSON.stringify(headings) === JSON.stringify([...story.chapters.map((c) => c.title), story.persona.name]), JSON.stringify(headings));
  check("the computed chapters are gone", await dialog.getByText("hours in other worlds").count() === 0);
  check("the figure shows", await dialog.getByText("11 pm", { exact: true }).isVisible());
  check("captions show under their posters", await dialog.getByText("Stayed up for it").count() === 1);
  await dialog.getByRole("heading", { name: story.chapters[2]!.title }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, "titles.png") });
  await dialog.getByRole("heading", { name: story.persona.name }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, "persona.png") });
  check("the persona's line shows", await dialog.getByText(story.persona.line).isVisible());
  const downloadReady = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save your card" }).click();
  const download = await downloadReady;
  await download.saveAs(join(out, "card.png"));
  check("the card downloads", (await download.failure()) === null);

  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.evaluate((el) => el.scrollTo(0, 0));
  await page.waitForTimeout(600);
  check("Wrapped fits a phone", await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: join(out, "cover-phone.png") });
  await dialog.getByRole("heading", { name: story.chapters[2]!.title }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, "titles-phone.png") });
  await page.keyboard.press("Escape");

  const other = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await signIn(other, s.url, two);
  await other.goto(`${s.url}/library`);
  await other.getByRole("button", { name: "Wrapped", exact: true }).first().click();
  await other.getByText("Krida Wrapped · All time").waitFor({ timeout: 30_000 });
  check("the other profile still has the computed Wrapped", await other.getByText(story.chapters[0]!.title).count() === 0);

  run("aiWrapped:clear", { profileId: me });
  const after = await open();
  await after.getByText("Krida Wrapped · All time").waitFor({ timeout: 30_000 });
  check("the off switch brings back the computed Wrapped", await page.getByRole("heading", { name: story.chapters[0]!.title }).count() === 0);
} finally {
  run("aiWrapped:clear", { profileId: me });
  await browser.close();
}
finish();
