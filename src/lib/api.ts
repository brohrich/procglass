import { hc } from 'hono/client';
import type { InferResponseType } from 'hono/client';
import type { AppType } from '../../server/app.ts';

export const apiClient = hc<AppType>('/');

export type SystemMetrics = InferResponseType<
  typeof apiClient.api.metrics.current.$get,
  200
>;

export type HistoryResponse = InferResponseType<
  typeof apiClient.api.metrics.history.$get,
  200
>;

export type HistoryRange = HistoryResponse['range'];
export type HistorySample = HistoryResponse['samples'][number];

export type StreamStatus = 'connecting' | 'live' | 'reconnecting';

export async function fetchHistory(range: HistoryRange): Promise<HistoryResponse> {
  const response = await apiClient.api.metrics.history.$get({
    query: { range },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

export function subscribeMetricsStream(
  onMetrics: (metrics: SystemMetrics) => void,
  onStatus: (status: StreamStatus) => void,
): () => void {
  onStatus('connecting');
  const source = new EventSource('/api/metrics/stream');

  source.addEventListener('open', () => {
    onStatus('live');
  });

  source.addEventListener('metrics', (event) => {
    if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
      return;
    }
    try {
      const parsed = JSON.parse(event.data) as SystemMetrics;
      onStatus('live');
      onMetrics(parsed);
    } catch {
      // Ignore malformed chunk and wait for next event.
    }
  });

  source.addEventListener('error', () => {
    onStatus('reconnecting');
  });

  return () => {
    source.close();
  };
}
