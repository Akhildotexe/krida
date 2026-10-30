// Bubble glass (ui/glass/bubble.ts, ui/glass/engine.js) in Chrome, Firefox and WebKit:
// - every `refract` control on Home is glass and stays glass when React rewrites its classes (a row's arrows on hover);
// - Chrome bends the backdrop; Firefox and WebKit bend a copy of the page that lines up within a pixel (also with a row
//   scrolled sideways and with the dock's search open beside the dock) and holds no video, iframes, ids or form names;
// - glass that changes shape (the dock's search widening) holds its frost and sliced rim, never flashing;
// - menus are bubble glass; hidden glass holds no copy, even after a sheet closes;
// - Solid surfaces and an open sheet turn it off and back on without leaving a filter behind;
// - Bubble glass off brings back Krida from before any bubble work: classic glass (bending in Chrome only), a plain press,
//   a solid switch knob, no bubble in the bar's lens and no shine on glass buttons; on brings bubble glass back;
// - a title page gives the page its artwork's colour;
// - over the player's video Chrome bends while Firefox and WebKit frost;
// - the library's controls and motion: a press bounces on a spring and lets go clean, a menu grows out of its button, a
//   held bar's lens is real glass, a switch flips once by tap, drag, row or key, sliders follow pointer and keys with the
//   fill tied to the knob's middle, and reduced motion holds all of it still.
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
      // Glass nobody can see that holds a copy of the page anyway.
      hiddenCopies: live.filter((el) => el.offsetWidth === 0 && el.querySelector(":scope > .lg-mirror .lg-clone")).length,
    };
  });

/** Every copy of the page inside glass: how far it sits from the real page, and anything it must not hold. */
const copies = (page: Page) =>
  page.evaluate(() => {
    const out: { off: number; media: number; named: number; scroll: number }[] = [];
    // Elements scrolled differently in the copy than on the page (a row scrolled sideways), stopping at glass.
    const scrollMismatches = (a: Element, b: Element | undefined): number => {
      if (!b || a.nodeName !== b.nodeName) return 0;
      let n = Math.abs(a.scrollLeft - b.scrollLeft) > 1 || Math.abs(a.scrollTop - b.scrollTop) > 1 ? 1 : 0;
      if (a.classList.contains("lg")) return n;
      for (let i = 0; i < a.children.length; i++) n += scrollMismatches(a.children[i]!, b.children[i]);
      return n;
    };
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
        scroll: [...scene.children].reduce((n, child, i) => n + scrollMismatches(child, clone.children[i]), 0),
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Bubble glass is the default; saying so keeps the run independent of it.
  await context.addInitScript(() => localStorage.setItem("krida.glass", "bubble"));
  const page = await context.newPage();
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
  // Scrolling the row sideways: the copies must scroll with it, or the glass bends posters that aren't there.
  await row.getByRole("button", { name: "Scroll forward" }).click();
  await page.waitForTimeout(900);

  if (mirror) {
    // Scrolling moves the page under the dock; give the copies a frame to follow.
    await page.mouse.move(10, 10);
    await page.waitForTimeout(400);
    const c = await copies(page);
    check(`${name}: glass on Home holds copies of the page`, c.length > 0, `${c.length} copies`);
    check(`${name}: every copy lines up with the page within 1px`, c.every((x) => x.off <= 1), JSON.stringify(c.map((x) => +x.off.toFixed(2))));
    check(`${name}: no copy holds video, audio, iframes, ids or form names`, c.every((x) => x.media === 0 && x.named === 0), JSON.stringify(c));
    check(`${name}: a row scrolled sideways is scrolled the same in every copy`, c.every((x) => x.scroll === 0), JSON.stringify(c.map((x) => x.scroll)));
    // The dock's search widens and slides the dock aside without resizing it: its copy must follow.
    await page.keyboard.press("/");
    await page.waitForTimeout(900);
    const moved = await copies(page);
    check(`${name}: with the dock's search open, every copy still lines up within 1px`, moved.length > 0 && moved.every((x) => x.off <= 1), JSON.stringify(moved.map((x) => +x.off.toFixed(2))));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  }

  // The dock's search widens from a round button into a field. The glass must not flash while it changes shape: its
  // frost holds throughout (the same blur in every value it passes through, ending bent), and its rim is sliced.
  await page.evaluate(() => {
    const glass = document.querySelectorAll<HTMLElement>('nav[aria-label="Main"] > .glass')[1]!;
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const read = () => {
      const fx = glass.querySelector<HTMLElement>(":scope > .lg-mirror > .lg-mirror-fx");
      seen.push(fx ? fx.style.filter : glass.style.backdropFilter);
    };
    read();
    new MutationObserver(read).observe(glass, { subtree: true, attributes: true, attributeFilter: ["style"] });
  });
  await page.keyboard.press("/");
  await page.waitForTimeout(1200);
  const widening = await page.evaluate(() => {
    const glass = document.querySelectorAll<HTMLElement>('nav[aria-label="Main"] > .glass')[1]!;
    const seen = (window as unknown as { seen: string[] }).seen;
    return {
      frostChanged: seen.filter((v) => !v.includes("blur(6px)")).length,
      changes: seen.length,
      endsBent: seen.at(-1)!.includes("url("),
      rim: glass.querySelector<HTMLElement>(":scope > .lg-spec")!.style.borderImageSource.startsWith("url("),
    };
  });
  check(`${name}: a widening search holds its frost, ends bent and keeps its sliced rim`, widening.frostChanged === 0 && widening.endsBent && widening.rim, JSON.stringify(widening));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // The role surfaces are bubbles in every engine (Firefox once kept the old flat fills: their media query was false).
  const roles = await page.evaluate(() => {
    const primary = document.querySelector(".fill-primary");
    return { primary: primary ? getComputedStyle(primary).backgroundImage.includes("radial-gradient") : null };
  });
  check(`${name}: the primary button is a bubble`, roles.primary === true, JSON.stringify(roles));

  // Menus and sheets are bubble glass too.
  await page.getByRole("button", { name: /profile menu/ }).click();
  await page.waitForTimeout(600);
  const panel = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".glass-thick")].filter((el) => el.offsetWidth && !el.closest(".lg-clone")).map((el) => el.dataset.lgMode ?? "none"));
  check(`${name}: an open menu is bubble glass`, panel.length > 0 && panel.every((m) => m !== "none"), panel.join(","));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // Settings → Bubble glass off brings back classic glass, which only Chrome bends; on brings bubble glass back.
  await page.evaluate(() => (document.documentElement.dataset.glass = "classic"));
  await page.waitForTimeout(1500);
  const classic = await page.evaluate(() => ({
    engineGlass: document.querySelectorAll(".lg, .lg-spec, .lg-mirror").length,
    inline: [...document.querySelectorAll<HTMLElement>(".refract, .glass-thick")].filter((el) => el.style.backdropFilter).length,
    lensed: document.querySelectorAll("[data-lensed]").length,
  }));
  check(`${name}: Bubble glass off leaves no engine glass behind`, classic.engineGlass === 0 && classic.inline === 0, JSON.stringify(classic));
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
  check(`${name}: Bubble glass on brings it back`, s.notGlass.length === 0 && lensedAfter === 0, JSON.stringify({ ...s, lensedAfter }));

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
  check(`${name}: glass nobody can see holds no copy of the page`, s.hiddenCopies === 0, JSON.stringify(s));

  // A press bounces bigger on the library's spring, and leaves nothing inline once it lets go.
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.getByRole("navigation").first().waitFor();
  await page.waitForTimeout(3000);
  const homeItem = page.locator('nav[aria-label="Main"] [data-lens="home"]:not(.lg-clone *)').first();
  const hb = (await homeItem.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(350);
  const held = await page.evaluate(() => {
    const item = document.querySelector<HTMLElement>('nav[aria-label="Main"] [data-lens="home"]:not(.lg-clone *)')!;
    const frame = document.querySelector<HTMLElement>('nav[aria-label="Main"] .lens-frame:not(.lg-clone *)')!;
    const bend = frame.querySelector<HTMLElement>(".lens-bend")!;
    return {
      scale: new DOMMatrix(getComputedStyle(item).transform).a,
      glow: Number(item.style.getPropertyValue("--press-glow")),
      bending: "bending" in frame.dataset,
      bendSuspended: "lgSuspended" in bend.dataset,
      bendMode: bend.dataset.lgMode,
      bendOpacity: Number(getComputedStyle(bend).opacity),
    };
  });
  check(`${name}: a held button grows on its spring, glowing under the pointer`, held.scale > 1.05 && held.scale < 1.15 && held.glow > 0.5, JSON.stringify(held));
  check(`${name}: a held bar's lens is real glass over the labels`, held.bending && !held.bendSuspended && held.bendMode === (mirror ? "mirror" : "backdrop") && held.bendOpacity > 0.9, JSON.stringify(held));
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector<HTMLElement>('nav[aria-label="Main"] [data-lens="home"]:not(.lg-clone *)')!.style.transform === "", null, { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(300);
  const letGo = await page.evaluate(() => {
    const item = document.querySelector<HTMLElement>('nav[aria-label="Main"] [data-lens="home"]:not(.lg-clone *)')!;
    const bend = document.querySelector<HTMLElement>('nav[aria-label="Main"] .lens-bend:not(.lg-clone *)')!;
    return { transform: item.style.transform, bendSuspended: "lgSuspended" in bend.dataset, bending: "bending" in bend.parentElement!.parentElement!.dataset };
  });
  check(`${name}: let go, it leaves nothing inline and the lens stops bending`, letGo.transform === "" && letGo.bendSuspended && !letGo.bending, JSON.stringify(letGo));

  // A menu grows out of the button that opened it, playing as an animation that ends clean.
  await page.getByRole("button", { name: /profile menu/ }).click();
  await page.waitForTimeout(40);
  const growing = await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"][data-grow]')!;
    const a = menu.getAnimations().find((x) => (x.effect as KeyframeEffect).getKeyframes().some((k) => k.transformOrigin));
    const first = a && (a.effect as KeyframeEffect).getKeyframes()[0];
    return { running: !!a, firstScale: first ? new DOMMatrix(String(first.transform)).a : null, origin: first?.transformOrigin ?? null };
  });
  check(`${name}: a menu grows out of its button`, growing.running && growing.firstScale! < 0.5, JSON.stringify(growing));
  await page.waitForTimeout(1000);
  const grown = await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"][data-grow]')!;
    return { animations: menu.getAnimations().filter((x) => x.playState === "running").length, width: menu.getBoundingClientRect().width, laid: menu.offsetWidth };
  });
  check(`${name}: and rests at its full size`, grown.animations === 0 && Math.abs(grown.width - grown.laid) < 0.5, JSON.stringify(grown));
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
    return { mode: k.dataset.lgMode, suspended: "lgSuspended" in k.dataset, face: Number(k.querySelector<HTMLElement>(".knob-face")!.style.opacity), scale: k.style.scale };
  });
  check(`${name}: a held knob turns from a white face into a lens`, knobHeld.mode === (mirror ? "mirror" : "backdrop") && !knobHeld.suspended && knobHeld.face < 0.1 && parseFloat(knobHeld.scale) > 1.3, JSON.stringify(knobHeld));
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
  await page.waitForFunction(() => "lgSuspended" in document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!.dataset, null, { timeout: 3000 }).catch(() => {});
  check(`${name}: a drag that ends where it was flips nothing`, (await on()) === afterDrag, String(await on()));
  const rest = await page.evaluate(() => {
    const k = document.querySelector<HTMLElement>("input[role=switch] ~ .knob-glass")!;
    return { suspended: "lgSuspended" in k.dataset, scale: k.style.scale, face: k.querySelector<HTMLElement>(".knob-face")!.style.opacity };
  });
  check(`${name}: at rest the knob is its face again, not bending`, rest.suspended && rest.scale === "1" && rest.face === "1", JSON.stringify(rest));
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

  // Over the player's video: Chrome bends it; Firefox and WebKit can't copy a video, so they frost.
  await page.goto(`${base}/title/movie/${film.id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  await page.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 2, null, { timeout: 90_000 });
  await page.mouse.move(700, 700);
  await page.waitForTimeout(600);
  s = await glassState(page);
  check(`${name}: over the video the glass ${mirror ? "frosts" : "bends the picture"}`, s.refract > 0 && s.modes.join() === (mirror ? "frost" : "backdrop"), JSON.stringify(s));

  // The sliders are the library's: the knob is a lens on its own track, with the fill ending at the knob's middle.
  await page.getByRole("button", { name: /^Pause/ }).click();
  await page.waitForTimeout(600);
  const tied = (label: string) =>
    page.evaluate((l) => {
      const root = document.querySelector<HTMLElement>(`[role="slider"][aria-label="${l}"]`)!;
      const knob = root.querySelector<HTMLElement>(".knob-glass")!;
      const fill = knob.parentElement!.querySelector<HTMLElement>(".bg-accent")!;
      const k = knob.getBoundingClientRect();
      return { mode: knob.dataset.lgMode, off: Math.abs(fill.getBoundingClientRect().right - (k.left + k.width / 2)), knobHeight: knob.offsetHeight, now: Number(root.getAttribute("aria-valuenow")) };
    }, label);
  const seekBox = (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
  await page.mouse.click(seekBox.x + seekBox.width * 0.3, seekBox.y + seekBox.height / 2);
  await page.waitForTimeout(800);
  const seek = await tied("Seek");
  const duration = await page.evaluate(() => document.querySelector("video")!.duration);
  check(`${name}: a click on the seek bar seeks there, the fill tied to the knob`, Math.abs(seek.now - duration * 0.3) < 2 && seek.off < 1 && seek.mode !== "none", JSON.stringify(seek));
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
  check(`${name}: dragging the volume knob sets the volume, the fill tied to the knob`, Math.abs(dragged - 0.5) < 0.1 && v.off < 1 && v.knobHeight === seek.knobHeight, JSON.stringify({ dragged, ...v }));
  await volume.focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(100);
  const keyed = await page.evaluate(() => document.querySelector("video")!.volume);
  check(`${name}: a key moves it one step, and only once`, Math.abs(keyed - (dragged - 0.05)) < 0.001, JSON.stringify({ dragged, keyed }));
  await context.close();

  // Reduced motion: controls still work, nothing swells or bounces.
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
