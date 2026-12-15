import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { app as apiApp } from './app.ts';
import {
  closeDatabase,
  insertSample,
  pruneOldSamples,
  SAMPLE_INTERVAL_MS,
} from './db.ts';
import { collectMetrics } from './metrics.ts';

const isProduction = process.env.NODE_ENV === 'production';
const host = process.env.HOST ?? (isProduction ? '0.0.0.0' : '127.0.0.1');
const port = Number(process.env.PORT ?? 3001);

const serverApp = new Hono();
serverApp.route('/', apiApp);

if (isProduction && existsSync('./dist/client/index.html')) {
  serverApp.use('/*', serveStatic({ root: './dist/client' }));
  serverApp.get('*', serveStatic({ path: './dist/client/index.html' }));
}

let samplingInFlight = false;

async function recordMetricsSample(): Promise<void> {
  if (samplingInFlight) return;
  samplingInFlight = true;
  try {
    const snapshot = await collectMetrics();
    insertSample(snapshot);
    pruneOldSamples(snapshot.recordedAt);
  } catch (err) {
    console.error('Failed to record metric sample:', err);
  } finally {
    samplingInFlight = false;
  }
}

void recordMetricsSample();
const samplerTimer = setInterval(() => {
  void recordMetricsSample();
}, SAMPLE_INTERVAL_MS);

const server = serve(
  {
    fetch: serverApp.fetch,
    hostname: host,
    port,
  },
  (info) => {
    console.log(
      `procglass server listening on http://${info.address}:${info.port}`,
    );
  },
);

function shutdown(): void {
  clearInterval(samplerTimer);
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
  // Drop open SSE streams immediately so restarts don't hang on keep-alive connections.
  if ('closeAllConnections' in server) {
    server.closeAllConnections();
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
