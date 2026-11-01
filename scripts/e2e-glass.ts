// Bubble glass (ui/glass/bubble.ts, ui/glass/film.ts) in Chrome, Firefox and WebKit:
// - every control near the screen wears ReactDrops' soap film, with the picture clear through it and no blur, and stays
//   filmed when React rewrites its classes or its text; its middle is clear even on a system set to light;
// - a film only draws when something happens to it: nothing at rest or over a playing video, and only the control under the
//   pointer moves, for as long as the pointer does;
// - a plain control's film shows only under the pointer and never two at once, and a row as wide as a list has none;
// - a tab switch keeps every control filmed in every frame and leaves nothing painted outside the selected tab;
// - the dock's search is a bubble that answers the pointer and stays one as it widens; a card's buttons are bubbles as soon
//   as they show; a menu is a frosted bubble with shades inside it; a sheet is solid with bubbles on its buttons;
// - Solid surfaces and Bubble glass off take every film away; off brings back Krida from before any bubble work: classic
//   glass (bending in Chrome only), a plain press, a solid switch knob and no shine on glass buttons; without WebGL 2 the
//   frosted CSS stays;
// - a title page gives the page its artwork's colour;
// - the dock's items, Party's included, are bubbles under the pointer, a card's buttons wobble, the search wobbles as it's
//   typed in, a sheet's close is a bubble at rest, ratings are circles, and Krida's pick is a bubble of the title's art;
// - motion: a press bounces on a spring and lets go clean, a menu grows out of its button without stretching, a held bar's
//   bubble swells, a switch flips once by tap, drag, row or key, sliders follow pointer and keys with the fill tied to the
//   thumb's middle, and reduced motion holds all of it still.
// Firefox is skipped, saying so, until Playwright's build is installed (node node_modules/playwright-core/cli.js
// install firefox). Runs on the QA app (`npm run qa -- up`).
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

/** The controls on the page, with what's wrong with any that are in view. */
const glassState = (page: Page) =>
  page.evaluate(() => {
    const live = [...document.querySelectorAll<HTMLElement>(".refract")];
    const inView = live.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    const blurs = (el: Element) => {
      const c = getComputedStyle(el);
      return (c.backdropFilter || c.webkitBackdropFilter || "none") !== "none";
    };
    return {
      refract: live.length,
      inView: inView.length,
      bare: inView.filter((el) => !("soapReady" in el.dataset)).map((el) => el.getAttribute("aria-label") ?? el.className.slice(0, 40)),
      blurred: inView.filter(blurs).length,
    };
  });

/** How many times films were drawn over the next stretch. */
const draws = (page: Page, ms: number) =>
  page.evaluate(async (wait) => {
    let n = 0;
    const proto = CanvasRenderingContext2D.prototype;
    const real = proto.drawImage;
    proto.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if ((this.canvas as HTMLCanvasElement).classList?.contains("soap-film")) n++;
      return (real as (...a: unknown[]) => void).apply(this, args);
    } as typeof proto.drawImage;
    await new Promise((resolve) => setTimeout(resolve, wait));
    proto.drawImage = real;
    return n;
  }, ms);

/** Pixels the selected tab's film has painted outside its box. */
const strayPixels = (page: Page) =>
  page.evaluate(() => {
    const lens = document.querySelector<HTMLElement>('nav[aria-label="Main"] .lens-frame .lens[data-soap-ready]');
    const c = lens?.querySelector<HTMLCanvasElement>(":scope > .soap-film");
    if (!lens || !c) return -1;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    const scale = c.width / c.offsetWidth;
    const margin = ((c.offsetWidth - lens.clientWidth) / 2) * scale;
    let stray = 0;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const inside = x >= margin && x < c.width - margin && y >= margin && y < c.height - margin;
        if (!inside && d[(y * c.width + x) * 4 + 3]! > 8) stray++;
      }
    return stray;
  });

/** A host's soap film: whether it has drawn, and how opaque it is at its middle and, at most, along its top edge. */
const filmOf = (page: Page, host: string) =>
  page.evaluate((selector) => {
    const el = document.querySelector<HTMLElement>(selector);
    const canvas = el?.querySelector<HTMLCanvasElement>(":scope > .soap-film");
    if (!el || !canvas) return { ready: false, middleAlpha: 0, rimAlpha: 0 };
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    const alpha = (x: number, y: number) => pixels[(Math.round(y) * canvas.width + Math.round(x)) * 4 + 3]!;
    const scale = canvas.width / canvas.offsetWidth;
    const margin = (canvas.offsetWidth - el.clientWidth) / 2;
    const top = margin * scale;
    let rimAlpha = 0;
    for (let d = 0; d < 6 * scale; d++) rimAlpha = Math.max(rimAlpha, alpha(canvas.width / 2, top + d));
    return { ready: "soapReady" in el.dataset, middleAlpha: alpha(canvas.width / 2, canvas.height / 2), rimAlpha };
  }, host);

for (const name of wanted) {
  const browser = await launchers[name]?.();
  if (!browser) {
    console.log(`SKIP ${name}: Playwright's build isn't installed`);
    continue;
  }
  const mirror = name !== "chrome";
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  // Bubble glass is the default; saying so keeps the run independent of it.
  await context.addInitScript(() => localStorage.setItem("krida.glass", "bubble"));
  const page = await context.newPage();
  watch(page, name);
  await signIn(page, base, profile);
  await page.getByRole("navigation").first().waitFor();
  await page.waitForTimeout(3000);

  let s = await glassState(page);
  check(`${name}: every control in view wears a film`, s.inView > 0 && s.bare.length === 0, JSON.stringify(s));
  check(`${name}: and the picture shows clear through it: no blur, no bending`, s.blurred === 0, JSON.stringify(s));

  // A row's arrows show on hover by a class change, which React writes as a whole new class list.
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(800);
  const row = page.locator(".group\\/rail").first();
  await row.hover();
  await page.waitForTimeout(600);
  s = await glassState(page);
  check(`${name}: a control stays filmed when React rewrites its classes`, s.bare.length === 0, s.bare.join(", "));

  // The role surfaces are bubbles in every engine (Firefox once kept the old flat fills: their media query was false).
  // Its film replaces the CSS bubble once drawn, so either counts; a flat fill doesn't.
  const roles = await page.evaluate(() => {
    const primary = document.querySelector<HTMLElement>(".fill-primary");
    return { primary: primary ? "soapReady" in primary.dataset || getComputedStyle(primary).backgroundImage.includes("radial-gradient") : null };
  });
  check(`${name}: the primary button is a bubble`, roles.primary === true, JSON.stringify(roles));

  // In a browser that says it prefers light: Krida is dark anyway, and a light theme's oil would coat the whole surface.
  await page.mouse.move(10, 10);
  await page.waitForTimeout(300);
  const dock = await filmOf(page, 'nav[aria-label="Main"] > .glass');
  check(`${name}: the dock wears a drawn film`, dock.ready && dock.rimAlpha > 60, JSON.stringify(dock));
  check(`${name}: and its middle stays clear on a system set to light`, dock.middleAlpha < dock.rimAlpha / 2, JSON.stringify(dock));

  // A film only draws when something happens to it.
  await page.mouse.move(10, 10);
  await page.waitForTimeout(2500);
  const atRest = await draws(page, 1000);
  check(`${name}: nothing draws at rest`, atRest === 0, String(atRest));
  // The dock's search is a bubble that answers the pointer, and stops once the pointer does.
  const search = page.getByTitle("Search (/)").first();
  const sb = (await search.boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2, { steps: 4 });
  const answering = await draws(page, 600);
  check(`${name}: the dock's search answers the pointer`, answering > 0, String(answering));
  await page.waitForTimeout(5500);
  const resting = await draws(page, 1000);
  check(`${name}: and draws nothing once the pointer's been still`, resting === 0, String(resting));
  const closedWidth = await page.locator(".film-answers").first().evaluate((el) => el.clientWidth);
  await search.click();
  await page.waitForTimeout(900);
  const widened = await page.locator(".film-answers").first().evaluate((el) => {
    const c = el.querySelector<HTMLCanvasElement>(":scope > .soap-film")!;
    return { width: el.clientWidth, canvas: c.offsetWidth - 24, ready: "soapReady" in (el as HTMLElement).dataset };
  });
  check(`${name}: and stays one bubble as it widens into the field`, widened.ready && widened.width > closedWidth + 100 && Math.abs(widened.width - widened.canvas) <= 1, JSON.stringify({ closedWidth, ...widened }));
  // It's alive as it's typed in and as it changes size, even with the pointer away.
  await page.mouse.move(10, 10);
  await page.waitForTimeout(3500);
  const typed = page.evaluate(() => new Promise<number>((resolve) => {
    let n = 0;
    const proto = CanvasRenderingContext2D.prototype;
    const real = proto.drawImage;
    proto.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if ((this.canvas as HTMLCanvasElement).parentElement?.matches(".film-answers")) n++;
      return (real as (...a: unknown[]) => void).apply(this, args);
    } as typeof proto.drawImage;
    setTimeout(() => {
      proto.drawImage = real;
      resolve(n);
    }, 900);
  }));
  await page.keyboard.type("du", { delay: 100 });
  const wobbled = await typed;
  check(`${name}: and wobbles as it's typed in`, wobbled > 3, String(wobbled));
  // Anything that changes size jiggles, not only the search.
  const resized = await page.evaluate(async () => {
    const host = document.createElement("button");
    host.className = "fill-raised fixed top-20 left-20 h-10 w-32";
    host.textContent = "Test";
    document.body.append(host);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    let n = 0;
    const proto = CanvasRenderingContext2D.prototype;
    const real = proto.drawImage;
    proto.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if ((this.canvas as HTMLCanvasElement).parentElement === host) n++;
      return (real as (...a: unknown[]) => void).apply(this, args);
    } as typeof proto.drawImage;
    host.style.width = "11rem";
    await new Promise((resolve) => setTimeout(resolve, 800));
    proto.drawImage = real;
    host.remove();
    return n;
  });
  check(`${name}: a bubble that changes size keeps moving after it, wobbling`, resized > 8, String(resized));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.mouse.move(10, 10);
  await page.waitForTimeout(600);

  const shows = (el: Element) => {
    const c = el.querySelector(":scope > .soap-film");
    return !!c && getComputedStyle(c).opacity !== "0";
  };
  // Every plain item in the dock, Party's included, is a bubble under the pointer.
  const dockItems = page.locator('nav[aria-label="Main"] .dock-item:visible');
  const dockHover: { label: string | null; film: boolean }[] = [];
  for (let i = 0; i < (await dockItems.count()); i++) {
    const item = dockItems.nth(i);
    if (await item.evaluate((el) => el.matches(".lens-frame ~ [aria-current=page], [aria-current=page]"))) continue;
    await item.hover();
    await page.waitForTimeout(250);
    dockHover.push(await item.evaluate((el, label) => {
      const c = el.querySelector(":scope > .soap-film");
      return { label, film: !!c && getComputedStyle(c).opacity !== "0" };
    }, await item.getAttribute("aria-label") ?? await item.innerText()));
  }
  check(`${name}: every item in the dock is a bubble under the pointer`, dockHover.length >= 3 && dockHover.every((d) => d.film), JSON.stringify(dockHover));
  await page.mouse.move(10, 10);
  await page.waitForTimeout(300);

  const hover = page.locator('nav[aria-label="Main"] .fill-hover:visible').first();
  await hover.hover();
  await page.waitForTimeout(400);
  const hovered = await hover.evaluate(shows);
  await page.mouse.move(10, 10);
  await page.waitForTimeout(60);
  const left = await hover.evaluate(shows);
  check(`${name}: a plain control's film shows under the pointer and goes at once`, hovered && !left, JSON.stringify({ hovered, left }));
  // Its canvas is kept, so the next hover only has to show it.
  const kept = await hover.evaluate((el) => !!el.querySelector(":scope > .soap-film"));
  check(`${name}: and it keeps the canvas for next time`, kept, String(kept));

  // A card's buttons are bubbles as soon as they show, not only the one under the pointer.
  const card = page.locator("[data-card]:has([data-card-actions] :is(.fill-scrim, .fill-hover))").first();
  await card.scrollIntoViewIfNeeded();
  await card.hover();
  await page.waitForTimeout(500);
  const cardButtons = await card.locator("[data-card-actions]").first().evaluate((el) => {
    const all = [...el.querySelectorAll<HTMLElement>(".fill-scrim, .fill-hover")];
    return { all: all.length, filmed: all.filter((b) => "soapReady" in b.dataset && !("soapCold" in b.dataset)).length };
  });
  check(`${name}: a card's buttons are bubbles as soon as they show`, cardButtons.all > 0 && cardButtons.filmed === cardButtons.all, JSON.stringify(cardButtons));
  const cardButton = card.locator("[data-card-actions] :is(.fill-scrim, .fill-hover)").first();
  const cb = (await cardButton.boundingBox())!;
  await page.mouse.move(cb.x - 30, cb.y + cb.height / 2);
  await page.waitForTimeout(600);
  const cardMoves = draws(page, 500);
  await page.waitForTimeout(100);
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 5 });
  const moved = await cardMoves;
  check(`${name}: and wobble under the pointer`, moved > 3, String(moved));
  await page.mouse.move(10, 10);
  await page.waitForTimeout(300);

  // React sets a lone string with textContent, which would take the canvas with it.
  const rewritten = await page.evaluate(async () => {
    const host = document.createElement("button");
    host.className = "fill-raised fixed top-20 left-20 h-10 w-32";
    host.textContent = "Test";
    document.body.append(host);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const had = !!host.querySelector(":scope > .soap-film");
    host.textContent = "Rewritten";
    await new Promise((resolve) => setTimeout(resolve, 100));
    const kept = !!host.querySelector(":scope > .soap-film");
    host.remove();
    return { had, kept };
  });
  check(`${name}: a film survives its text being rewritten`, rewritten.had && rewritten.kept, JSON.stringify(rewritten));

  // A menu grows out of a bubble, so it's a frosted bubble, and there's only one bubble: what's inside it is a shade.
  await page.getByRole("button", { name: /profile menu/ }).click();
  await page.waitForTimeout(600);
  const menu = await page.evaluate(() => {
    const el = [...document.querySelectorAll<HTMLElement>(".glass-thick[data-grow], .glass-thick[popover]")].find((p) => p.offsetWidth)!;
    const c = getComputedStyle(el);
    return {
      film: "soapReady" in el.dataset,
      blur: (c.backdropFilter || c.webkitBackdropFilter || "none").includes("blur"),
      inner: [...el.querySelectorAll<HTMLElement>("[data-soap]")].filter((i) => !i.matches(".switch-pip, .knob-glass")).length,
    };
  });
  check(`${name}: an open menu is a frosted bubble with nothing bubbled inside it`, menu.film && menu.blur && menu.inner === 0, JSON.stringify(menu));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // Toggling Home and Library: every control has its film in every frame, and nothing's left outside the selected tab.
  await page.evaluate(() => {
    const w = window as unknown as { watchBare: (ms: number) => Promise<{ frames: number; bareFrames: number }> };
    w.watchBare = (ms) =>
      new Promise((resolve) => {
        const t0 = performance.now();
        let frames = 0;
        let bareFrames = 0;
        const tick = (now: number) => {
          frames++;
          const bare = [...document.querySelectorAll<HTMLElement>(".glass, .refract, .fill-primary, .lens-frame .lens")].some((el) => {
            if (!el.offsetWidth || getComputedStyle(el).opacity === "0") return false;
            const r = el.getBoundingClientRect();
            return r.bottom > 0 && r.top < innerHeight && !("soapReady" in el.dataset);
          });
          if (bare) bareFrames++;
          if (now - t0 < ms) requestAnimationFrame(tick);
          else resolve({ frames, bareFrames });
        };
        requestAnimationFrame(tick);
      });
  });
  const main = page.getByRole("navigation", { name: "Main" });
  for (const [link, label] of [[/^Library/, "Home to Library"], [/^Home/, "Library to Home"], [/^Library/, "Home to Library again"], [/^Home/, "back Home"]] as const) {
    const watching = page.evaluate(() => (window as unknown as { watchBare: (ms: number) => Promise<{ frames: number; bareFrames: number }> }).watchBare(1200));
    await main.getByRole("link", { name: link }).first().click();
    const frames = await watching;
    check(`${name}: ${label}: every control keeps its film in every frame`, frames.frames > 10 && frames.bareFrames === 0, JSON.stringify(frames));
    await page.mouse.move(10, 10);
    // The bubble jiggles as it lands, which is meant to reach outside its box. Once it has settled, nothing should.
    await page.waitForTimeout(3000);
    const stray = await strayPixels(page);
    // Firefox and WebKit leave 2 pixels; the arc this catches was 2,694.
    check(`${name}: ${label}: nothing's left painted outside the selected tab`, stray <= 8, String(stray));
  }

  // A sweep down Library's list: it's a list, so its rows are plain shades, and nothing stays lit behind the pointer.
  await main.getByRole("link", { name: /^Library/ }).first().click();
  await page.getByRole("navigation", { name: "Library" }).first().waitFor();
  await page.waitForTimeout(800);
  const links = page.getByRole("navigation", { name: "Library" }).getByRole("link");
  for (let i = 0; i < (await links.count()); i++) {
    const b = (await links.nth(i).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 2 });
    await page.waitForTimeout(80);
  }
  const lit = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('nav[aria-label="Library"] .fill-hover > .soap-film')].filter((c) => getComputedStyle(c).opacity !== "0").length,
  );
  check(`${name}: sweeping a list leaves only the row under the pointer lit`, lit <= 1, String(lit));
  await main.getByRole("link", { name: /^Home/ }).first().click();
  await page.waitForTimeout(800);

  // Settings → Bubble glass off brings back classic glass, which only Chrome bends; on brings bubble glass back.
  await page.evaluate(() => (document.documentElement.dataset.glass = "classic"));
  await page.waitForTimeout(1500);
  const classic = await page.evaluate(() => ({
    engineGlass: document.querySelectorAll(".lg, .lg-spec, .lg-mirror").length,
    inline: [...document.querySelectorAll<HTMLElement>(".refract, .glass-thick")].filter((el) => el.style.backdropFilter).length,
    lensed: document.querySelectorAll("[data-lensed]").length,
  }));
  check(`${name}: Bubble glass off leaves no engine glass behind`, classic.engineGlass === 0 && classic.inline === 0, JSON.stringify(classic));
  const classicFilm = await page.evaluate(() => document.querySelectorAll(".soap-film, [data-soap], [data-soap-ready]").length);
  check(`${name}: and no film`, classicFilm === 0, String(classicFilm));
  // The prototype's two glints are the gradient sized 26% by 16%; Krida's own glass has soft gradients of its own.
  const plain = await page.evaluate(() => {
    const lens = document.querySelector<HTMLElement>(".lens-frame > .lens")!;
    const button = document.querySelector<HTMLElement>(".glass.press")!;
    const c = getComputedStyle(button);
    return {
      spring: document.documentElement.hasAttribute("data-spring-press"),
      lensImage: getComputedStyle(lens).backgroundImage,
      buttonImage: c.backgroundImage,
      pressTransition: c.transitionDuration,
      rimToken: getComputedStyle(document.documentElement).getPropertyValue("--bubble-rim"),
    };
  });
  check(`${name}: with it off no older bubble is left: plain press, plain lens, plain glass buttons`, !plain.spring && !plain.lensImage.includes("26% 16%") && !plain.buttonImage.includes("26% 16%") && plain.pressTransition === "0.32s" && plain.rimToken === "", JSON.stringify(plain));
  check(`${name}: and classic glass ${mirror ? "stays frosted" : "bends again, its old way"}`, mirror ? classic.lensed === 0 : classic.lensed > 0, JSON.stringify(classic));
  await page.evaluate(() => (document.documentElement.dataset.glass = "bubble"));
  await page.waitForTimeout(800);
  s = await glassState(page);
  const lensedAfter = await page.evaluate(() => document.querySelectorAll("[data-lensed]").length);
  check(`${name}: Bubble glass on brings it back`, s.bare.length === 0 && lensedAfter === 0, JSON.stringify({ ...s, lensedAfter }));

  await page.evaluate(() => (document.documentElement.dataset.surfaces = "solid"));
  await page.waitForTimeout(300);
  const solidFilm = await page.evaluate(() => document.querySelectorAll(".soap-film, [data-soap]").length);
  check(`${name}: Solid surfaces takes every film away`, solidFilm === 0, String(solidFilm));
  await page.evaluate(() => (document.documentElement.dataset.surfaces = "glass"));
  await page.waitForFunction(() => document.querySelector('nav[aria-label="Main"] > .glass[data-soap-ready]'), null, { timeout: 5000 }).catch(() => {});
  const filmBack = await filmOf(page, 'nav[aria-label="Main"] > .glass');
  check(`${name}: and back on, its film is drawn again`, filmBack.ready && filmBack.rimAlpha > 60, JSON.stringify(filmBack));

  // A press bounces bigger on the library's spring, and leaves nothing inline once it lets go.
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.getByRole("navigation").first().waitFor();
  await page.waitForTimeout(3000);
  const homeItem = page.locator('nav[aria-label="Main"] [data-lens="home"]').first();
  const hb = (await homeItem.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(350);
  const held = await page.evaluate(() => {
    const item = document.querySelector<HTMLElement>('nav[aria-label="Main"] [data-lens="home"]')!;
    const frame = document.querySelector<HTMLElement>('nav[aria-label="Main"] .lens-frame')!;
    return {
      scale: new DOMMatrix(getComputedStyle(item).transform).a,
      glow: Number(item.style.getPropertyValue("--press-glow")),
      bending: "bending" in frame.dataset,
      lens: new DOMMatrix(getComputedStyle(frame.querySelector(".lens")!).transform).a,
      lensScale: getComputedStyle(frame.querySelector(".lens")!).scale,
    };
  });
  check(`${name}: a held button grows on its spring, glowing under the pointer`, held.scale > 1.05 && held.scale < 1.15 && held.glow > 0.5, JSON.stringify(held));
  check(`${name}: a held bar's bubble swells over the labels`, held.bending && parseFloat(held.lensScale) > 1.1, JSON.stringify(held));
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector<HTMLElement>('nav[aria-label="Main"] [data-lens="home"]')!.style.transform === "", null, { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(300);
  const letGo = await page.evaluate(() => {
    const item = document.querySelector<HTMLElement>('nav[aria-label="Main"] [data-lens="home"]')!;
    const frame = document.querySelector<HTMLElement>('nav[aria-label="Main"] .lens-frame')!;
    return { transform: item.style.transform, bending: "bending" in frame.dataset };
  });
  check(`${name}: let go, it leaves nothing inline and the bubble settles`, letGo.transform === "" && !letGo.bending, JSON.stringify(letGo));

  // A menu grows out of the button that opened it, as a shape that widens rather than a picture that stretches.
  await page.getByRole("button", { name: /profile menu/ }).click();
  const growing = await page.waitForFunction(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"][data-grow]');
    return menu?.style.clipPath ? { clip: menu.style.clipPath, transform: getComputedStyle(menu).transform } : null;
  }, null, { polling: "raf", timeout: 3000 }).then((h) => h.jsonValue()).catch(() => null);
  check(`${name}: a menu grows out of its button, without stretching`, !!growing && growing.clip.startsWith("inset(") && growing.transform === "none", JSON.stringify(growing));
  const swell = await page.waitForFunction(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"][data-grow]');
    return parseFloat(menu?.style.scale ?? "") > 1 ? menu!.style.scale : null;
  }, null, { polling: "raf", timeout: 2000 }).then((h) => h.jsonValue()).catch(() => null);
  check(`${name}: and goes a little past its size before settling`, !!swell && parseFloat(swell) < 1.06, String(swell));
  await page.waitForTimeout(1000);
  const grown = await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"][data-grow]')!;
    return { clip: menu.style.clipPath, translate: menu.style.translate, scale: menu.style.scale, width: menu.getBoundingClientRect().width, laid: menu.offsetWidth };
  });
  check(`${name}: and rests at its full size`, grown.clip === "" && grown.translate === "" && grown.scale === "" && Math.abs(grown.width - grown.laid) < 0.5, JSON.stringify(grown));
  // Under the pointer it gives, gently.
  const menuBox = (await page.locator('[role="menu"][data-grow]').boundingBox())!;
  await page.waitForTimeout(2500);
  const menuGives = draws(page, 500);
  await page.waitForTimeout(100);
  await page.mouse.move(menuBox.x + menuBox.width / 2, menuBox.y + menuBox.height / 2, { steps: 5 });
  const gave = await menuGives;
  check(`${name}: and it wobbles under the pointer`, gave > 3, String(gave));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // A switch: one flip for a tap, a drag across, a press on its row, or a key. A drag that comes back flips nothing.
  await page.goto(`${base}/settings/playback`, { waitUntil: "domcontentloaded" });
  const sw = page.getByRole("switch").first();
  await sw.waitFor();
  await sw.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const box = (await sw.boundingBox())!;
  const midY = box.y + box.height / 2;
  const on = () => sw.isChecked();
  const start = await on();
  await page.mouse.click(box.x + box.width / 2, midY);
  await page.waitForTimeout(700);
  check(`${name}: a tap flips a switch once`, (await on()) !== start, String(await on()));
  const side = await on();
  const [from, to] = side ? [box.x + box.width - 16, box.x + 8] : [box.x + 16, box.x + box.width - 8];
  await page.mouse.move(from, midY);
  await page.mouse.down();
  await page.waitForTimeout(250);
  const knobHeld = await page.evaluate(() => {
    const k = document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!;
    const root = k.parentElement!;
    const c = root.querySelector<HTMLCanvasElement>(":scope > .knob-film")!;
    const rim = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.some((_, i, d) => i % 4 === 3 && d[i]! > 60);
    return { film: "knobFilm" in root.dataset, rim, scale: k.style.scale };
  });
  check(`${name}: a held switch's thumb is a drawn bubble that swells over its track`, knobHeld.film && knobHeld.rim && parseFloat(knobHeld.scale) > 1.3, JSON.stringify(knobHeld));
  await page.mouse.move(to, midY, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(700);
  check(`${name}: dragging the knob across flips it once`, (await on()) !== side, String(await on()));
  const afterDrag = await on();
  await page.mouse.move(box.x + box.width / 2, midY);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 3, midY, { steps: 2 });
  await page.mouse.move(box.x + box.width / 2 + 5, midY);
  await page.mouse.move(afterDrag ? box.x + box.width - 8 : box.x + 8, midY, { steps: 3 });
  await page.mouse.up();
  // A press only starts swelling on its next frame, so it has to have begun before asking if it's over.
  await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!.style.scale === "1", null, { timeout: 3000 }).catch(() => {});
  check(`${name}: a drag that ends where it was flips nothing`, (await on()) === afterDrag, String(await on()));
  const rest = await page.evaluate(() => document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!.style.scale);
  check(`${name}: at rest the thumb is back to its size`, Math.abs(parseFloat(rest) - 1) < 0.002, rest);
  await page.mouse.move(10, 10);
  await page.waitForTimeout(2500);
  const switchRest = await draws(page, 800);
  check(`${name}: and draws nothing`, switchRest === 0, String(switchRest));
  await sw.focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(500);
  check(`${name}: a key flips it once`, (await on()) !== afterDrag, String(await on()));
  await page.keyboard.press("Space");
  await page.waitForTimeout(500);

  // A title page gives the page its artwork's colour (ui/artTint.ts): Breaking Bad's yellow, not the neutral rest.
  await page.goto(`${base}/title/series/tt0903747`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await page.waitForTimeout(2500);
  const art = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--art").trim());
  const [, chroma, hue] = /oklch\(\S+ (\S+) (\S+)\)/.exec(art) ?? [];
  check(`${name}: a title page takes its artwork's colour`, Number(chroma) > 0.05 && Number(hue) > 70 && Number(hue) < 120, art);

  // A sheet covers the page, so it's solid, with no film of its own and bubbles on what's inside it.
  await page.getByRole("button", { name: /^(Rate |Your rating)/ }).first().click();
  await page.waitForTimeout(900);
  const sheet = await page.getByRole("dialog").first().evaluate((el) => {
    const c = getComputedStyle(el);
    const probe = document.createElement("canvas").getContext("2d")!;
    probe.fillStyle = c.backgroundColor;
    probe.fillRect(0, 0, 1, 1);
    return {
      alpha: probe.getImageData(0, 0, 1, 1).data[3],
      blur: c.backdropFilter || c.webkitBackdropFilter || "none",
      film: "soap" in (el as HTMLElement).dataset,
      bubbles: el.querySelectorAll("[data-soap-ready]").length,
      close: "soapReady" in (el.querySelector<HTMLElement>('[aria-label="Close"]')?.dataset ?? {}),
      circles: [...el.querySelectorAll<HTMLElement>('[role="radio"]')].filter((r) => r.offsetWidth === r.offsetHeight && parseFloat(getComputedStyle(r).borderRadius) >= r.offsetWidth / 2).length,
      lens: el.querySelectorAll(".lens-frame").length,
    };
  });
  check(`${name}: a sheet is solid, with bubbles only on what's inside it`, sheet.alpha === 255 && sheet.blur === "none" && !sheet.film && sheet.bubbles > 0, JSON.stringify(sheet));
  check(`${name}: its close is a bubble at rest, and the scores are ten circles with no lens flying between them`, sheet.close && sheet.circles === 10 && sheet.lens === 0, JSON.stringify(sheet));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);

  // Over the player's video: Chrome bends it; Firefox and WebKit can't copy a video, so they frost.
  await page.goto(`${base}/title/movie/${film.id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  await page.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 2, null, { timeout: 90_000 });
  await page.mouse.move(700, 700);
  await page.waitForTimeout(600);
  s = await glassState(page);
  check(`${name}: over the video the controls are clear film, with no blur on the picture`, s.inView > 0 && s.bare.length === 0 && s.blurred === 0, JSON.stringify(s));
  const playerFilm = await page.evaluate(async () => {
    const canvas = [...document.querySelectorAll<HTMLCanvasElement>(".refract > .soap-film")].find((c) => c.offsetWidth);
    if (!canvas) return { drawn: false, moved: false };
    const before = canvas.toDataURL();
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { drawn: "soapReady" in canvas.parentElement!.dataset, moved: before !== canvas.toDataURL() };
  });
  check(`${name}: and its film holds still over the picture`, playerFilm.drawn && !playerFilm.moved, JSON.stringify(playerFilm));

  // Krida's pick is a bubble of the title's art, with its facts floating on it.
  await page.mouse.move(700, 690);
  await page.getByRole("button", { name: "Change source" }).click();
  await page.waitForTimeout(1500);
  const pick = await page.getByRole("dialog", { name: "Choose a source" }).locator(".pick-bubble").first().evaluate((el) => ({
    film: "soapReady" in (el as HTMLElement).dataset,
    facts: el.querySelectorAll(".pick-fact[data-soap-ready]").length,
    playing: !!el.querySelector(".playing-bars"),
    closeBubble: "soapReady" in (document.querySelector<HTMLElement>('dialog [aria-label="Close"]')?.dataset ?? {}),
  }));
  check(`${name}: Krida's pick is a bubble with its facts floating on it`, pick.film && pick.facts >= 4 && pick.playing && pick.closeBubble, JSON.stringify(pick));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await page.mouse.move(700, 700);
  await page.waitForTimeout(300);

  // The sliders are ReactDrops': a bubble on a track drawn in its own canvas, with the fill ending at its middle.
  await page.getByRole("button", { name: /^Pause/ }).click();
  await page.waitForTimeout(600);
  const tied = (label: string) =>
    page.evaluate((l) => {
      const root = document.querySelector<HTMLElement>(`[role="slider"][aria-label="${l}"]`)!;
      const knob = root.querySelector<HTMLElement>(".knob-glass")!;
      const fill = knob.parentElement!.querySelector<HTMLElement>(".bg-accent")!;
      const k = knob.getBoundingClientRect();
      return { film: "knobFilm" in root.dataset, off: Math.abs(fill.getBoundingClientRect().right - (k.left + k.width / 2)), knobHeight: knob.offsetHeight, now: Number(root.getAttribute("aria-valuenow")) };
    }, label);
  const seekBox = (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
  await page.mouse.click(seekBox.x + seekBox.width * 0.3, seekBox.y + seekBox.height / 2);
  await page.waitForTimeout(800);
  const seek = await tied("Seek");
  const duration = await page.evaluate(() => document.querySelector("video")!.duration);
  check(`${name}: a click on the seek bar seeks there, the fill tied to the knob`, Math.abs(seek.now - duration * 0.3) < 2 && seek.off < 1 && seek.film, JSON.stringify(seek));
  // A key right after a seek: paused, no later time arrives to bring the knob along, so it has to catch up by itself.
  await page.mouse.click(seekBox.x + seekBox.width * 0.3, seekBox.y + seekBox.height / 2);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(1200);
  const caught = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[role="slider"][aria-label="Seek"]')!;
    const r = root.getBoundingClientRect();
    const k = root.querySelector<HTMLElement>(".knob-glass")!.getBoundingClientRect();
    return { off: Math.abs(k.left + k.width / 2 - (r.left + (r.width * Number(root.getAttribute("aria-valuenow"))) / Number(root.getAttribute("aria-valuemax")))), now: root.getAttribute("aria-valuenow") };
  });
  check(`${name}: a key right after a seek brings the knob with it`, caught.off < 16, JSON.stringify(caught));
  await page.getByRole("button", { name: /^(Mute|Unmute)/ }).first().hover();
  await page.waitForTimeout(400);
  const volume = page.getByRole("slider", { name: "Volume" });
  const volumeBox = (await volume.boundingBox())!;
  check(`${name}: the volume slider opens on hover`, volumeBox.width === 112, JSON.stringify(volumeBox));
  await page.mouse.move(volumeBox.x + volumeBox.width * 0.9, volumeBox.y + volumeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(volumeBox.x + volumeBox.width * 0.5, volumeBox.y + volumeBox.height / 2, { steps: 5 });
  await page.waitForTimeout(350);
  const dragged = await page.evaluate(() => document.querySelector("video")!.volume);
  await page.mouse.up();
  await page.waitForTimeout(500);
  const v = await tied("Volume");
  check(`${name}: dragging the volume knob sets the volume, the fill tied to the knob`, Math.abs(dragged - 0.5) < 0.1 && v.off < 1 && v.film && v.knobHeight === seek.knobHeight, JSON.stringify({ dragged, ...v }));
  await volume.focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(100);
  const keyed = await page.evaluate(() => document.querySelector("video")!.volume);
  check(`${name}: a key moves it one step, and only once`, Math.abs(keyed - (dragged - 0.05)) < 0.001, JSON.stringify({ dragged, keyed }));
  await context.close();

  // Reduced motion: controls still work, nothing swells or bounces.
  // No WebGL 2: no film, and the CSS bubble and the engine's rim stay.
  const noGl = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await noGl.addInitScript(() => {
    localStorage.setItem("krida.glass", "bubble");
    for (const type of [HTMLCanvasElement, OffscreenCanvas]) {
      const real = type.prototype.getContext as (this: unknown, kind: string, options?: unknown) => unknown;
      type.prototype.getContext = function (this: unknown, kind: string, options?: unknown) {
        return kind === "webgl2" ? null : real.call(this, kind, options);
      } as never;
    }
  });
  const flat = await noGl.newPage();
  watch(flat, `${name} without WebGL`);
  await signIn(flat, base, profile);
  await flat.getByRole("navigation").first().waitFor();
  await flat.waitForTimeout(3000);
  const fallback = await flat.evaluate(() => {
    const primary = document.querySelector(".fill-primary");
    const dock = getComputedStyle(document.querySelector('nav[aria-label="Main"] > .glass')!);
    return {
      film: document.querySelectorAll(".soap-film, [data-soap]").length,
      primary: primary ? getComputedStyle(primary).backgroundImage.includes("radial-gradient") : null,
      frost: dock.backdropFilter || dock.webkitBackdropFilter || "none",
    };
  });
  check(`${name}: without WebGL 2 there's no film, and the CSS bubble and the frost stay`, fallback.film === 0 && fallback.primary !== false && fallback.frost.includes("blur"), JSON.stringify(fallback));
  await noGl.close();

  const still = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const stillPage = await still.newPage();
  await signIn(stillPage, base, profile);
  await stillPage.goto(`${base}/settings/playback`, { waitUntil: "domcontentloaded" });
  const stillSwitch = stillPage.getByRole("switch").first();
  await stillSwitch.waitFor();
  await stillSwitch.scrollIntoViewIfNeeded();
  await stillPage.waitForTimeout(800);
  const stillBox = (await stillSwitch.boundingBox())!;
  const before = await stillSwitch.isChecked();
  await stillPage.mouse.move(stillBox.x + stillBox.width / 2, stillBox.y + stillBox.height / 2);
  await stillPage.mouse.down();
  await stillPage.waitForTimeout(250);
  const stillScale = await stillPage.evaluate(() => document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!.style.scale);
  await stillPage.mouse.up();
  await stillPage.waitForTimeout(300);
  check(`${name}: with reduced motion a held knob doesn't swell, and still flips`, stillScale === "1" && (await stillSwitch.isChecked()) !== before, stillScale);
  await stillSwitch.click();
  await stillPage.waitForTimeout(300);
  await stillPage.mouse.move(stillBox.x + 16, stillBox.y + stillBox.height / 2);
  await stillPage.mouse.down();
  await stillPage.mouse.move(stillBox.x + stillBox.width - 8, stillBox.y + stillBox.height / 2, { steps: 3 });
  const stillDragged = await stillPage.evaluate(() => document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!.style.scale);
  await stillPage.mouse.up();
  check(`${name}: and a knob dragged fast doesn't stretch`, stillDragged === "1", stillDragged);
  const stillSheet = await stillPage.evaluate(() => {
    const d = document.createElement("dialog");
    d.dataset.sheet = "";
    d.dataset.shown = "";
    document.body.append(d);
    const duration = getComputedStyle(d).transitionDuration;
    d.remove();
    return duration;
  });
  check(`${name}: and sheets don't get the long spring`, stillSheet !== "0.5s", stillSheet);
  await browser.close();
}
finish();
