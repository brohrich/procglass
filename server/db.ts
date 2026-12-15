import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SystemMetrics } from './metrics.ts';

export type HistoryRange = '5m' | '1h' | '6h' | '24h';

export const HISTORY_WINDOWS_MS: Record<HistoryRange, number> = {
  '5m': 5 * 60 * 1_000,
  '1h': 60 * 60 * 1_000,
  '6h': 6 * 60 * 60 * 1_000,
  '24h': 24 * 60 * 60 * 1_000,
};

export const SAMPLE_INTERVAL_MS = 10_000;
export const RETENTION_DAYS = 7;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1_000;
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

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isHistoryRange(value: string): value is HistoryRange {
  return value === '5m' || value === '1h' || value === '6h' || value === '24h';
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

function downsample(samples: MetricSample[], maxPoints: number): MetricSample[] {
  if (samples.length <= maxPoints) return samples;

  const bucketSize = samples.length / maxPoints;
  const result: MetricSample[] = [];

  for (let i = 0; i < maxPoints; i += 1) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(samples.length, Math.floor((i + 1) * bucketSize));
    const slice = samples.slice(start, Math.max(start + 1, end));
    const count = slice.length;

    let recordedAt = 0;
    let cpuPercent = 0;
    let memUsedBytes = 0;
    let memTotalBytes = 0;
    let memPercent = 0;
    let diskUsedBytes = 0;
    let diskTotalBytes = 0;
    let load1m = 0;
    let netRxBytesPerSec = 0;
    let netTxBytesPerSec = 0;
    let diskReadBytesPerSec = 0;
    let diskWriteBytesPerSec = 0;

    for (const item of slice) {
      recordedAt += item.recordedAt;
      cpuPercent += item.cpuPercent;
      memUsedBytes += item.memUsedBytes;
      memTotalBytes += item.memTotalBytes;
      memPercent += item.memPercent;
      diskUsedBytes += item.diskUsedBytes;
      diskTotalBytes += item.diskTotalBytes;
      load1m += item.load1m;
      netRxBytesPerSec += item.netRxBytesPerSec;
      netTxBytesPerSec += item.netTxBytesPerSec;
      diskReadBytesPerSec += item.diskReadBytesPerSec;
      diskWriteBytesPerSec += item.diskWriteBytesPerSec;
    }

    result.push({
      recordedAt: Math.round(recordedAt / count),
      cpuPercent: round1(cpuPercent / count),
      memUsedBytes: Math.round(memUsedBytes / count),
      memTotalBytes: Math.round(memTotalBytes / count),
      memPercent: round1(memPercent / count),
      diskUsedBytes: Math.round(diskUsedBytes / count),
      diskTotalBytes: Math.round(diskTotalBytes / count),
      load1m: round2(load1m / count),
      netRxBytesPerSec: Math.round(netRxBytesPerSec / count),
      netTxBytesPerSec: Math.round(netTxBytesPerSec / count),
      diskReadBytesPerSec: Math.round(diskReadBytesPerSec / count),
      diskWriteBytesPerSec: Math.round(diskWriteBytesPerSec / count),
    });
  }

  return result;
}

export function getHistory(range: HistoryRange, now = Date.now()): {
  range: HistoryRange;
  since: number;
  now: number;
  retentionDays: number;
  sampleIntervalSeconds: number;
  totalStoredSamples: number;
  samples: MetricSample[];
} {
  const database = getDb();
  const since = now - HISTORY_WINDOWS_MS[range];

  const rows = database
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

  const countRow = database
    .prepare('SELECT COUNT(*) AS total FROM metric_samples')
    .get() as unknown as { total: number } | undefined;

  const mapped: MetricSample[] = rows.map((row) => ({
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

  return {
    range,
    since,
    now,
    retentionDays: RETENTION_DAYS,
    sampleIntervalSeconds: SAMPLE_INTERVAL_MS / 1_000,
    totalStoredSamples: countRow?.total ?? 0,
    samples: downsample(mapped, MAX_CHART_POINTS),
  };
}

export function closeDatabase(): void {
  if (db !== null) {
    db.close();
    db = null;
  }
}
