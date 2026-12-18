import os from 'node:os';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { getHistory, isHistoryRange } from './db.ts';
import { collectMetrics } from './metrics.ts';

const SSE_INTERVAL_MS = 2_000;

const api = new Hono()
  .basePath('/api')
  .get('/health', (c) => {
    return c.json({
      status: 'ok' as const,
      hostname: os.hostname(),
      nodeVersion: process.version,
      timestamp: new Date().toISOString(),
    });
  })
  .get('/metrics/current', async (c) => {
    const metrics = await collectMetrics();
    return c.json(metrics, 200);
  })
  .get('/metrics/history', (c) => {
    const rawRange = c.req.query('range') ?? '5m';
    if (!isHistoryRange(rawRange)) {
      return c.json(
        {
          error:
            'Invalid range. Expected one of: 5m, 1h, 6h, 24h, 7d, 30d, 60d, 90d.',
        },
        400,
      );
    }
    return c.json(getHistory(rawRange), 200);
  })
  .get('/metrics/stream', (c) => {
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (stream) => {
      let eventId = 0;

      stream.onAbort(() => {
        // Loop exits automatically once stream.aborted becomes true.
      });

      while (!stream.aborted) {
        const snapshot = await collectMetrics();
        eventId += 1;

        await stream.writeSSE({
          event: 'metrics',
          id: String(eventId),
          data: JSON.stringify(snapshot),
        });

        await stream.sleep(SSE_INTERVAL_MS);
      }
    });
  });

export const app = new Hono().route('/', api);

export type AppType = typeof api;
