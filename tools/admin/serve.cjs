// Tiny zero-dependency static server for the local admin panel.
// Usage: node tools/admin/serve.cjs [port]
// Serves the repository root so ../../words.js and ../../js/*.js resolve.
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Math.max(1, Math.floor(Number(process.argv[2]) || 4173));
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const server = http.createServer(function (req, res) {
  try {
    const url = new URL(req.url, 'http://' + HOST + ':' + PORT);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') {
      res.writeHead(302, { Location: '/tools/admin/index.html' });
      res.end();
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(ROOT, '.' + rel);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('forbidden');
      return;
    }
    let stat;
    try { stat = fs.statSync(file); } catch (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    if (stat.isDirectory()) {
      res.writeHead(302, { Location: url.pathname + '/' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store'
    });
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('server error');
  }
});

server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.error('Port ' + PORT + ' is already in use. Try: node tools/admin/serve.cjs ' + (PORT + 1));
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, function () {
  console.log('Charkhvazheh Admin Panel is ready (100% local, offline):');
  console.log('  http://' + HOST + ':' + PORT + '/tools/admin/index.html');
  console.log('Press Ctrl+C to stop.');
});
