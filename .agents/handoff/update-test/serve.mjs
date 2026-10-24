// Serves a latest.json announcing `version` from the folder named after it, as GitHub would, and logs each request.
import { createServer } from "node:http";
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
const [version, port] = [process.argv[2], Number(process.argv[3] ?? 9450)];
const dir = resolve(import.meta.dirname, version);
const exe = readdirSync(dir).find((f) => f.endsWith("-setup.exe"));
const manifest = {
  version, notes: "test", pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature: readFileSync(resolve(dir, `${exe}.sig`), "utf8"), url: `http://127.0.0.1:${port}/${encodeURIComponent(exe)}` } },
};
createServer((req, res) => {
  console.log(new Date().toISOString(), req.method, req.url);
  if (req.url === "/latest.json") return res.end(JSON.stringify(manifest));
  if (decodeURIComponent(req.url.slice(1)) === exe) {
    res.writeHead(200, { "content-length": statSync(resolve(dir, exe)).size });
    return createReadStream(resolve(dir, exe)).pipe(res);
  }
  res.writeHead(404).end();
}).listen(port, "127.0.0.1", () => console.log(`serving ${version} on ${port}`));
