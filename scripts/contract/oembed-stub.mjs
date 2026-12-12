// oEmbed stand-in for the contract suite; its hit log proves the app only requests URLs built from a validated id.
// Id prefixes pick the status: gone 404, invalid 400, embedoff 403, authz 401, boom 500, slow never answers.
import { createServer } from "node:http";

const port = Number(process.env.OEMBED_STUB_PORT ?? 3131);
let hits = [];

createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://stub");
  if (u.pathname === "/health") return void res.end("ok");
  if (u.pathname === "/__hits") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(hits));
  if (u.pathname === "/__reset") {
    hits = [];
    return void res.end("ok");
  }
  const target = u.searchParams.get("url") ?? "";
  hits.push({ url: target, format: u.searchParams.get("format"), at: Date.now() });
  const id = new URL(target, "http://stub").searchParams.get("v") ?? "";
  if (id.startsWith("slow")) return; // hang: the app's own timeout must fire
  const code = id.startsWith("gone") ? 404 : id.startsWith("invalid") ? 400 : id.startsWith("embedoff") ? 403 : id.startsWith("authz") ? 401 : id.startsWith("boom") ? 500 : 200;
  if (code !== 200) return void res.writeHead(code).end();
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ title: `Fixture Karaoke ${id}`, author_name: "Fixture Channel" }));
}).listen(port);
