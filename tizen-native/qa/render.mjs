// Inspect layout on hosts without the Tizen window manager. The app itself uses NUI.
import { readFile } from "node:fs/promises";
import { launchBrowser } from "../../scripts/lib/browser.ts";

const root = ".artifacts/native";
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  for (const name of ["profiles", "keyboard", "continue", "discover", "search", "details", "sources", "library", "episodes", "seek"]) {
    const scene = JSON.parse(await readFile(root + "/" + name + ".json", "utf8"));
    const stamp = scene[0].Kind === "box" ? scene[1].Value.split(" ")[0].split(":").reduce((n, v) => n * 60 + Number(v), 0) : 0;
    const frame = name === "seek" ? (await readFile(root + "/frame-" + stamp + ".png")).toString("base64") : "";
    await page.setContent("<style>body {margin:0;background:black center/contain no-repeat;overflow:hidden;color:white;font-family:Arial}div,img{position:absolute;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;object-fit:cover}</style>");
    await page.evaluate(async ({ scene, frame }) => {
      if (frame) document.body.style.backgroundImage = "url(data:image/png;base64," + frame + ")";
      for (const s of scene) {
        const el = document.createElement(s.Kind === "poster" ? "img" : "div");
        Object.assign(el.style, { left: s.X+"px", top: s.Y+"px", width: s.W+"px", height: s.H+"px",
          fontSize: s.Size+"px", lineHeight: s.H+"px", opacity: s.Alpha });
        if (s.Kind === "center") el.style.textAlign = "center";
        if (s.Kind === "box") el.style.background = s.Value === "white" ? "white" : "#0a0a0b";
        else if (s.Kind === "poster" && s.Value) el.src = s.Value;
        else el.textContent = s.Value;
        document.body.append(el);
      }
      await Promise.all([...document.images].map(img => img.decode().catch(() => img.remove())));
    }, { scene, frame });
    await page.screenshot({ path: root + "/" + name + ".png" });
  }
} finally {
  await browser.close();
}
