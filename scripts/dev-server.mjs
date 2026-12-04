#!/usr/bin/env node
// Local full-stack dev server for dwaynejohnsonofficial.com
// Serves static pages (honoring vercel.json rewrites) AND executes all /api/**/*.js serverless functions locally.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8765);

// Load .env.local / .env into process.env without overriding already-set vars
for (const envName of ['.env.local', '.env']) {
  const p = path.join(ROOT, envName);
  if (!fs.existsSync(p)) continue;
  for (const rawLine of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k && !(k in process.env)) process.env[k] = v;
  }
}

const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const rewrites = new Map((vercelCfg.rewrites || []).map(r => [r.source, r.destination]));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4'
};

function enhanceRes(res) {
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = data => {
    if (typeof data === 'object' && !Buffer.isBuffer(data)) return res.json(data);
    res.end(data);
    return res;
  };
  return res;
}

function readBody(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  // 1. Serverless API routing (/api/*)
  if (pathname.startsWith('/api/')) {
    const rel = pathname.replace(/^\/+/, '');
    if (rel.includes('..') || rel.includes('/_lib/')) {
      res.statusCode = 403;
      return res.end('Forbidden');
    }
    const apiFile = path.join(ROOT, `${rel}.js`);
    if (!fs.existsSync(apiFile)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: false, error: `API route not found: ${pathname}` }));
    }
    try {
      const raw = await readBody(req);
      if (raw && (req.headers['content-type'] || '').includes('application/json')) {
        try { req.body = JSON.parse(raw); } catch { req.body = raw; }
      } else {
        req.body = raw;
      }
      const mod = await import(`${pathToFileURL(apiFile).href}?t=${fs.statSync(apiFile).mtimeMs}`);
      const handler = mod.default;
      enhanceRes(res);
      await handler(req, res);
    } catch (err) {
      console.error(`[dev-server] Error in ${pathname}:`, err);
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Internal server error' }));
      }
    }
    return;
  }

  // 2. Static file serving with vercel.json rewrites
  let targetPath = rewrites.get(pathname) || pathname;
  if (targetPath === '/') targetPath = '/index.html';
  const cleanRel = decodeURIComponent(targetPath).replace(/^\/+/, '');
  if (cleanRel.includes('..')) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }
  let filePath = path.join(ROOT, cleanRel);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    const notFound = path.join(ROOT, '404.html');
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'Not Found');
  }

  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  if (pathname.startsWith('/admin')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'no-store');
  }
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Dev server running at http://localhost:${PORT}`);
  console.log(`  Public site:     http://localhost:${PORT}/`);
  console.log(`  Admin dashboard: http://localhost:${PORT}/admin`);
});
