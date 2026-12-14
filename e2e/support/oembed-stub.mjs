// Stand-in for YouTube's oEmbed endpoint and Cloudflare's Turnstile siteverify, so e2e never touches the network.
// oEmbed ids starting with "gone" are removed videos.
import { createServer } from "node:http";

const port = Number(process.env.OEMBED_STUB_PORT ?? 3111);

createServer((req, res) => {
  const target = new URL(req.url ?? "/", "http://stub").searchParams.get("url") ?? "";
  const id = new URL(target, "http://stub").searchParams.get("v") ?? "";
  if (req.url === "/health") return void res.end("ok");
  if (req.url === "/siteverify") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ success: true }));
  if (id.startsWith("gone")) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": "application/json" });
  const title = id.startsWith("long") ? "m".repeat(60) : `Fixture Karaoke ${id}`; // an unbroken title must not widen the page
  res.end(JSON.stringify({ title, author_name: "Fixture Channel" }));
}).listen(port);
