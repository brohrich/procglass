import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SystemMetrics } from './metrics.ts';

export type HistoryRange =
  | '5m'
  | '1h'
  | '6h'
  | '24h'
  | '7d'
  | '30d'
  | '60d'
  | '90d';

const MINUTE_MS = 60 * 1_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const HISTORY_WINDOWS_MS: Record<HistoryRange, number> = {
  '5m': 5 * MINUTE_MS,
  '1h': HOUR_MS,
  '6h': 6 * HOUR_MS,
  '24h': DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
  '60d': 60 * DAY_MS,
  '90d': 90 * DAY_MS,
};

export const SAMPLE_INTERVAL_MS = 10_000;
export const RETENTION_DAYS = 90;
const RETENTION_MS = RETENTION_DAYS * DAY_MS;
const MAX_CHART_POINTS = 360;

export interface MetricSample {
  recordedAt: number;
  cpuPercent: number;
  memUsedBytes: number;
  memTotalBytes: number;
  memPercent: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  load1m: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  diskReadBytesPerSec: number;
  diskWriteBytesPerSec: number;
}

interface RawMetricRow {
  recorded_at: number;
  cpu_percent: number;
  mem_used_bytes: number;
  mem_total_bytes: number;
  mem_percent: number;
  disk_used_bytes: number;
  disk_total_bytes: number;
  load_1m: number;
  net_rx_bytes_per_sec: number;
  net_tx_bytes_per_sec: number;
  disk_read_bytes_per_sec: number;
  disk_write_bytes_per_sec: number;
}

interface WindowSummaryRow {
  min_ts: number | null;
  max_ts: number | null;
  cnt: number;
}

let db: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (db !== null) return db;

  const dbPath = process.env.DB_PATH ?? './data/app.db';
  mkdirSync(dirname(dbPath), { recursive: true });

  const instance = new DatabaseSync(dbPath);
  instance.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS metric_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recorded_at INTEGER NOT NULL,
      cpu_percent REAL NOT NULL,
      mem_used_bytes INTEGER NOT NULL,
      mem_total_bytes INTEGER NOT NULL,
      mem_percent REAL NOT NULL,
      disk_used_bytes INTEGER NOT NULL,
      disk_total_bytes INTEGER NOT NULL,
      load_1m REAL NOT NULL,
      net_rx_bytes_per_sec INTEGER NOT NULL DEFAULT 0,
      net_tx_bytes_per_sec INTEGER NOT NULL DEFAULT 0,
      disk_read_bytes_per_sec INTEGER NOT NULL DEFAULT 0,
      disk_write_bytes_per_sec INTEGER NOT NULL DEFAULT 0
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_metric_samples_recorded_at
      ON metric_samples (recorded_at);
  `);

  // Non-destructive migration for existing ./data/app.db files.
  const columns = instance
    .prepare('PRAGMA table_info(metric_samples)')
    .all() as unknown as Array<{ name: string }>;
  const existingCols = new Set(columns.map((col) => col.name));

  const extraColumns = [
    'net_rx_bytes_per_sec',
    'net_tx_bytes_per_sec',
    'disk_read_bytes_per_sec',
    'disk_write_bytes_per_sec',
  ];

  for (const col of extraColumns) {
    if (!existingCols.has(col)) {
      instance.exec(
        `ALTER TABLE metric_samples ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0;`,
      );
    }
  }

  db = instance;
  return instance;
}

export function isHistoryRange(value: string): value is HistoryRange {
  return Object.prototype.hasOwnProperty.call(HISTORY_WINDOWS_MS, value);
}

export function insertSample(metrics: SystemMetrics): void {
  const database = getDb();
  const stmt = database.prepare(`
    INSERT INTO metric_samples (
      recorded_at,
      cpu_percent,
      mem_used_bytes,
      mem_total_bytes,
      mem_percent,
      disk_used_bytes,
      disk_total_bytes,
      load_1m,
      net_rx_bytes_per_sec,
      net_tx_bytes_per_sec,
      disk_read_bytes_per_sec,
      disk_write_bytes_per_sec
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    metrics.recordedAt,
    metrics.cpu.percent,
    metrics.memory.usedBytes,
    metrics.memory.totalBytes,
    metrics.memory.percent,
    metrics.disk.usedBytes,
    metrics.disk.totalBytes,
    metrics.load.one,
    metrics.network.rxBytesPerSec,
    metrics.network.txBytesPerSec,
    metrics.disk.readBytesPerSec,
    metrics.disk.writeBytesPerSec,
  );
}

export function pruneOldSamples(now = Date.now()): number {
  const database = getDb();
  const cutoff = now - RETENTION_MS;
  const result = database
    .prepare('DELETE FROM metric_samples WHERE recorded_at < ?')
    .run(cutoff);
  return Number(result.changes);
}

function mapRows(rows: RawMetricRow[]): MetricSample[] {
  return rows.map((row) => ({
    recordedAt: row.recorded_at,
    cpuPercent: row.cpu_percent,
    memUsedBytes: row.mem_used_bytes,
    memTotalBytes: row.mem_total_bytes,
    memPercent: row.mem_percent,
    diskUsedBytes: row.disk_used_bytes,
    diskTotalBytes: row.disk_total_bytes,
    load1m: row.load_1m,
    netRxBytesPerSec: row.net_rx_bytes_per_sec,
    netTxBytesPerSec: row.net_tx_bytes_per_sec,
    diskReadBytesPerSec: row.disk_read_bytes_per_sec,
    diskWriteBytesPerSec: row.disk_write_bytes_per_sec,
  }));
}

export function getHistory(range: HistoryRange, now = Date.now()): {
  range: HistoryRange;
  since: number;
  now: number;
  retentionDays: number;
  sampleIntervalSeconds: number;
  totalStoredSamples: number;
  windowSampleCount: number;
  samples: MetricSample[];
} {
  const database = getDb();
  const since = now - HISTORY_WINDOWS_MS[range];

  const countRow = database
    .prepare('SELECT COUNT(*) AS total FROM metric_samples')
    .get() as unknown as { total: number } | undefined;

  const summary = database
    .prepare(
      `
      SELECT
        MIN(recorded_at) AS min_ts,
        MAX(recorded_at) AS max_ts,
        COUNT(*) AS cnt
      FROM metric_samples
      WHERE recorded_at >= ?
    `,
    )
    .get(since) as unknown as WindowSummaryRow | undefined;

  const windowSampleCount = summary?.cnt ?? 0;
  let rows: RawMetricRow[] = [];

  if (windowSampleCount > 0 && windowSampleCount <= MAX_CHART_POINTS) {
    rows = database
      .prepare(
        `
        SELECT
          recorded_at,
          cpu_percent,
          mem_used_bytes,
          mem_total_bytes,
          mem_percent,
          disk_used_bytes,
          disk_total_bytes,
          load_1m,
          net_rx_bytes_per_sec,
          net_tx_bytes_per_sec,
          disk_read_bytes_per_sec,
          disk_write_bytes_per_sec
        FROM metric_samples
        WHERE recorded_at >= ?
        ORDER BY recorded_at ASC
      `,
      )
      .all(since) as unknown as RawMetricRow[];
  } else if (
    windowSampleCount > MAX_CHART_POINTS &&
    summary?.min_ts !== null &&
    summary?.max_ts !== null &&
    summary !== undefined
  ) {
    const spanMs = Math.max(SAMPLE_INTERVAL_MS, summary.max_ts - summary.min_ts);
    const bucketMs = Math.max(
      SAMPLE_INTERVAL_MS,
      Math.ceil(spanMs / MAX_CHART_POINTS),
    );

    // Aggregate directly inside SQLite so even 90 days (777k rows) returns ~360 rows cleanly.
    rows = database
      .prepare(
        `
        SELECT
          CAST(ROUND(AVG(recorded_at)) AS INTEGER) AS recorded_at,
          ROUND(AVG(cpu_percent), 1) AS cpu_percent,
          CAST(ROUND(AVG(mem_used_bytes)) AS INTEGER) AS mem_used_bytes,
          CAST(ROUND(AVG(mem_total_bytes)) AS INTEGER) AS mem_total_bytes,
          ROUND(AVG(mem_percent), 1) AS mem_percent,
          CAST(ROUND(AVG(disk_used_bytes)) AS INTEGER) AS disk_used_bytes,
          CAST(ROUND(AVG(disk_total_bytes)) AS INTEGER) AS disk_total_bytes,
          ROUND(AVG(load_1m), 2) AS load_1m,
          CAST(ROUND(AVG(net_rx_bytes_per_sec)) AS INTEGER) AS net_rx_bytes_per_sec,
          CAST(ROUND(AVG(net_tx_bytes_per_sec)) AS INTEGER) AS net_tx_bytes_per_sec,
          CAST(ROUND(AVG(disk_read_bytes_per_sec)) AS INTEGER) AS disk_read_bytes_per_sec,
          CAST(ROUND(AVG(disk_write_bytes_per_sec)) AS INTEGER) AS disk_write_bytes_per_sec
        FROM metric_samples
        WHERE recorded_at >= ?
        GROUP BY CAST((recorded_at - ?) / ? AS INTEGER)
        ORDER BY recorded_at ASC
      `,
      )
      .all(since, summary.min_ts, bucketMs) as unknown as RawMetricRow[];
  }

  return {
    range,
    since,
    now,
    retentionDays: RETENTION_DAYS,
    sampleIntervalSeconds: SAMPLE_INTERVAL_MS / 1_000,
    totalStoredSamples: countRow?.total ?? 0,
    windowSampleCount,
    samples: mapRows(rows),
  };
}

export function closeDatabase(): void {
  if (db !== null) {
    db.close();
    db = null;
  }
}
