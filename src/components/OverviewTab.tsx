import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  Network,
  RadioTower,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { CpuGauge } from '@/components/CpuGauge';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { SystemMetrics } from '@/lib/api';
import { formatBytes, formatBytesPerSec, formatUptime } from '@/lib/format';

interface OverviewTabProps {
  metrics: SystemMetrics;
  liveCpuTrail: number[];
}

const cardSpring = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 30,
  mass: 0.85,
};

function GlassMeter({
  percent,
  gradientClass,
  glowColor,
}: {
  percent: number;
  gradientClass: string;
  glowColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full border border-white/8 bg-white/6 p-[1px]">
      <motion.div
        className={`h-full rounded-full ${gradientClass}`}
        style={{ boxShadow: `0 0 14px ${glowColor}` }}
        initial={false}
        animate={{ width: `${clamped}%` }}
        transition={{ type: 'spring', stiffness: 120, damping: 22 }}
      />
    </div>
  );
}

function LiveSparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return (
      <div className="flex h-12 items-center justify-center rounded-xl border border-white/8 bg-white/[0.03] text-[11px] text-zinc-400">
        Collecting live SSE trail…
      </div>
    );
  }

  const width = 260;
  const height = 42;
  const padX = 4;
  const padY = 5;
  const maxVal = Math.max(25, ...values);

  const points = values.map((v, idx) => {
    const x = padX + (idx / (values.length - 1)) * (width - padX * 2);
    const y = height - padY - (Math.min(100, v) / maxVal) * (height - padY * 2);
    return { x, y };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const last = points[points.length - 1];
  const first = points[0];
  const areaPath =
    first && last
      ? `${linePath} L ${last.x.toFixed(1)} ${height} L ${first.x.toFixed(1)} ${height} Z`
      : '';

  return (
    <div className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2">
      <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
        <span>Live SSE pulse</span>
        <span className="font-mono tabular-nums text-zinc-300">
          last {values.length} ticks
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-10 w-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.32} />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity={0} />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill="url(#sparkFill)" />}
        <path
          d={linePath}
          fill="none"
          stroke="#7dd3fc"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {last && (
          <circle
            cx={last.x}
            cy={last.y}
            r={3}
            fill="#e0f2fe"
            stroke="#38bdf8"
            strokeWidth={1.5}
          />
        )}
      </svg>
    </div>
  );
}

function pressureTone(avg10: number): {
  bar: string;
  text: string;
} {
  if (avg10 >= 10) {
    return { bar: 'bg-rose-400', text: 'text-rose-300' };
  }
  if (avg10 >= 1) {
    return { bar: 'bg-amber-400', text: 'text-amber-300' };
  }
  return { bar: 'bg-emerald-400', text: 'text-emerald-300' };
}

export function OverviewTab({ metrics, liveCpuTrail }: OverviewTabProps) {
  const [selectedPid, setSelectedPid] = useState<number | null>(null);
  const [systemdOpen, setSystemdOpen] = useState(false);

  const selectedProcess =
    selectedPid !== null
      ? (metrics.topProcesses.find((p) => p.pid === selectedPid) ?? null)
      : null;

  const memShareOfVm =
    selectedProcess && metrics.memory.totalBytes > 0
      ? (selectedProcess.rssBytes / metrics.memory.totalBytes) * 100
      : 0;

  const memTotal = Math.max(1, metrics.memory.totalBytes);
  const appPct = Math.min(100, (metrics.memory.appBytes / memTotal) * 100);
  const cachePct = Math.min(
    100 - appPct,
    (metrics.memory.cacheBuffersBytes / memTotal) * 100,
  );

  const pressureRows = [
    { label: 'CPU', data: metrics.pressure.cpu },
    { label: 'Memory', data: metrics.pressure.memory },
    { label: 'I/O', data: metrics.pressure.io },
  ];

  return (
    <>
      <section className="grid grid-cols-1 gap-4 md:grid-cols-6 lg:grid-cols-12">
        {/* ROW 1–2 LEFT (5 cols): Hero CPU Card with Per-Core bars + Breakdown + Sparkline */}
        <motion.div
          className="md:col-span-6 lg:col-span-5 lg:row-span-2"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={cardSpring}
        >
          <Card className="flex h-full flex-col justify-between">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -left-16 h-64 w-64 rounded-full bg-sky-400/16 blur-3xl"
            />
            <CardHeader className="relative z-10">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-sky-300">
                  <Cpu className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>CPU Utilization</CardTitle>
                  <CardDescription
                    className="max-w-[220px] truncate"
                    title={metrics.cpu.model}
                  >
                    {metrics.cpu.model}
                  </CardDescription>
                </div>
              </div>
              <Badge variant="sky" className="tabular-nums">
                {metrics.cpu.cores} cores
              </Badge>
            </CardHeader>

            <CardContent className="relative z-10 flex flex-1 flex-col justify-between gap-4 pt-3">
              <CpuGauge
                percent={metrics.cpu.percent}
                cores={metrics.cpu.cores}
              />

              {/* Per-core live mini bars */}
              {metrics.cpu.perCore.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {metrics.cpu.perCore.map((corePct, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono text-zinc-400">
                          C{idx}
                        </span>
                        <span className="font-mono tabular-nums text-zinc-100">
                          {corePct.toFixed(0)}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <motion.div
                          className="h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300"
                          initial={false}
                          animate={{
                            width: `${Math.max(2, Math.min(100, corePct))}%`,
                          }}
                          transition={{ type: 'spring', stiffness: 140, damping: 24 }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* CPU time breakdown: User / System / I/O Wait / Steal */}
              <dl className="grid grid-cols-4 gap-1.5 text-center text-[11px] tabular-nums">
                {[
                  {
                    label: 'User',
                    val: metrics.cpu.breakdown.user,
                    warn: false,
                  },
                  {
                    label: 'Sys',
                    val: metrics.cpu.breakdown.system,
                    warn: false,
                  },
                  {
                    label: 'I/O Wait',
                    val: metrics.cpu.breakdown.iowait,
                    warn: metrics.cpu.breakdown.iowait >= 3,
                  },
                  {
                    label: 'Steal',
                    val: metrics.cpu.breakdown.steal,
                    warn: metrics.cpu.breakdown.steal >= 2,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-white/8 bg-white/[0.025] px-1.5 py-1.5"
                  >
                    <dt className="text-[10px] text-zinc-400">{item.label}</dt>
                    <dd
                      className={`mt-0.5 font-mono font-medium ${
                        item.warn ? 'text-amber-300' : 'text-zinc-200'
                      }`}
                    >
                      {item.val.toFixed(1)}%
                    </dd>
                  </div>
                ))}
              </dl>

              <LiveSparkline values={liveCpuTrail} />
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 1 RIGHT (7 cols): Memory Card with 3-segment App / Cache / Free bar */}
        <motion.div
          className="md:col-span-6 lg:col-span-7"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.04 }}
        >
          <Card className="h-full">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-16 -right-12 h-56 w-56 rounded-full bg-violet-400/15 blur-3xl"
            />
            <CardHeader className="relative z-10">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-violet-300">
                  <MemoryStick className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Memory</CardTitle>
                  <CardDescription>
                    App RAM, Linux page cache/buffers, and free memory
                  </CardDescription>
                </div>
              </div>
              <Badge variant="violet" className="tabular-nums">
                {formatBytes(metrics.memory.usedBytes)} /{' '}
                {formatBytes(metrics.memory.totalBytes)}
              </Badge>
            </CardHeader>

            <CardContent className="relative z-10 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-4xl font-semibold tracking-tight tabular-nums text-white">
                  {metrics.memory.percent.toFixed(1)}
                  <span className="ml-0.5 text-xl font-medium text-zinc-400">
                    %
                  </span>
                </p>
                <p className="text-xs tabular-nums text-zinc-300">
                  Available:{' '}
                  <span className="font-mono text-white">
                    {formatBytes(metrics.memory.availableBytes)}
                  </span>
                </p>
              </div>

              {/* 3-segment bar: Active/Apps + Cache/Buffers + Free */}
              <div className="flex h-3 w-full overflow-hidden rounded-full border border-white/10 bg-white/[0.06] p-[1px]">
                <motion.div
                  className="h-full rounded-l-full bg-gradient-to-r from-violet-400 to-fuchsia-400"
                  initial={false}
                  animate={{ width: `${appPct}%` }}
                  transition={{ type: 'spring', stiffness: 120, damping: 22 }}
                  title={`Apps / Active: ${formatBytes(metrics.memory.appBytes)}`}
                />
                <motion.div
                  className="h-full bg-sky-400/75"
                  initial={false}
                  animate={{ width: `${cachePct}%` }}
                  transition={{ type: 'spring', stiffness: 120, damping: 22 }}
                  title={`Cache & Buffers: ${formatBytes(metrics.memory.cacheBuffersBytes)}`}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-4">
                <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <span className="h-2 w-2 rounded-full bg-violet-400" />
                    Apps
                  </span>
                  <p className="mt-0.5 font-mono text-zinc-100">
                    {formatBytes(metrics.memory.appBytes)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <span className="h-2 w-2 rounded-full bg-sky-400/80" />
                    Cache/Buf
                  </span>
                  <p className="mt-0.5 font-mono text-zinc-100">
                    {formatBytes(metrics.memory.cacheBuffersBytes)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <span className="h-2 w-2 rounded-full bg-zinc-500" />
                    Free
                  </span>
                  <p className="mt-0.5 font-mono text-zinc-100">
                    {formatBytes(metrics.memory.freeBytes)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                  <span className="text-[11px] text-zinc-400">Swap</span>
                  <p className="mt-0.5 font-mono text-zinc-100">
                    {metrics.memory.swapTotalBytes > 0
                      ? `${formatBytes(metrics.memory.swapUsedBytes)}`
                      : 'None'}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 2 MID (4 cols): Disk Capacity + Live Disk I/O Read/Write */}
        <motion.div
          className="md:col-span-3 lg:col-span-4"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.08 }}
        >
          <Card className="flex h-full flex-col justify-between">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-emerald-300">
                  <HardDrive className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Disk ({metrics.disk.mount})</CardTitle>
                  <CardDescription>
                    {metrics.disk.devices.length > 0
                      ? `Volume · ${metrics.disk.devices.join(', ')}`
                      : 'Root volume'}
                  </CardDescription>
                </div>
              </div>
              <Badge variant="live" className="tabular-nums">
                {metrics.disk.percent.toFixed(1)}%
              </Badge>
            </CardHeader>

            <CardContent className="space-y-3">
              <p className="text-2xl font-semibold tracking-tight tabular-nums text-white">
                {formatBytes(metrics.disk.usedBytes)}{' '}
                <span className="text-sm font-normal text-zinc-400">
                  / {formatBytes(metrics.disk.totalBytes)}
                </span>
              </p>
              <GlassMeter
                percent={metrics.disk.percent}
                gradientClass="bg-gradient-to-r from-emerald-400 to-teal-300"
                glowColor="rgba(52, 211, 153, 0.4)"
              />
              <div className="grid grid-cols-2 gap-2 pt-0.5 text-xs tabular-nums">
                <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                  <span className="text-[10px] text-zinc-400 uppercase">
                    Read I/O
                  </span>
                  <p className="font-mono text-sky-300">
                    {formatBytesPerSec(metrics.disk.readBytesPerSec)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                  <span className="text-[10px] text-zinc-400 uppercase">
                    Write I/O
                  </span>
                  <p className="font-mono text-emerald-300">
                    {formatBytesPerSec(metrics.disk.writeBytesPerSec)}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 2 RIGHT (3 cols): Load Average */}
        <motion.div
          className="md:col-span-3 lg:col-span-3"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.12 }}
        >
          <Card className="flex h-full flex-col justify-between">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-amber-300">
                  <Activity className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Load</CardTitle>
                  <CardDescription>1m · 5m · 15m</CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-3">
              <dl className="grid grid-cols-3 gap-2">
                {[
                  { label: '1m', val: metrics.load.one },
                  { label: '5m', val: metrics.load.five },
                  { label: '15m', val: metrics.load.fifteen },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-white/8 bg-white/[0.03] px-2 py-2 text-center"
                  >
                    <dt className="text-[11px] text-zinc-400">{item.label}</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-white">
                      {item.val.toFixed(2)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs tabular-nums text-zinc-400">
                {(
                  (metrics.load.one / Math.max(1, metrics.cpu.cores)) *
                  100
                ).toFixed(0)}
                % of {metrics.cpu.cores}-core capacity
              </p>
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 3 LEFT (7 cols): Network I/O */}
        <motion.div
          className="md:col-span-6 lg:col-span-7"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.16 }}
        >
          <Card className="flex h-full flex-col justify-between">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-cyan-300">
                  <Network className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Network I/O</CardTitle>
                  <CardDescription>
                    Physical NIC throughput · virtual tunnels excluded from total
                  </CardDescription>
                </div>
              </div>
              <Badge variant="sky" className="tabular-nums">
                {metrics.network.interfaces.length}{' '}
                {metrics.network.interfaces.length === 1 ? 'iface' : 'ifaces'}
              </Badge>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-3.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="inline-flex items-center gap-1.5">
                      <ArrowDownLeft className="h-3.5 w-3.5 text-sky-300" />
                      Download (RX)
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      Total {formatBytes(metrics.network.rxBytes)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-white">
                    {formatBytesPerSec(metrics.network.rxBytesPerSec)}
                  </p>
                </div>

                <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-3.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="inline-flex items-center gap-1.5">
                      <ArrowUpRight className="h-3.5 w-3.5 text-emerald-300" />
                      Upload (TX)
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      Total {formatBytes(metrics.network.txBytes)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-white">
                    {formatBytesPerSec(metrics.network.txBytesPerSec)}
                  </p>
                </div>
              </div>

              {metrics.network.interfaces.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium tracking-wider text-zinc-400 uppercase">
                    Interfaces (since boot)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {metrics.network.interfaces.map((iface) => (
                      <Badge
                        key={iface.name}
                        variant={iface.kind === 'physical' ? 'sky' : 'default'}
                        className="font-mono text-[11px] tabular-nums"
                      >
                        <span className="text-zinc-100">{iface.name}</span>
                        <span className="text-zinc-400">
                          ({iface.kind === 'physical' ? 'NIC' : 'virtual'})
                        </span>
                        <span>
                          ↓{formatBytes(iface.rxBytes)} · ↑
                          {formatBytes(iface.txBytes)}
                        </span>
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 3 RIGHT (5 cols): Uptime & Systemd Health */}
        <motion.div
          className="md:col-span-6 lg:col-span-5"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.2 }}
        >
          <Card className="flex h-full flex-col justify-between">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-sky-200">
                  <Clock className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Uptime &amp; Services</CardTitle>
                  <CardDescription className="font-mono">
                    {metrics.hostname} · Linux {metrics.kernel}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              <p className="text-3xl font-semibold tracking-tight tabular-nums text-white">
                {formatUptime(metrics.uptimeSeconds)}
              </p>

              {/* Systemd Health interactive summary */}
              {metrics.systemd.available ? (
                <button
                  type="button"
                  onClick={() => setSystemdOpen(true)}
                  className="group flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-left transition hover:border-white/20 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
                >
                  <div className="flex items-center gap-2.5">
                    {metrics.systemd.failedCount === 0 ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-400" />
                    )}
                    <div>
                      <p className="text-xs font-medium text-zinc-100">
                        systemd services
                      </p>
                      <p className="font-mono text-[11px] tabular-nums text-zinc-400">
                        {metrics.systemd.running} running ·{' '}
                        {metrics.systemd.active} active
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant={
                        metrics.systemd.failedCount === 0 ? 'live' : 'amber'
                      }
                      className="tabular-nums"
                    >
                      {metrics.systemd.failedCount} failed
                    </Badge>
                    <ChevronRight className="h-3.5 w-3.5 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
                  </div>
                </button>
              ) : (
                <Badge className="font-mono text-[11px]">
                  systemd unavailable in this environment
                </Badge>
              )}
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 4 LEFT (5 cols): Linux Pressure Stall Information (PSI) */}
        <motion.div
          className="md:col-span-6 lg:col-span-5"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.24 }}
        >
          <Card className="flex h-full flex-col justify-between">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-emerald-300">
                  <Gauge className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Pressure Stall (PSI)</CardTitle>
                  <CardDescription>
                    % of time tasks waited on CPU, RAM, or I/O
                  </CardDescription>
                </div>
              </div>
              <Badge variant="live">10s · 60s · 5m</Badge>
            </CardHeader>

            <CardContent className="space-y-3">
              {metrics.pressure.available ? (
                pressureRows.map((row) => {
                  const tone = pressureTone(row.data.avg10);
                  const barPct = Math.min(100, row.data.avg10);
                  return (
                    <div
                      key={row.label}
                      className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-200">
                          {row.label}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                          <span className={`font-semibold ${tone.text}`}>
                            {row.data.avg10.toFixed(2)}%
                          </span>
                          {' · '}
                          {row.data.avg60.toFixed(2)}%{' · '}
                          {row.data.avg300.toFixed(2)}%
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <motion.div
                          className={`h-full rounded-full ${tone.bar}`}
                          initial={false}
                          animate={{ width: `${Math.max(1.5, barPct)}%` }}
                          transition={{
                            type: 'spring',
                            stiffness: 140,
                            damping: 24,
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-zinc-400">
                  Kernel PSI counters are not exposed on this host.
                </p>
              )}
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 4 RIGHT (7 cols): Listening Ports & Active TCP Connections */}
        <motion.div
          className="md:col-span-6 lg:col-span-7"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.28 }}
        >
          <Card className="flex h-full flex-col justify-between">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-sky-300">
                  <RadioTower className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Listening Ports &amp; TCP</CardTitle>
                  <CardDescription>
                    Open TCP sockets via ss -tlpnH
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge variant="sky" className="tabular-nums">
                  {metrics.ports.establishedTcp} TCP active
                </Badge>
                <Badge className="tabular-nums">
                  {metrics.ports.listening.length} open
                </Badge>
              </div>
            </CardHeader>

            <CardContent>
              {metrics.ports.listening.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  No listening TCP sockets reported.
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto pr-1">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[10px] tracking-wider text-zinc-400 uppercase">
                        <th className="pb-2 pr-3 font-medium">Port</th>
                        <th className="pb-2 pr-3 font-medium">Bind</th>
                        <th className="pb-2 pr-3 font-medium">Scope</th>
                        <th className="pb-2 text-right font-medium">Process</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/6">
                      {metrics.ports.listening.map((item) => {
                        const scopeBadge =
                          item.scope === 'all'
                            ? { variant: 'amber' as const, label: 'All (0.0.0.0)' }
                            : item.scope === 'tailscale'
                              ? { variant: 'sky' as const, label: 'Tailscale' }
                              : item.scope === 'local'
                                ? { variant: 'default' as const, label: 'Local' }
                                : { variant: 'default' as const, label: 'Host' };

                        return (
                          <tr
                            key={`${item.port}-${item.address}-${item.process ?? ''}`}
                            className="text-zinc-200"
                          >
                            <td className="py-1.5 pr-3 font-mono font-semibold tabular-nums text-white">
                              :{item.port}
                            </td>
                            <td className="max-w-[140px] truncate py-1.5 pr-3 font-mono text-[11px] text-zinc-400">
                              {item.address}
                            </td>
                            <td className="py-1.5 pr-3">
                              <Badge
                                variant={scopeBadge.variant}
                                className="px-2 py-0 text-[10px]"
                              >
                                {scopeBadge.label}
                              </Badge>
                            </td>
                            <td className="max-w-[140px] truncate py-1.5 text-right font-mono text-[11px] text-zinc-300">
                              {item.process ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>

        {/* ROW 5 (12 cols): Top 5 Processes */}
        <motion.div
          className="md:col-span-6 lg:col-span-12"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ y: -2 }}
          transition={{ ...cardSpring, delay: 0.32 }}
        >
          <Card className="h-full">
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-zinc-200">
                  <Terminal className="h-4 w-4" />
                </span>
                <div>
                  <CardTitle>Top 5 Processes</CardTitle>
                  <CardDescription>
                    Click a row to inspect live process details
                  </CardDescription>
                </div>
              </div>
              <Badge>CPU · Mem</Badge>
            </CardHeader>

            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-[11px] tracking-wider text-zinc-400 uppercase">
                      <th className="pb-2.5 pr-3 font-medium">PID</th>
                      <th className="pb-2.5 pr-3 font-medium">Command</th>
                      <th className="pb-2.5 pr-3 text-right font-medium">
                        CPU %
                      </th>
                      <th className="pb-2.5 pr-3 text-right font-medium">
                        Mem %
                      </th>
                      <th className="pb-2.5 pr-2 text-right font-medium">
                        RSS
                      </th>
                      <th className="w-6 pb-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {metrics.topProcesses.map((proc) => (
                      <tr
                        key={proc.pid}
                        onClick={() => setSelectedPid(proc.pid)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedPid(proc.pid);
                          }
                        }}
                        tabIndex={0}
                        role="button"
                        aria-label={`Inspect process ${proc.command} PID ${proc.pid}`}
                        className="group cursor-pointer text-zinc-200 transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.08] focus-visible:outline-none"
                      >
                        <td className="py-2.5 pr-3 font-mono text-xs tabular-nums text-zinc-400">
                          {proc.pid}
                        </td>
                        <td className="max-w-[220px] truncate py-2.5 pr-3 font-mono text-xs font-medium text-zinc-50">
                          {proc.command}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-xs tabular-nums text-sky-300">
                          {proc.cpuPercent.toFixed(1)}%
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-xs tabular-nums text-violet-300">
                          {proc.memPercent.toFixed(1)}%
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono text-xs tabular-nums text-zinc-300">
                          {formatBytes(proc.rssBytes)}
                        </td>
                        <td className="py-2.5 text-right text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200">
                          <ChevronRight className="inline h-3.5 w-3.5" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </section>

      {/* Process Detail Dialog */}
      <Dialog
        open={selectedPid !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedPid(null);
        }}
      >
        <DialogContent open={selectedPid !== null}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-mono">
              <Terminal className="h-4 w-4 text-sky-300" />
              {selectedProcess ? selectedProcess.command : `PID ${selectedPid}`}
            </DialogTitle>
            <DialogDescription>
              {selectedProcess
                ? `Live telemetry for PID ${selectedProcess.pid} on ${metrics.hostname}`
                : 'This process is no longer in the top 5.'}
            </DialogDescription>
          </DialogHeader>

          {selectedProcess && (
            <div className="mt-5 space-y-4">
              <dl className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                  <dt className="text-[11px] text-zinc-400">Process ID</dt>
                  <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                    {selectedProcess.pid}
                  </dd>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                  <dt className="text-[11px] text-zinc-400">CPU Usage</dt>
                  <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-sky-300">
                    {selectedProcess.cpuPercent.toFixed(1)}%
                  </dd>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                  <dt className="text-[11px] text-zinc-400">Resident Memory</dt>
                  <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-violet-300">
                    {formatBytes(selectedProcess.rssBytes)}
                  </dd>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                  <dt className="text-[11px] text-zinc-400">Share of VM RAM</dt>
                  <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-100">
                    {memShareOfVm.toFixed(2)}%
                  </dd>
                </div>
              </dl>

              <p className="text-xs text-zinc-400">
                Values refresh live every 2 seconds over Server-Sent Events while
                this process remains in the top 5.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Systemd Services Health Dialog */}
      <Dialog open={systemdOpen} onOpenChange={setSystemdOpen}>
        <DialogContent open={systemdOpen}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              systemd Service Health
            </DialogTitle>
            <DialogDescription>
              Live unit summary from systemctl on {metrics.hostname}
            </DialogDescription>
          </DialogHeader>

          <div className="mt-5 space-y-4">
            <dl className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                <dt className="text-[11px] text-zinc-400">Running</dt>
                <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                  {metrics.systemd.running}
                </dd>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                <dt className="text-[11px] text-zinc-400">Active</dt>
                <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-sky-300">
                  {metrics.systemd.active}
                </dd>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                <dt className="text-[11px] text-zinc-400">Failed</dt>
                <dd
                  className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                    metrics.systemd.failedCount === 0
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }`}
                >
                  {metrics.systemd.failedCount}
                </dd>
              </div>
            </dl>

            {metrics.systemd.failed.length === 0 ? (
              <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                All loaded systemd services are healthy — zero failed units.
              </div>
            ) : (
              <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                {metrics.systemd.failed.map((svc) => (
                  <div
                    key={svc.name}
                    className="rounded-xl border border-amber-400/25 bg-amber-400/10 p-3 text-xs"
                  >
                    <p className="font-mono font-semibold text-amber-200">
                      {svc.name}
                    </p>
                    <p className="mt-0.5 text-zinc-300">{svc.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
