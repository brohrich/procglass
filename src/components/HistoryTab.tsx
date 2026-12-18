import {
  Activity,
  Cpu,
  Database,
  HardDrive,
  MemoryStick,
  Network,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  fetchHistory,
  type HistoryRange,
  type HistoryResponse,
  type HistorySample,
} from '@/lib/api';
import {
  formatAxisTime,
  formatBytes,
  formatBytesPerSec,
  formatTooltipTime,
} from '@/lib/format';

const RANGE_OPTIONS: { value: HistoryRange; label: string; title: string }[] = [
  { value: '5m', label: '5m', title: 'Last 5 minutes' },
  { value: '1h', label: '1h', title: 'Last 1 hour' },
  { value: '6h', label: '6h', title: 'Last 6 hours' },
  { value: '24h', label: '24h', title: 'Last 24 hours' },
  { value: '7d', label: '7d', title: 'Last 7 days' },
  { value: '30d', label: '30d', title: 'Last 30 days' },
  { value: '60d', label: '60d', title: 'Last 60 days' },
  { value: '90d', label: '90d', title: 'Last 90 days' },
];

function getRefreshIntervalMs(range: HistoryRange): number {
  if (range === '5m' || range === '1h') return 10_000;
  if (range === '6h' || range === '24h') return 30_000;
  return 60_000;
}

interface SeriesStats {
  min: number;
  avg: number;
  max: number;
}

function summarize(values: number[]): SeriesStats | null {
  if (values.length === 0) return null;
  let min = values[0] ?? 0;
  let max = values[0] ?? 0;
  let sum = 0;

  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }

  return { min, avg: sum / values.length, max };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: HistorySample }>;
  metric: 'cpu' | 'memory' | 'load' | 'network' | 'disk';
  range: HistoryRange;
}

function MetricTooltip({ active, payload, metric, range }: CustomTooltipProps) {
  const sample = payload?.[0]?.payload;
  if (!active || !sample) return null;

  return (
    <div className="rounded-2xl border border-white/15 border-t-white/25 bg-zinc-950/90 px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl">
      <p className="mb-1.5 font-mono text-[11px] tabular-nums text-zinc-400">
        {formatTooltipTime(sample.recordedAt, range)}
      </p>
      {metric === 'cpu' ? (
        <div className="space-y-1 tabular-nums">
          <p className="font-semibold text-sky-300">
            CPU: {sample.cpuPercent.toFixed(1)}%
          </p>
          <p className="text-zinc-300">Load (1m): {sample.load1m.toFixed(2)}</p>
        </div>
      ) : metric === 'memory' ? (
        <div className="space-y-1 tabular-nums">
          <p className="font-semibold text-violet-300">
            Memory: {sample.memPercent.toFixed(1)}%
          </p>
          <p className="text-zinc-300">
            {formatBytes(sample.memUsedBytes)} /{' '}
            {formatBytes(sample.memTotalBytes)}
          </p>
        </div>
      ) : metric === 'load' ? (
        <div className="space-y-1 tabular-nums">
          <p className="font-semibold text-amber-300">
            Load (1m): {sample.load1m.toFixed(2)}
          </p>
          <p className="text-zinc-300">
            CPU: {sample.cpuPercent.toFixed(1)}%
          </p>
        </div>
      ) : metric === 'network' ? (
        <div className="space-y-1 tabular-nums">
          <p className="font-semibold text-cyan-300">
            Download (RX): {formatBytesPerSec(sample.netRxBytesPerSec)}
          </p>
          <p className="font-semibold text-emerald-300">
            Upload (TX): {formatBytesPerSec(sample.netTxBytesPerSec)}
          </p>
        </div>
      ) : (
        <div className="space-y-1 tabular-nums">
          <p className="font-semibold text-sky-300">
            Disk Read: {formatBytesPerSec(sample.diskReadBytesPerSec)}
          </p>
          <p className="font-semibold text-emerald-300">
            Disk Write: {formatBytesPerSec(sample.diskWriteBytesPerSec)}
          </p>
        </div>
      )}
    </div>
  );
}

const cardSpring = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 30,
  mass: 0.85,
};

export function HistoryTab() {
  const [range, setRange] = useState<HistoryRange>('5m');
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (selectedRange: HistoryRange) => {
    try {
      const data = await fetchHistory(selectedRange);
      setHistory(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void load(range);

    const timer = setInterval(() => {
      void load(range);
    }, getRefreshIntervalMs(range));

    return () => clearInterval(timer);
  }, [range, load]);

  const samples = history?.samples ?? [];
  const showDots = samples.length <= 3;

  const cpuStats = useMemo(
    () => summarize(samples.map((s) => s.cpuPercent)),
    [samples],
  );
  const memStats = useMemo(
    () => summarize(samples.map((s) => s.memPercent)),
    [samples],
  );
  const loadStats = useMemo(
    () => summarize(samples.map((s) => s.load1m)),
    [samples],
  );
  const netRxStats = useMemo(
    () => summarize(samples.map((s) => s.netRxBytesPerSec)),
    [samples],
  );
  const netTxStats = useMemo(
    () => summarize(samples.map((s) => s.netTxBytesPerSec)),
    [samples],
  );
  const diskReadStats = useMemo(
    () => summarize(samples.map((s) => s.diskReadBytesPerSec)),
    [samples],
  );
  const diskWriteStats = useMemo(
    () => summarize(samples.map((s) => s.diskWriteBytesPerSec)),
    [samples],
  );

  return (
    <section className="flex flex-col gap-5">
      {/* Frosted range switcher with shared layoutId indicator */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="History time range"
          className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-white/12 border-t-white/20 bg-zinc-900/70 p-1 backdrop-blur-xl"
        >
          {RANGE_OPTIONS.map((option) => {
            const active = option.value === range;
            return (
              <motion.button
                key={option.value}
                type="button"
                title={option.title}
                aria-label={option.title}
                whileTap={{ scale: 0.96 }}
                onClick={() => setRange(option.value)}
                className={`relative shrink-0 rounded-full px-3 py-1.5 font-mono text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 ${
                  active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="history-range-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-full border border-white/15 bg-white/14 shadow-sm"
                  />
                )}
                <span className="relative z-10">{option.label}</span>
              </motion.button>
            );
          })}
        </div>

        {history && (
          <Badge className="w-fit gap-2 py-1 text-zinc-300 tabular-nums">
            <Database className="h-3.5 w-3.5 text-sky-300" />
            <span>
              {samples.length} pts
              {history.windowSampleCount > samples.length
                ? ` (${history.windowSampleCount.toLocaleString()} avg'd)`
                : ''}{' '}
              · {history.totalStoredSamples.toLocaleString()} stored (
              {history.retentionDays}d max)
            </span>
          </Badge>
        )}
      </div>

      {error && !history ? (
        <Card className="border-red-500/30 bg-red-950/35 p-6 text-sm text-red-200">
          Unable to load history: {error}
        </Card>
      ) : loading && !history ? (
        <Card className="p-6 text-sm text-zinc-400">
          Loading saved metrics from SQLite…
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5">
          {/* CPU History Chart — Key card with soft radial gradient */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={cardSpring}
          >
            <Card>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -left-16 h-64 w-80 rounded-full bg-sky-400/14 blur-3xl"
              />
              <CardHeader className="relative z-10 flex-col sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-sky-300">
                    <Cpu className="h-4 w-4" />
                  </span>
                  <div>
                    <CardTitle>CPU Usage Over Time</CardTitle>
                    <CardDescription>
                      Percentage of total CPU time across all cores
                    </CardDescription>
                  </div>
                </div>

                {cpuStats && (
                  <dl className="flex items-center gap-3 text-xs tabular-nums">
                    <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1">
                      <dt className="inline text-zinc-400">Min </dt>
                      <dd className="inline font-mono text-zinc-100">
                        {cpuStats.min.toFixed(1)}%
                      </dd>
                    </div>
                    <div className="rounded-xl border border-sky-400/20 bg-sky-400/10 px-2.5 py-1">
                      <dt className="inline text-sky-200/80">Avg </dt>
                      <dd className="inline font-mono text-sky-200">
                        {cpuStats.avg.toFixed(1)}%
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1">
                      <dt className="inline text-zinc-400">Peak </dt>
                      <dd className="inline font-mono text-zinc-100">
                        {cpuStats.max.toFixed(1)}%
                      </dd>
                    </div>
                  </dl>
                )}
              </CardHeader>

              <CardContent className="relative z-10 pt-4">
                {samples.length === 0 ? (
                  <p className="flex h-64 items-center justify-center text-sm text-zinc-400">
                    Waiting for the first 10-second sample…
                  </p>
                ) : (
                  <div className="h-64 w-full sm:h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={samples}
                        margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient
                            id="cpuAreaGrad"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="#38bdf8"
                              stopOpacity={0.42}
                            />
                            <stop
                              offset="100%"
                              stopColor="#38bdf8"
                              stopOpacity={0.01}
                            />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          stroke="rgba(255,255,255,0.06)"
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="recordedAt"
                          type="number"
                          domain={['dataMin', 'dataMax']}
                          scale="time"
                          tickFormatter={(ts: number) =>
                            formatAxisTime(ts, range)
                          }
                          stroke="rgba(255,255,255,0.2)"
                          tick={{ fill: '#a1a1aa', fontSize: 11 }}
                          tickLine={false}
                          minTickGap={36}
                        />
                        <YAxis
                          domain={[0, 100]}
                          tickFormatter={(v: number) => `${v}%`}
                          stroke="rgba(255,255,255,0.2)"
                          tick={{ fill: '#a1a1aa', fontSize: 11 }}
                          tickLine={false}
                          width={48}
                        />
                        <Tooltip
                          content={({ active, payload }) => (
                            <MetricTooltip
                              active={active}
                              payload={
                                payload as unknown as ReadonlyArray<{
                                  payload: HistorySample;
                                }>
                              }
                              metric="cpu"
                              range={range}
                            />
                          )}
                        />
                        <Area
                          type="monotone"
                          dataKey="cpuPercent"
                          stroke="#7dd3fc"
                          strokeWidth={2.25}
                          fill="url(#cpuAreaGrad)"
                          dot={showDots ? { r: 3.5, fill: '#7dd3fc' } : false}
                          activeDot={{
                            r: 4.5,
                            fill: '#e0f2fe',
                            stroke: '#0284c7',
                            strokeWidth: 2,
                          }}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Memory History Chart — Key card with soft radial gradient */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...cardSpring, delay: 0.06 }}
          >
            <Card>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -right-16 h-64 w-80 rounded-full bg-violet-400/14 blur-3xl"
              />
              <CardHeader className="relative z-10 flex-col sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-violet-300">
                    <MemoryStick className="h-4 w-4" />
                  </span>
                  <div>
                    <CardTitle>Memory Usage Over Time</CardTitle>
                    <CardDescription>
                      Used RAM percentage (MemTotal − MemAvailable)
                    </CardDescription>
                  </div>
                </div>

                {memStats && (
                  <dl className="flex items-center gap-3 text-xs tabular-nums">
                    <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1">
                      <dt className="inline text-zinc-400">Min </dt>
                      <dd className="inline font-mono text-zinc-100">
                        {memStats.min.toFixed(1)}%
                      </dd>
                    </div>
                    <div className="rounded-xl border border-violet-400/20 bg-violet-400/10 px-2.5 py-1">
                      <dt className="inline text-violet-200/80">Avg </dt>
                      <dd className="inline font-mono text-violet-200">
                        {memStats.avg.toFixed(1)}%
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1">
                      <dt className="inline text-zinc-400">Peak </dt>
                      <dd className="inline font-mono text-zinc-100">
                        {memStats.max.toFixed(1)}%
                      </dd>
                    </div>
                  </dl>
                )}
              </CardHeader>

              <CardContent className="relative z-10 pt-4">
                {samples.length === 0 ? (
                  <p className="flex h-64 items-center justify-center text-sm text-zinc-400">
                    Waiting for the first 10-second sample…
                  </p>
                ) : (
                  <div className="h-64 w-full sm:h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={samples}
                        margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient
                            id="memAreaGrad"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="#a78bfa"
                              stopOpacity={0.42}
                            />
                            <stop
                              offset="100%"
                              stopColor="#a78bfa"
                              stopOpacity={0.01}
                            />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          stroke="rgba(255,255,255,0.06)"
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="recordedAt"
                          type="number"
                          domain={['dataMin', 'dataMax']}
                          scale="time"
                          tickFormatter={(ts: number) =>
                            formatAxisTime(ts, range)
                          }
                          stroke="rgba(255,255,255,0.2)"
                          tick={{ fill: '#a1a1aa', fontSize: 11 }}
                          tickLine={false}
                          minTickGap={36}
                        />
                        <YAxis
                          domain={[0, 100]}
                          tickFormatter={(v: number) => `${v}%`}
                          stroke="rgba(255,255,255,0.2)"
                          tick={{ fill: '#a1a1aa', fontSize: 11 }}
                          tickLine={false}
                          width={48}
                        />
                        <Tooltip
                          content={({ active, payload }) => (
                            <MetricTooltip
                              active={active}
                              payload={
                                payload as unknown as ReadonlyArray<{
                                  payload: HistorySample;
                                }>
                              }
                              metric="memory"
                              range={range}
                            />
                          )}
                        />
                        <Area
                          type="monotone"
                          dataKey="memPercent"
                          stroke="#c4b5fd"
                          strokeWidth={2.25}
                          fill="url(#memAreaGrad)"
                          dot={showDots ? { r: 3.5, fill: '#c4b5fd' } : false}
                          activeDot={{
                            r: 4.5,
                            fill: '#f5f3ff',
                            stroke: '#7c3aed',
                            strokeWidth: 2,
                          }}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Load Average History Chart — Powered by existing SQLite load_1m column */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...cardSpring, delay: 0.12 }}
          >
            <Card>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -left-16 h-64 w-80 rounded-full bg-amber-400/12 blur-3xl"
              />
              <CardHeader className="relative z-10 flex-col sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-amber-300">
                    <Activity className="h-4 w-4" />
                  </span>
                  <div>
                    <CardTitle>Load Average Over Time (1m)</CardTitle>
                    <CardDescription>
                      1-minute run-queue load from SQLite metric_samples.load_1m
                    </CardDescription>
                  </div>
                </div>

                {loadStats && (
                  <dl className="flex items-center gap-3 text-xs tabular-nums">
                    <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1">
                      <dt className="inline text-zinc-400">Min </dt>
                      <dd className="inline font-mono text-zinc-100">
                        {loadStats.min.toFixed(2)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-2.5 py-1">
                      <dt className="inline text-amber-200/80">Avg </dt>
                      <dd className="inline font-mono text-amber-200">
                        {loadStats.avg.toFixed(2)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1">
                      <dt className="inline text-zinc-400">Peak </dt>
                      <dd className="inline font-mono text-zinc-100">
                        {loadStats.max.toFixed(2)}
                      </dd>
                    </div>
                  </dl>
                )}
              </CardHeader>

              <CardContent className="relative z-10 pt-4">
                {samples.length === 0 ? (
                  <p className="flex h-64 items-center justify-center text-sm text-zinc-400">
                    Waiting for the first 10-second sample…
                  </p>
                ) : (
                  <div className="h-64 w-full sm:h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={samples}
                        margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient
                            id="loadAreaGrad"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="#fbbf24"
                              stopOpacity={0.38}
                            />
                            <stop
                              offset="100%"
                              stopColor="#fbbf24"
                              stopOpacity={0.01}
                            />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          stroke="rgba(255,255,255,0.06)"
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="recordedAt"
                          type="number"
                          domain={['dataMin', 'dataMax']}
                          scale="time"
                          tickFormatter={(ts: number) =>
                            formatAxisTime(ts, range)
                          }
                          stroke="rgba(255,255,255,0.2)"
                          tick={{ fill: '#a1a1aa', fontSize: 11 }}
                          tickLine={false}
                          minTickGap={36}
                        />
                        <YAxis
                          domain={[
                            0,
                            (dataMax: number) =>
                              Math.max(1, Math.ceil(dataMax * 1.25 * 4) / 4),
                          ]}
                          tickFormatter={(v: number) => v.toFixed(2)}
                          stroke="rgba(255,255,255,0.2)"
                          tick={{ fill: '#a1a1aa', fontSize: 11 }}
                          tickLine={false}
                          width={48}
                        />
                        <Tooltip
                          content={({ active, payload }) => (
                            <MetricTooltip
                              active={active}
                              payload={
                                payload as unknown as ReadonlyArray<{
                                  payload: HistorySample;
                                }>
                              }
                              metric="load"
                              range={range}
                            />
                          )}
                        />
                        <Area
                          type="monotone"
                          dataKey="load1m"
                          stroke="#fcd34d"
                          strokeWidth={2.25}
                          fill="url(#loadAreaGrad)"
                          dot={showDots ? { r: 3.5, fill: '#fcd34d' } : false}
                          activeDot={{
                            r: 4.5,
                            fill: '#fffbeb',
                            stroke: '#d97706',
                            strokeWidth: 2,
                          }}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Network I/O History Chart — Dual RX / TX series */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...cardSpring, delay: 0.16 }}
          >
            <Card>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -right-16 h-64 w-80 rounded-full bg-cyan-400/12 blur-3xl"
              />
              <CardHeader className="relative z-10 flex-col sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-cyan-300">
                    <Network className="h-4 w-4" />
                  </span>
                  <div>
                    <CardTitle>Network I/O Over Time</CardTitle>
                    <CardDescription>
                      Download (RX) &amp; Upload (TX) throughput across active interfaces
                    </CardDescription>
                  </div>
                </div>

                {netRxStats && netTxStats && (
                  <dl className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
                    <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 px-2.5 py-1">
                      <dt className="inline text-cyan-200/80">Peak RX </dt>
                      <dd className="inline font-mono text-cyan-200">
                        {formatBytesPerSec(netRxStats.max)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1">
                      <dt className="inline text-emerald-200/80">Peak TX </dt>
                      <dd className="inline font-mono text-emerald-200">
                        {formatBytesPerSec(netTxStats.max)}
                      </dd>
                    </div>
                  </dl>
                )}
              </CardHeader>

              <CardContent className="relative z-10 pt-4">
                {samples.length === 0 ? (
                  <p className="flex h-64 items-center justify-center text-sm text-zinc-400">
                    Waiting for the first 10-second sample…
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-4 text-xs text-zinc-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
                        Download (RX)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                        Upload (TX)
                      </span>
                    </div>

                    <div className="h-64 w-full sm:h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={samples}
                          margin={{ top: 14, right: 12, left: 4, bottom: 0 }}
                        >
                          <defs>
                            <linearGradient
                              id="netRxAreaGrad"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="0%"
                                stopColor="#22d3ee"
                                stopOpacity={0.36}
                              />
                              <stop
                                offset="100%"
                                stopColor="#22d3ee"
                                stopOpacity={0.01}
                              />
                            </linearGradient>
                            <linearGradient
                              id="netTxAreaGrad"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="0%"
                                stopColor="#34d399"
                                stopOpacity={0.34}
                              />
                              <stop
                                offset="100%"
                                stopColor="#34d399"
                                stopOpacity={0.01}
                              />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            stroke="rgba(255,255,255,0.06)"
                            strokeDasharray="3 3"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="recordedAt"
                            type="number"
                            domain={['dataMin', 'dataMax']}
                            scale="time"
                            tickFormatter={(ts: number) =>
                              formatAxisTime(ts, range)
                            }
                            stroke="rgba(255,255,255,0.2)"
                            tick={{ fill: '#a1a1aa', fontSize: 11 }}
                            tickLine={false}
                            minTickGap={36}
                          />
                          <YAxis
                            domain={[0, 'auto']}
                            tickFormatter={(v: number) => formatBytesPerSec(v)}
                            stroke="rgba(255,255,255,0.2)"
                            tick={{ fill: '#a1a1aa', fontSize: 11 }}
                            tickLine={false}
                            width={84}
                          />
                          <Tooltip
                            content={({ active, payload }) => (
                              <MetricTooltip
                                active={active}
                                payload={
                                  payload as unknown as ReadonlyArray<{
                                    payload: HistorySample;
                                  }>
                                }
                                metric="network"
                                range={range}
                              />
                            )}
                          />
                          <Area
                            type="monotone"
                            dataKey="netRxBytesPerSec"
                            stroke="#67e8f9"
                            strokeWidth={2}
                            fill="url(#netRxAreaGrad)"
                            dot={showDots ? { r: 3, fill: '#67e8f9' } : false}
                            activeDot={{
                              r: 4,
                              fill: '#ecfeff',
                              stroke: '#0891b2',
                              strokeWidth: 2,
                            }}
                            isAnimationActive={false}
                          />
                          <Area
                            type="monotone"
                            dataKey="netTxBytesPerSec"
                            stroke="#6ee7b7"
                            strokeWidth={2}
                            fill="url(#netTxAreaGrad)"
                            dot={showDots ? { r: 3, fill: '#6ee7b7' } : false}
                            activeDot={{
                              r: 4,
                              fill: '#ecfdf5',
                              stroke: '#059669',
                              strokeWidth: 2,
                            }}
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Disk I/O History Chart — Read / Write throughput */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...cardSpring, delay: 0.2 }}
          >
            <Card>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -left-16 h-64 w-80 rounded-full bg-emerald-400/12 blur-3xl"
              />
              <CardHeader className="relative z-10 flex-col sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-emerald-300">
                    <HardDrive className="h-4 w-4" />
                  </span>
                  <div>
                    <CardTitle>Disk I/O Over Time</CardTitle>
                    <CardDescription>
                      Block device Read &amp; Write throughput from /proc/diskstats
                    </CardDescription>
                  </div>
                </div>

                {diskReadStats && diskWriteStats && (
                  <dl className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
                    <div className="rounded-xl border border-sky-400/20 bg-sky-400/10 px-2.5 py-1">
                      <dt className="inline text-sky-200/80">Peak Read </dt>
                      <dd className="inline font-mono text-sky-200">
                        {formatBytesPerSec(diskReadStats.max)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1">
                      <dt className="inline text-emerald-200/80">Peak Write </dt>
                      <dd className="inline font-mono text-emerald-200">
                        {formatBytesPerSec(diskWriteStats.max)}
                      </dd>
                    </div>
                  </dl>
                )}
              </CardHeader>

              <CardContent className="relative z-10 pt-4">
                {samples.length === 0 ? (
                  <p className="flex h-64 items-center justify-center text-sm text-zinc-400">
                    Waiting for the first 10-second sample…
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-4 text-xs text-zinc-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
                        Read
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                        Write
                      </span>
                    </div>

                    <div className="h-64 w-full sm:h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={samples}
                          margin={{ top: 14, right: 12, left: 4, bottom: 0 }}
                        >
                          <defs>
                            <linearGradient
                              id="diskReadGrad"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="0%"
                                stopColor="#38bdf8"
                                stopOpacity={0.34}
                              />
                              <stop
                                offset="100%"
                                stopColor="#38bdf8"
                                stopOpacity={0.01}
                              />
                            </linearGradient>
                            <linearGradient
                              id="diskWriteGrad"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="0%"
                                stopColor="#34d399"
                                stopOpacity={0.34}
                              />
                              <stop
                                offset="100%"
                                stopColor="#34d399"
                                stopOpacity={0.01}
                              />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            stroke="rgba(255,255,255,0.06)"
                            strokeDasharray="3 3"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="recordedAt"
                            type="number"
                            domain={['dataMin', 'dataMax']}
                            scale="time"
                            tickFormatter={(ts: number) =>
                              formatAxisTime(ts, range)
                            }
                            stroke="rgba(255,255,255,0.2)"
                            tick={{ fill: '#a1a1aa', fontSize: 11 }}
                            tickLine={false}
                            minTickGap={36}
                          />
                          <YAxis
                            domain={[0, 'auto']}
                            tickFormatter={(v: number) => formatBytesPerSec(v)}
                            stroke="rgba(255,255,255,0.2)"
                            tick={{ fill: '#a1a1aa', fontSize: 11 }}
                            tickLine={false}
                            width={84}
                          />
                          <Tooltip
                            content={({ active, payload }) => (
                              <MetricTooltip
                                active={active}
                                payload={
                                  payload as unknown as ReadonlyArray<{
                                    payload: HistorySample;
                                  }>
                                }
                                metric="disk"
                                range={range}
                              />
                            )}
                          />
                          <Area
                            type="monotone"
                            dataKey="diskReadBytesPerSec"
                            stroke="#7dd3fc"
                            strokeWidth={2}
                            fill="url(#diskReadGrad)"
                            dot={showDots ? { r: 3, fill: '#7dd3fc' } : false}
                            activeDot={{
                              r: 4,
                              fill: '#f0f9ff',
                              stroke: '#0284c7',
                              strokeWidth: 2,
                            }}
                            isAnimationActive={false}
                          />
                          <Area
                            type="monotone"
                            dataKey="diskWriteBytesPerSec"
                            stroke="#6ee7b7"
                            strokeWidth={2}
                            fill="url(#diskWriteGrad)"
                            dot={showDots ? { r: 3, fill: '#6ee7b7' } : false}
                            activeDot={{
                              r: 4,
                              fill: '#ecfdf5',
                              stroke: '#059669',
                              strokeWidth: 2,
                            }}
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>
        </div>
      )}
    </section>
  );
}
