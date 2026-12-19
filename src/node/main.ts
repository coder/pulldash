import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import api from "@/api/api";
import { relative, resolve } from "path";
import { Hono } from "hono";
import { readFileSync } from "fs";

const app = new Hono();

const distDir = resolve(__dirname, "..", "..", "dist", "browser");
const staticRoot = relative(process.cwd(), distDir) || ".";
const port = Number(process.env.PULLDASH_PORT || process.env.PORT || 3002);
const hostname = process.env.PULLDASH_HOST || process.env.HOST || "127.0.0.1";

console.log("distDir", distDir);

// API routes first
app.route("/", api);

// Static files (serveStatic resolves root relative to cwd)
app.use("/*", serveStatic({ root: staticRoot }));

// SPA fallback - serve index.html for client-side routing
app.get("*", (c) => {
  if (c.req.path === "/favicon.ico") {
    return c.body(null, 404);
  }
  const indexPath = resolve(distDir, "index.html");
  const html = readFileSync(indexPath, "utf-8");
  return c.html(html.replaceAll("./", "/"));
});

serve(
  {
    fetch: app.fetch,
    hostname,
    port,
  },
  (address) => {
    console.log(
      `🚀 pulldash running at http://${address.address}:${address.port}`
    );
  }
);
