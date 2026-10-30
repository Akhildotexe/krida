// Bubble glass (ui/refraction.ts, ui/glass/engine.js) in Chrome, Firefox and WebKit: every `refract` control is glass
// on Home and stays glass when React rewrites its classes (a row's arrows on hover); Chrome bends the backdrop and
// Firefox and WebKit bend a copy of the page that lines up with the page within a pixel and holds no video, iframe,
// audio or form names; Solid surfaces and an open sheet turn it off and back on without leaving a filter behind; and
// over the player's video Chrome bends while Firefox and WebKit frost. Firefox is skipped, saying so, until Playwright's
// build is installed (node node_modules/playwright-core/cli.js install firefox).
// Runs on the QA app (`npm run qa -- up`).
// Usage: node scripts/e2e-glass.ts [chrome,firefox,webkit]
import { existsSync, readFileSync } from "node:fs";
import { firefox, webkit, type Browser, type Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const base = baseUrl();
const [profile] = qaProfiles(["Regress-QA-one"]);
const { movies } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as Record<string, { id: string }[]>;
const film = movies[37]!;
const wanted = (process.argv[2] ?? "chrome,firefox,webkit").split(",");
const { check, watch, finish } = checks();

const launchers: Record<string, () => Promise<Browser | undefined>> = {
  chrome: () => launchBrowser(),
  firefox: async () => (existsSync(firefox.executablePath()) ? firefox.launch() : undefined),
  webkit: async () => (existsSync(webkit.executablePath()) ? webkit.launch() : undefined),
};

/** The live glass on the page (copies inside other glass don't count), with what each is doing. */
const glassState = (page: Page) =>
  page.evaluate(() => {
    const live = [...document.querySelectorAll<HTMLElement>(".refract")].filter((el) => !el.closest(".lg-clone"));
    return {
      refract: live.length,
      notGlass: live.filter((el) => !el.classList.contains("lg")).map((el) => el.getAttribute("aria-label") ?? el.className.slice(0, 40)),
      modes: [...new Set(live.map((el) => el.dataset.lgMode ?? "none"))].sort(),
      suspended: live.filter((el) => "lgSuspended" in el.dataset).length,
      // A filter set inline on glass that has no size (and so no map): it would block the stylesheet's blur.
      strayFilters: live.filter((el) => el.style.backdropFilter && el.offsetWidth === 0).length,
      inline: live.filter((el) => el.style.backdropFilter).length,
    };
  });

/** Every copy of the page inside glass: how far it sits from the real page, and anything it must not hold. */
const copies = (page: Page) =>
  page.evaluate(() => {
    const out: { off: number; media: number; named: number }[] = [];
    for (const g of document.querySelectorAll<HTMLElement>(".lg[data-lg-mode='mirror']")) {
      const clone = g.querySelector<HTMLElement>(":scope > .lg-mirror .lg-clone");
      if (!clone || g.offsetWidth === 0 || g.closest(".lg-clone")) continue;
      // The scene is the nearest [data-glass-scene] beside an ancestor, or an ancestor.
      let scene: Element | null = null;
      for (let a = g.parentElement; a && !scene; a = a.parentElement) {
        const s = a.querySelector(":scope > [data-glass-scene]");
        scene = s && !s.contains(g) ? s : a.hasAttribute("data-glass-scene") ? a : null;
      }
      if (!scene) continue;
      const c = clone.getBoundingClientRect();
      const s = scene.getBoundingClientRect();
      out.push({
        off: Math.max(Math.abs(c.left - s.left), Math.abs(c.top - s.top)),
        media: clone.querySelectorAll("video, audio, iframe, object, embed").length,
        named: clone.querySelectorAll("[name], [id]").length,
      });
    }
    return out;
  });

for (const name of wanted) {
  const browser = await launchers[name]?.();
  if (!browser) {
    console.log(`SKIP ${name}: Playwright's build isn't installed`);
    continue;
  }
  const mirror = name !== "chrome";
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(page, name);
  await signIn(page, base, profile);
  await page.getByRole("navigation").first().waitFor();
  await page.waitForTimeout(3000);

  let s = await glassState(page);
  check(`${name}: every refract control on Home is glass`, s.refract > 0 && s.notGlass.length === 0, JSON.stringify(s));
  check(`${name}: Home's glass ${mirror ? "bends a copy of the page" : "bends the backdrop"}`, s.modes.includes(mirror ? "mirror" : "backdrop") && !s.modes.includes("off"), s.modes.join(","));

  // A row's arrows show on hover by a class change, which React writes as a whole new class list.
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(800);
  const row = page.locator(".group\\/rail").first();
  await row.hover();
  await page.waitForTimeout(600);
  s = await glassState(page);
  check(`${name}: glass stays glass when React rewrites its classes`, s.notGlass.length === 0, s.notGlass.join(", "));

  if (mirror) {
    // Scrolling moves the page under the dock; give the copies a frame to follow.
    await page.mouse.move(10, 10);
    await page.waitForTimeout(400);
    const c = await copies(page);
    check(`${name}: glass on Home holds copies of the page`, c.length > 0, `${c.length} copies`);
    check(`${name}: every copy lines up with the page within 1px`, c.every((x) => x.off <= 1), JSON.stringify(c.map((x) => +x.off.toFixed(2))));
    check(`${name}: no copy holds video, audio, iframes, ids or form names`, c.every((x) => x.media === 0 && x.named === 0), JSON.stringify(c));
  }

  await page.evaluate(() => (document.documentElement.dataset.surfaces = "solid"));
  await page.waitForTimeout(300);
  s = await glassState(page);
  check(`${name}: Solid surfaces turns every bubble off`, s.modes.join() === "none" && s.inline === 0, JSON.stringify(s));
  await page.evaluate(() => (document.documentElement.dataset.surfaces = "glass"));
  await page.waitForTimeout(500);
  s = await glassState(page);
  check(`${name}: and back on`, s.notGlass.length === 0, JSON.stringify(s));

  await page.evaluate(() => (document.documentElement.dataset.modal = ""));
  await page.waitForTimeout(300);
  s = await glassState(page);
  check(`${name}: an open sheet suspends the glass behind it`, s.suspended === s.refract, JSON.stringify(s));
  await page.evaluate(() => delete document.documentElement.dataset.modal);
  await page.waitForTimeout(300);
  s = await glassState(page);
  check(`${name}: closing it resumes them, leaving no stray filter`, s.suspended === 0 && s.strayFilters === 0, JSON.stringify(s));

  // Over the player's video: Chrome bends it; Firefox and WebKit can't copy a video, so they frost.
  await page.goto(`${base}/title/movie/${film.id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  await page.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 2, null, { timeout: 90_000 });
  await page.mouse.move(700, 700);
  await page.waitForTimeout(600);
  s = await glassState(page);
  check(`${name}: over the video the glass ${mirror ? "frosts" : "bends the picture"}`, s.refract > 0 && s.modes.join() === (mirror ? "frost" : "backdrop"), JSON.stringify(s));
  await browser.close();
}
finish();
