import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const readBody = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

/**
 * In dev, /api/* runs the Vercel functions in api/ through Vite, with their keys (TMDB_API_KEY, MDBLIST_API_KEY,
 * AIOSTREAMS_*) from .env.local. Only VITE_ variables reach the browser, so the keys stay here.
 */
function vercelFunctions(): Plugin {
  return {
    name: "krida-vercel-functions",
    configureServer(server) {
      process.env = { ...loadEnv("development", process.cwd(), ""), ...process.env };
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const name = /^\/api\/([a-z-]+)$/.exec(url.pathname)?.[1];
        if (!name || !existsSync(`api/${name}.ts`)) return next();
        try {
          const { default: handler } = await server.ssrLoadModule(`/api/${name}.ts`);
          const headers = new Headers(Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : [])));
          const body = req.method === "POST" ? await readBody(req) : undefined;
          const response: Response = await handler.fetch(new Request(url, { method: req.method, headers, body }));
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vercelFunctions()],
  server: { port: Number(process.env.PORT) || 5173, strictPort: true },
});
