import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createGameServer } from './server/gameServer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const publicDir = path.join(__dirname, 'public');

// Configure reverse proxy trust only when deployed behind one (e.g. Render/Railway/Nginx)
if (process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1);
}

app.disable('x-powered-by');

// Security headers (frame-friendly for AI Studio preview)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Strict CORS allowlist for cross-origin mobile/desktop clients (never wildcard * on authenticated APIs)
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  next();
});

const httpServer = http.createServer(app);
const gameServer = createGameServer(httpServer);

app.use('/api', gameServer.router);
app.use(express.static(publicDir, { index: 'index.html' }));

app.use((_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

httpServer.listen(PORT, HOST, () => {
  console.log(`Checkers Royale 2.0 server running at http://${HOST}:${PORT}`);
});
