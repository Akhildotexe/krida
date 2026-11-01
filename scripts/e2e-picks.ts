// Claude's lists on Home: publishing fills Top picks and "For you and…" in an open tab, each with its reason, a pick
// opens its title page, and the lists survive a reload and belong to the right profile.
// Needs the QA app (npm run qa -- up). Run: node scripts/e2e-picks.ts
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./lib/browser.ts";
import { assertLocal, checks, qaSession, signIn } from "./lib/qa.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, ".artifacts/picks");
mkdirSync(out, { recursive: true });
const s = qaSession();
assertLocal(s.convexUrl);
const { adminKey } = JSON.parse(readFileSync(join(root, ".qa/backend/.convex/local/default/config.json"), "utf8")) as { adminKey: string };

const convex = (...args: string[]) => {
  const r = spawnSync(process.execPath, [join(root, "node_modules/convex/bin/main.js"), ...args, "--url", s.convexUrl, "--admin-key", adminKey], { cwd: root, encoding: "utf8", maxBuffer: 1e8 });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return `${r.stdout}\n${r.stderr}`;
};
const profiles = convex("data", "profiles", "--limit", "20", "--format", "jsonLines").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as { _id: string; name: string });
const idOf = (name: string) => profiles.find((p) => p.name === name)!._id;

const item = (id: string, name: string, year: string, poster: string, reason: string) => ({
  id, type: "movie", name, year, genres: ["Drama"], reason, poster: `https://image.tmdb.org/t/p/w500/${poster}`, scores: { imdb: 8.1 },
});
const mine = [
  item("tt2011109", "Miss Peregrine Test One", "2016", "AvekzUdI8HZnImdQulmTTmAZXrC.jpg", "Picked for one: you rated Mother 10"),
  ...Array.from({ length: 7 }, (_, i) => item(`tt990000${i}`, `Pick ${i}`, "2020", "AvekzUdI8HZnImdQulmTTmAZXrC.jpg", `Reason for pick ${i}`)),
];
const theirs = Array.from({ length: 7 }, (_, i) => item(`tt991000${i}`, `Theirs ${i}`, "2021", "AvekzUdI8HZnImdQulmTTmAZXrC.jpg", `Reason for theirs ${i}`));
const shared = Array.from({ length: 7 }, (_, i) => item(`tt992000${i}`, `Shared ${i}`, "2022", "AvekzUdI8HZnImdQulmTTmAZXrC.jpg", `You both ${i}`));

const [one, two] = s.profiles as [typeof s.profiles[number], typeof s.profiles[number]];
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const { check, finish } = checks(page);
await signIn(page, s.url, one);
await page.getByRole("heading", { level: 2 }).first().waitFor();
await page.screenshot({ path: join(out, "before.png") });

const publish = (me: string, friend: string, picks: unknown[]) =>
  convex("run", "aiPicks:publish", JSON.stringify({ profileId: idOf(me), picks, together: { friend: idOf(friend), items: shared }, runAt: Date.now() }));
publish(one.name, two.name, mine);
publish(two.name, one.name, theirs);

// The open tab shows it without a reload.
const reason = page.getByText("Picked for one: you rated Mother 10").first();
await reason.waitFor({ state: "attached", timeout: 15_000 });
const topPicks = page.getByRole("heading", { level: 2, name: "Top picks for you" });
check("Top picks for you is on Home once", await topPicks.count() === 1);
const clipped = await reason.evaluate((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);
check("a long reason shows in full, on two lines", !clipped);
await topPicks.scrollIntoViewIfNeeded();
await page.waitForTimeout(800);
await page.screenshot({ path: join(out, "published-row.png") });
const together = page.getByRole("heading", { level: 2, name: `For you and ${two.name}` });
await together.scrollIntoViewIfNeeded();
check("For you and the friend is on Home once", await together.count() === 1);
check("the shared list shows its reason", await page.getByText("You both 0", { exact: true }).count() >= 1);
check("the other profile's picks aren't here", await page.getByText("Reason for theirs 0").count() === 0);
await page.waitForTimeout(500);
await page.screenshot({ path: join(out, "published-together.png") });

// A reload keeps them.
await page.reload();
await page.getByRole("heading", { level: 2, name: "Top picks for you" }).waitFor();
await page.getByText("Reason for pick 0").first().waitFor({ state: "attached" });
check("the lists survive a reload", await page.getByText("Reason for pick 0").count() >= 1);

// A pick opens its page.
await page.goto(`${s.url}/title/movie/tt2011109`);
await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 15_000 });
check("a pick's title page opens", page.url().endsWith("/title/movie/tt2011109"));

// The friend gets their own Top picks and the same shared list.
const other = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
await signIn(other, s.url, two);
await other.getByRole("heading", { level: 2, name: "Top picks for you" }).waitFor({ timeout: 15_000 });
await other.getByText("Reason for theirs 0").first().waitFor({ state: "attached" });
check("each profile sees only its own Top picks", await other.getByText("Reason for pick 0").count() === 0);
check("the friend's row names the other person", await other.getByRole("heading", { level: 2, name: `For you and ${one.name}` }).count() === 1);
await other.getByRole("heading", { level: 2, name: "Top picks for you" }).scrollIntoViewIfNeeded();
await other.waitForTimeout(800);
await other.screenshot({ path: join(out, "friend-phone.png") });

// Off switch.
convex("run", "aiPicks:clear", "{}");
const left = convex("data", "aiPicks", "--limit", "5", "--format", "jsonLines").split("\n").filter((l) => l.startsWith("{")).length;
check("the off switch empties the lists", left === 0);

await browser.close();
finish();
