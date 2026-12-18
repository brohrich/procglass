import { BarChart3, Info, LayoutGrid, Server } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { OverviewTab } from '@/components/OverviewTab';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  apiClient,
  subscribeMetricsStream,
  type StreamStatus,
  type SystemMetrics,
} from '@/lib/api';
import { formatBytes, formatClock } from '@/lib/format';

const HistoryTab = lazy(() =>
  import('@/components/HistoryTab').then((module) => ({
    default: module.HistoryTab,
  })),
);

type TabId = 'overview' | 'history';

const MAX_TRAIL_POINTS = 24;

const TABS: { id: TabId; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'history', label: 'History', icon: BarChart3 },
];

function BrandMark() {
  return (
    <svg
      viewBox="0 0 32 32"
      className="h-5 w-5"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="pgBrandGrad" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="55%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#a78bfa" />
        </linearGradient>
      </defs>
      <rect
        x="3.5"
        y="3.5"
        width="25"
        height="25"
        rx="7.5"
        fill="rgba(56,189,248,0.12)"
        stroke="url(#pgBrandGrad)"
        strokeWidth="1.75"
      />
      <path
        d="M8.5 18.5H12L14.5 11.5L17.5 21L20 15.5H23.5"
        stroke="url(#pgBrandGrad)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [liveCpuTrail, setLiveCpuTrail] = useState<number[]>([]);
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);

  useEffect(() => {
    let active = true;

    function applySnapshot(snapshot: SystemMetrics) {
      setMetrics(snapshot);
      setError(null);
      setLiveCpuTrail((prev) =>
        [...prev, snapshot.cpu.percent].slice(-MAX_TRAIL_POINTS),
      );
    }

    async function loadInitial() {
      try {
        const res = await apiClient.api.metrics.current.$get();
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const snapshot = await res.json();
        if (active) {
          applySnapshot(snapshot);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load metrics',
          );
        }
      }
    }

    void loadInitial();

    const unsubscribe = subscribeMetricsStream(
      (snapshot) => {
        if (active) {
          applySnapshot(snapshot);
        }
      },
      (nextStatus) => {
        if (active) {
          setStatus(nextStatus);
        }
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    document.title = metrics?.hostname
      ? `${metrics.hostname} — procglass`
      : 'procglass — Linux VM Dashboard';
  }, [metrics?.hostname]);

  const statusMeta =
    status === 'live'
      ? { variant: 'live' as const, dot: 'bg-emerald-400', label: 'Live' }
      : status === 'reconnecting'
        ? {
            variant: 'amber' as const,
            dot: 'bg-amber-400',
            label: 'Reconnecting',
          }
        : {
            variant: 'default' as const,
            dot: 'bg-zinc-400',
            label: 'Connecting',
          };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-dvh px-3 py-4 sm:px-6 sm:py-8 lg:px-10">
        {/* Outer frosted glass shell */}
        <main className="glass-shell mx-auto flex max-w-6xl flex-col gap-6 rounded-[24px] border border-white/12 border-t-white/25 p-4 backdrop-blur-2xl sm:rounded-[30px] sm:p-6 lg:p-7">
          {/* Top glass navigation bar */}
          <header className="flex flex-col gap-4 border-b border-white/10 pb-5 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center justify-between gap-4 md:justify-start md:gap-8">
              {/* Brand */}
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 border-t-white/30 bg-white/10 shadow-inner">
                  <BrandMark />
                </div>
                <div>
                  <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
                    {metrics?.hostname ?? 'procglass'}
                  </h1>
                  <p className="text-[11px] text-zinc-400">
                    {metrics
                      ? `Linux ${metrics.kernel} · ${metrics.arch}`
                      : 'Linux VM telemetry'}
                  </p>
                </div>
              </div>

              {/* Tabs with shared layoutId indicator */}
              <nav
                role="tablist"
                aria-label="Dashboard sections"
                className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/25 p-1"
              >
                {TABS.map((tab) => {
                  const Icon = tab.icon;
                  const isSelected = tab.id === activeTab;
                  return (
                    <motion.button
                      key={tab.id}
                      role="tab"
                      aria-selected={isSelected}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => setActiveTab(tab.id)}
                      className={`relative inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 sm:text-sm ${
                        isSelected
                          ? 'text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="active-nav-tab"
                          transition={{
                            type: 'spring',
                            stiffness: 440,
                            damping: 32,
                          }}
                          className="absolute inset-0 rounded-full border border-white/15 border-t-white/30 bg-white/14 shadow-sm"
                        />
                      )}
                      <Icon className="relative z-10 h-3.5 w-3.5" />
                      <span className="relative z-10">{tab.label}</span>
                    </motion.button>
                  );
                })}
              </nav>
            </div>

            {/* Right-side live status + host info dialog trigger */}
            <div className="flex items-center justify-between gap-2.5 md:justify-end">
              <div className="flex items-center gap-2.5">
                <Badge variant={statusMeta.variant} className="py-1">
                  <span className="relative flex h-2 w-2">
                    {status === 'live' && (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                    )}
                    <span
                      className={`relative inline-flex h-2 w-2 rounded-full ${statusMeta.dot}`}
                    />
                  </span>
                  {statusMeta.label}
                </Badge>

                {metrics && (
                  <span className="font-mono text-xs tabular-nums text-zinc-400">
                    {formatClock(metrics.recordedAt)}
                  </span>
                )}
              </div>

              <motion.button
                type="button"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.94 }}
                onClick={() => setInfoOpen(true)}
                aria-label="Open VM system details"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/12 border-t-white/25 bg-white/8 text-zinc-200 transition hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
              >
                <Info className="h-4 w-4" />
              </motion.button>
            </div>
          </header>

          {/* Animated tab content */}
          <AnimatePresence mode="wait">
            {activeTab === 'overview' ? (
              <motion.div
                key="overview"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                {error && !metrics ? (
                  <Card className="border-red-500/30 bg-red-950/35 p-6 text-sm text-red-200">
                    Unable to read VM metrics: {error}
                  </Card>
                ) : !metrics ? (
                  <Card className="p-6 text-sm text-zinc-400">
                    Connecting to live VM metrics…
                  </Card>
                ) : (
                  <OverviewTab metrics={metrics} liveCpuTrail={liveCpuTrail} />
                )}
              </motion.div>
            ) : (
              <motion.div
                key="history"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                <Suspense
                  fallback={
                    <Card className="p-6 text-sm text-zinc-400">
                      Loading history charts…
                    </Card>
                  }
                >
                  <HistoryTab />
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      {/* Smooth VM System Details Dialog */}
      <Dialog open={infoOpen} onOpenChange={setInfoOpen}>
        <DialogContent open={infoOpen}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Server className="h-4 w-4 text-sky-300" />
              Host &amp; Telemetry Info
            </DialogTitle>
            <DialogDescription>
              Real-time Linux host specifications and storage policy
            </DialogDescription>
          </DialogHeader>

          <dl className="mt-5 space-y-2.5 text-xs">
            {[
              { label: 'Hostname', value: metrics?.hostname ?? '—' },
              {
                label: 'Kernel',
                value: metrics ? `Linux ${metrics.kernel} (${metrics.arch})` : '—',
              },
              {
                label: 'Processor',
                value: metrics
                  ? `${metrics.cpu.model} (${metrics.cpu.cores} cores)`
                  : '—',
              },
              {
                label: 'Total RAM',
                value: metrics ? formatBytes(metrics.memory.totalBytes) : '—',
              },
              {
                label: 'Root Volume',
                value: metrics ? formatBytes(metrics.disk.totalBytes) : '—',
              },
              { label: 'Live stream', value: 'Server-Sent Events · every 2s' },
              {
                label: 'SQLite history',
                value: './data/app.db · 10s sampling · 90-day retention',
              },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-start justify-between gap-4 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5"
              >
                <dt className="shrink-0 text-zinc-400">{row.label}</dt>
                <dd className="text-right font-mono tabular-nums text-zinc-100">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </MotionConfig>
  );
}
