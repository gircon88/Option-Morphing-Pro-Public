import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { startSession, stopSession, getStatus } from './sessionManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const DIST_DIR = path.join(__dirname, 'dist');

app.use(express.json());

const proxyCache = new Map();
const CACHE_TTL = 10000; // 10s cache for high frequency requests

const U_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
];

console.log(`[System] Server starting on port ${PORT}`);

app.get('/proxy', async (req, res) => {
    const targetUrl = req.query.url;
    if (!targetUrl) return res.status(400).send("Missing url param");

    const cached = proxyCache.get(targetUrl);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL)) {
        res.setHeader("Content-Type", cached.contentType);
        res.setHeader("X-Cache", "HIT");
        return res.send(cached.data);
    }

    try {
        const isCboe = targetUrl.includes('cboe.com');
        const isYahoo = targetUrl.includes('yahoo.com');

        const headers = {
            'User-Agent': U_AGENTS[Math.floor(Math.random() * U_AGENTS.length)],
            'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            'Cache-Control': 'no-cache'
        };

        if (isCboe) {
            Object.assign(headers, {
                'Referer': 'https://www.cboe.com/',
                'Origin': 'https://www.cboe.com'
            });
        }

        if (isYahoo) {
            Object.assign(headers, {
                'Referer': 'https://finance.yahoo.com/',
                'Origin': 'https://finance.yahoo.com'
            });
        }

        const response = await fetch(targetUrl, { headers });
        const data = await response.text();
        const contentType = response.headers.get("content-type") || "application/json";

        if (!response.ok) {
            console.error(`[Proxy] Error ${response.status} for ${targetUrl}`);
            return res.status(response.status).send(data);
        }

        proxyCache.set(targetUrl, {
            data,
            contentType,
            timestamp: Date.now()
        });

        res.setHeader("Content-Type", contentType);
        res.send(data);
    } catch (e) {
        console.error(`[Proxy] Fatal error:`, e.message);
        res.status(500).send(e.message);
    }
});

app.post('/ibkr/session/start', async (req, res) => {
  try {
    const { username, password, pin, mode } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password required" });
    }
    startSession({ username, password, pin, mode }).catch(err => {
        console.error("Async session start failed:", err);
    });
    res.json({ status: "starting" });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/ibkr/session/stop', async (req, res) => {
  await stopSession();
  res.json({ status: "stopped" });
});

app.get('/ibkr/session/status', (req, res) => {
  res.json(getStatus());
});

app.use('/v1/api', (req, res, next) => {
    const status = getStatus();
    if (!status.gatewayIp) {
        return res.status(503).json({ error: "IBKR Gateway IP not yet available", code: "NO_IP" });
    }
    next();
}, createProxyMiddleware({
    router: () => {
        const status = getStatus();
        // Use HTTP instead of HTTPS since we disabled SSL in the Gateway container
        if (status.gatewayIp) {
            return `http://${status.gatewayIp}:5001`;
        }
        return 'http://127.0.0.1:5001';
    },
    changeOrigin: true,
    secure: false,
    onProxyRes: (proxyRes, req, res) => {
        if (proxyRes.statusCode >= 400) {
            console.warn(`[Proxy-IBKR] ${req.method} ${req.url} -> ${proxyRes.statusCode}`);
        }
    },
    onError: (err, req, res) => {
        console.error("[Proxy-IBKR] Connection Error:", err.message);
        res.status(502).json({ error: "Failed to connect to IBKR Gateway container", details: err.message });
    }
}));

app.get('/health', (req, res) => {
    res.json({ 
        status: 'UP', 
        timestamp: new Date(),
        session: getStatus()
    });
});

if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
}

app.get('*', (req, res) => {
  const indexPath = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);
  } else {
      res.status(500).send("Build missing");
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[System] Ready on port ${PORT}`);
});