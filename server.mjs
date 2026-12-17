import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { checkRateLimit, generateAiGuideResponse } from './ai-guide.mjs';

const port = Number(process.env.PORT || 3000);
const root = join(process.cwd(), 'dist');

async function parseBody(req, limit = 500000) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw new Error('Request payload too large');
  }
  return JSON.parse(raw || '{}');
}

const mimeTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

function json(res, status, data) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization'
  });
  res.end(JSON.stringify(data));
}

// HTTP Server
http.createServer(async (req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  if (req.method === 'GET' && req.url === '/health') {
    return json(res, 200, { ok: true, timestamp: new Date().toISOString() });
  }

  if (req.method === 'POST' && req.url === '/api/ask') {
    const clientIp = req.socket?.remoteAddress || 'unknown';
    if (!checkRateLimit(clientIp, process.env)) {
      return json(res, 429, { error: 'Too many requests. Please wait a moment.' });
    }
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 20000) return json(res, 413, { error: 'Request too large' });
    }

    try {
      const body = JSON.parse(raw || '{}');
      const question = String(body.question || '').trim();
      if (!question) {
        return json(res, 400, { error: 'Question is required' });
      }

      const result = await generateAiGuideResponse({
        question,
        place: body.place,
        placeId: body.placeId,
        tourId: body.tourId,
        currentStop: typeof body.currentStop === 'string' ? body.currentStop : '',
        itinerary: Array.isArray(body.itinerary) ? body.itinerary.slice(0, 30) : [],
        location: body.location && typeof body.location === 'object' ? body.location : null,
        journeyStopIndex: Number.isFinite(body.journeyStopIndex) ? body.journeyStopIndex : null,
        journeyStopCount: Number.isFinite(body.journeyStopCount) ? body.journeyStopCount : null,
        history: Array.isArray(body.history) ? body.history : [],
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
        language: body.language || 'en',
        knowledgeContext: body.knowledgeContext || ''
      }, process.env);

      return json(res, 200, result);
    } catch (err) {
      console.error('API Error in /api/ask:', err);
      return json(res, 500, { error: 'Failed to process AI question.' });
    }
  }

  // ---------------------------------------------------------------------------
  // PHASE 1C: DEPRECATED MOCK ENDPOINTS (Bypassed by official Firebase SDK)
  // ---------------------------------------------------------------------------
  if (req.url.startsWith('/api/auth/driver-') || req.url.startsWith('/api/tours/')) {
    return json(res, 410, {
      ok: false,
      error: 'Endpoint Removed',
      message: 'Mock server persistence has been decommissioned. Phase 1C connects directly to Firebase Auth and Cloud Firestore via the official Firebase Web SDK.'
    });
  }

  // Static File Serving
  if (req.method === 'GET') {
    try {
      const urlPath = req.url.split('?')[0];
      let filePath = normalize(join(root, urlPath === '/' ? 'index.html' : urlPath));
      if (!filePath.startsWith(root)) {
        return json(res, 403, { error: 'Forbidden' });
      }

      try {
        const fileStat = await stat(filePath);
        if (fileStat.isDirectory()) {
          filePath = join(filePath, 'index.html');
        }
      } catch {
        // Fallback for SPA routing
        filePath = join(root, 'index.html');
      }

      const content = await readFile(filePath);
      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
      return res.end(content);
    } catch {
      try {
        const fallback = await readFile(join(root, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(fallback);
      } catch {
        return json(res, 404, { error: 'Not found. Please build the frontend first.' });
      }
    }
  }

  json(res, 404, { error: 'Not found' });
}).listen(port, '0.0.0.0', function () {
  console.log(`🇲🇾 Malaysia AI Interactive Guide running on port ${this.address().port}`);
});
