#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";

export const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".wasm": "application/wasm",
  ".ktx2": "image/ktx2",
};

export function startProjectStaticServer(projectRoot, port = 0) {
  const rootAbs = path.resolve(projectRoot);
  const threeAddonsAbs = path.resolve(rootAbs, "node_modules", "three", "examples", "jsm");

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(reqUrl.pathname);

    let filePath;
    if (pathname.startsWith("/vendor/three-addons/")) {
      const relAddon = pathname.slice("/vendor/three-addons/".length);
      filePath = path.resolve(threeAddonsAbs, relAddon);
      if (!filePath.startsWith(threeAddonsAbs)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
    } else {
      const normalized = pathname === "/" ? "/lab/preview.html" : pathname;
      filePath = path.resolve(rootAbs, "." + normalized);
      if (!filePath.startsWith(rootAbs)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end(`Not found: ${pathname}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isCli) {
  const { values } = parseArgs({
    options: {
      port: { type: "string", default: "4173" },
      episode: { type: "string", default: "episodes/ep00_teste" },
    },
  });

  const port = Number(values.port) || 4173;
  const projectRoot = process.cwd();
  startProjectStaticServer(projectRoot, port).then((server) => {
    const addr = server.address();
    console.log(`Preview Lab rodando em:`);
    console.log(`http://127.0.0.1:${addr.port}/lab/preview.html?episode=${values.episode}`);
    console.log(`Pressione Ctrl+C para encerrar.`);
  });
}