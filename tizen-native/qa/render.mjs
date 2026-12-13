// Render the actual C# scene layers on a host without Tizen. No browser code ships in the TV package.
import { readFile } from "node:fs/promises";
import { launchBrowser } from "../../scripts/lib/browser.ts";

const root = ".artifacts/native";
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const names = ["profiles","pin","featured","keyboard","continue","discover","search","details","sources","library","episodes","player","seek"];
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : names) {
    const scene = JSON.parse(await readFile(root + "/" + name + ".json", "utf8"));
    async function uri(path) { return "data:image/png;base64," + (await readFile(path)).toString("base64"); }
    const frame = ["seek","player"].includes(name) ? await uri(root + "/frame-21.png") : "";
    for (const s of scene) {
      if (s.Kind === "asset") s.Value = await uri("tizen-native/res/" + s.Value.slice(4) + ".png");
      if (s.Kind === "frame") s.Value = await uri(s.Value);
    }
    await page.setContent("<style>body {margin:0;background:#0a0a0b center/contain no-repeat;overflow:hidden;color:white;font-family:Arial}div,img{position:absolute;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;object-fit:cover}</style>");
    const failures = await page.evaluate(async ({ scene, frame }) => {
      if (frame) document.body.style.backgroundImage = "url(" + frame + ")";
      for (const s of scene) {
        const image = ["poster","logo","asset","backdrop","frame"].includes(s.Kind);
        const el = document.createElement(image ? "img" : "div");
        const multi = s.Size > 0 && s.H > s.Size*2;
        Object.assign(el.style, { left: s.X+"px", top: s.Y+"px", width: s.W+"px", height: s.H+"px",
          fontSize: s.Size+"px", lineHeight: multi ? "1.24" : s.H+"px", opacity: s.Alpha, borderRadius: s.Radius+"px",
          color:s.Ink ? "#0a0a0b" : "white",fontWeight:s.Bold ? "bold" : "normal",
          objectFit: s.Kind === "logo" ? "contain" : s.Kind === "asset" ? "fill" : "cover" });
        if (multi) Object.assign(el.style, {whiteSpace:"normal",display:"-webkit-box",webkitLineClamp:Math.round(s.H/s.Size/1.25),webkitBoxOrient:"vertical"});
        if (s.Kind === "center" || s.Kind === "right") el.style.textAlign = s.Kind;
        if (s.Kind === "box") el.style.background = s.Value === "white" ? "white" : "#0a0a0b";
        else if (image) el.src = s.Value;
        else el.textContent = s.Value;
        document.body.append(el);
      }
      let missing = 0;
      await Promise.all([...document.images].map(img => img.decode().catch(() => { img.remove(); missing++; })));
      return missing;
    }, { scene, frame });
    await page.screenshot({ path: root + "/" + name + ".png" });
    console.log(name, failures, "missing images");
  }
} finally { await browser.close(); }
