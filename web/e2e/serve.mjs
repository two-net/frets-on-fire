// A plain static file server, to show that the finished game needs nothing more.  node e2e/serve.mjs <folder> <port>
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";

const [folder, port] = process.argv.slice(2);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".ttf": "font/ttf", ".ogg": "audio/ogg", ".wasm": "application/wasm", ".txt": "text/plain" };
createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname)).replace(/^[\\/]+/, "") || "index.html";
  const file = join(folder, path);
  const ok = !path.split(sep).includes("..") && statSync(file, { throwIfNoEntry: false })?.isFile();
  response.writeHead(ok ? 200 : 404, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
  if (ok) createReadStream(file).pipe(response); else response.end("Not found");
}).listen(Number(port), "127.0.0.1");
