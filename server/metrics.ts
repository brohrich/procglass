import { execFile } from 'node:child_process';
import { readdir, readFile, readlink, statfs } from 'node:fs/promises';
import os from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ProcessMetric {
  pid: number;
  command: string;
  cpuPercent: number;
  memPercent: number;
  rssBytes: number;
}

export interface NetworkInterfaceMetric {
  name: string;
  kind: 'physical' | 'virtual';
  rxBytes: number;
  txBytes: number;
}

export interface ListeningPort {
  port: number;
  address: string;
  scope: 'all' | 'tailscale' | 'local' | 'other';
  process: string | null;
  pid: number | null;
}

export interface PressureMetric {
  avg10: number;
  avg60: number;
  avg300: number;
}

export interface SystemdServiceInfo {
  name: string;
  state: string;
  description: string;
}

export interface SystemMetrics {
  recordedAt: number;
  hostname: string;
  kernel: string;
  arch: string;
  cpu: {
    percent: number;
    cores: number;
    model: string;
    perCore: number[];
    breakdown: {
      user: number;
      system: number;
      iowait: number;
      steal: number;
    };
  };
  memory: {
    usedBytes: number;
    totalBytes: number;
    availableBytes: number;
    freeBytes: number;
    cacheBuffersBytes: number;
    appBytes: number;
    percent: number;
    swapUsedBytes: number;
    swapTotalBytes: number;
  };
  disk: {
    mount: string;
    usedBytes: number;
    totalBytes: number;
    availableBytes: number;
    percent: number;
    readBytesPerSec: number;
    writeBytesPerSec: number;
    devices: string[];
  };
  network: {
    rxBytes: number;
    txBytes: number;
    rxBytesPerSec: number;
    txBytesPerSec: number;
    interfaces: NetworkInterfaceMetric[];
  };
  ports: {
    establishedTcp: number;
    listening: ListeningPort[];
  };
  pressure: {
    available: boolean;
    cpu: PressureMetric;
    memory: PressureMetric;
    io: PressureMetric;
  };
  systemd: {
    available: boolean;
    running: number;
    active: number;
    failedCount: number;
    failed: SystemdServiceInfo[];
  };
  load: {
    one: number;
    five: number;
    fifteen: number;
  };
  uptimeSeconds: number;
  topProcesses: ProcessMetric[];
}

interface CpuTimes {
  user: number;
  system: number;
  idle: number;
  iowait: number;
  steal: number;
  total: number;
}

interface AllCpuSample {
  aggregate: CpuTimes;
  cores: CpuTimes[];
}

interface CpuState {
  percent: number;
  perCore: number[];
  breakdown: SystemMetrics['cpu']['breakdown'];
}

let lastCpuSample: AllCpuSample | null = null;
let lastCpuState: CpuState = {
  percent: 0,
  perCore: [],
  breakdown: { user: 0, system: 0, iowait: 0, steal: 0 },
};

interface NetworkSample {
  rxBytes: number;
  txBytes: number;
  at: number;
}

let lastNetworkSample: NetworkSample | null = null;
let lastNetworkRates = { rxBytesPerSec: 0, txBytesPerSec: 0 };

interface DiskIoSample {
  readBytes: number;
  writeBytes: number;
  at: number;
}

let lastDiskIoSample: DiskIoSample | null = null;
let lastDiskIoRates = { readBytesPerSec: 0, writeBytesPerSec: 0 };

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseCpuLine(line: string): CpuTimes {
  const parts = line.trim().split(/\s+/).slice(1).map(Number);

  const user = (parts[0] ?? 0) + (parts[1] ?? 0); // user + nice
  const system = (parts[2] ?? 0) + (parts[5] ?? 0) + (parts[6] ?? 0); // sys + irq + softirq
  const idle = parts[3] ?? 0;
  const iowait = parts[4] ?? 0;
  const steal = parts[7] ?? 0;
  const total = user + system + idle + iowait + steal;

  return { user, system, idle, iowait, steal, total };
}

async function readAllCpuSamples(): Promise<AllCpuSample> {
  const raw = await readFile('/proc/stat', 'utf8');
  const lines = raw.split('\n');

  let aggregate: CpuTimes = {
    user: 0,
    system: 0,
    idle: 0,
    iowait: 0,
    steal: 0,
    total: 0,
  };
  const cores: CpuTimes[] = [];

  for (const line of lines) {
    if (line.startsWith('cpu ')) {
      aggregate = parseCpuLine(line);
    } else if (/^cpu\d+\s/.test(line)) {
      cores.push(parseCpuLine(line));
    } else if (cores.length > 0) {
      break;
    }
  }

  return { aggregate, cores };
}

function computeCpuTimesDelta(prev: CpuTimes, curr: CpuTimes): {
  percent: number;
  user: number;
  system: number;
  iowait: number;
  steal: number;
} | null {
  const deltaTotal = curr.total - prev.total;
  if (deltaTotal <= 0) return null;

  const deltaIdle = Math.max(0, curr.idle - prev.idle);
  const deltaIowait = Math.max(0, curr.iowait - prev.iowait);
  const deltaUser = Math.max(0, curr.user - prev.user);
  const deltaSystem = Math.max(0, curr.system - prev.system);
  const deltaSteal = Math.max(0, curr.steal - prev.steal);
  const busy = Math.max(0, deltaTotal - deltaIdle - deltaIowait);

  return {
    percent: round1(Math.min(100, (busy / deltaTotal) * 100)),
    user: round1(Math.min(100, (deltaUser / deltaTotal) * 100)),
    system: round1(Math.min(100, (deltaSystem / deltaTotal) * 100)),
    iowait: round1(Math.min(100, (deltaIowait / deltaTotal) * 100)),
    steal: round1(Math.min(100, (deltaSteal / deltaTotal) * 100)),
  };
}

async function readCpuState(): Promise<CpuState> {
  if (lastCpuSample === null) {
    lastCpuSample = await readAllCpuSamples();
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  const current = await readAllCpuSamples();
  const deltaTotal = current.aggregate.total - lastCpuSample.aggregate.total;

  // Avoid noisy spikes if two callers read /proc/stat within a few milliseconds.
  if (deltaTotal >= 20) {
    const agg = computeCpuTimesDelta(lastCpuSample.aggregate, current.aggregate);
    const perCore = current.cores.map((core, idx) => {
      const prev = lastCpuSample?.cores[idx];
      if (!prev) return 0;
      const coreDelta = computeCpuTimesDelta(prev, core);
      return coreDelta?.percent ?? lastCpuState.perCore[idx] ?? 0;
    });

    if (agg) {
      lastCpuState = {
        percent: agg.percent,
        perCore,
        breakdown: {
          user: agg.user,
          system: agg.system,
          iowait: agg.iowait,
          steal: agg.steal,
        },
      };
    }
    lastCpuSample = current;
  }

  return lastCpuState;
}

async function readMemory(): Promise<SystemMetrics['memory']> {
  const raw = await readFile('/proc/meminfo', 'utf8');
  const values = new Map<string, number>();

  for (const line of raw.split('\n')) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s+kB/.exec(line);
    if (match?.[1] && match[2]) {
      values.set(match[1], Number(match[2]) * 1024);
    }
  }

  const totalBytes = values.get('MemTotal') ?? os.totalmem();
  const freeBytes = values.get('MemFree') ?? os.freemem();
  const availableBytes = values.get('MemAvailable') ?? freeBytes;
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const percent = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;

  const buffers = values.get('Buffers') ?? 0;
  const cached = values.get('Cached') ?? 0;
  const sReclaimable = values.get('SReclaimable') ?? 0;
  const rawCacheBuffers = buffers + cached + sReclaimable;
  const cacheBuffersBytes = Math.min(
    rawCacheBuffers,
    Math.max(0, totalBytes - freeBytes),
  );
  const appBytes = Math.max(0, totalBytes - freeBytes - cacheBuffersBytes);

  const swapTotalBytes = values.get('SwapTotal') ?? 0;
  const swapFreeBytes = values.get('SwapFree') ?? 0;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);

  return {
    usedBytes,
    totalBytes,
    availableBytes,
    freeBytes,
    cacheBuffersBytes,
    appBytes,
    percent,
    swapUsedBytes,
    swapTotalBytes,
  };
}

async function listWholeBlockDevices(): Promise<Set<string>> {
  try {
    const entries = await readdir('/sys/block');
    return new Set(
      entries.filter(
        (name) =>
          !name.startsWith('loop') &&
          !name.startsWith('ram') &&
          !name.startsWith('sr'),
      ),
    );
  } catch {
    return new Set();
  }
}

async function readDiskIo(): Promise<{
  readBytesPerSec: number;
  writeBytesPerSec: number;
  devices: string[];
}> {
  try {
    const [wholeDevices, raw] = await Promise.all([
      listWholeBlockDevices(),
      readFile('/proc/diskstats', 'utf8'),
    ]);

    let readSectors = 0;
    let writeSectors = 0;
    const activeDevices: string[] = [];

    for (const line of raw.split('\n')) {
      const fields = line.trim().split(/\s+/);
      const name = fields[2];
      if (!name || !wholeDevices.has(name)) continue;

      const sectorsRead = Number(fields[5] ?? 0);
      const sectorsWritten = Number(fields[9] ?? 0);
      if (!Number.isFinite(sectorsRead) || !Number.isFinite(sectorsWritten)) {
        continue;
      }

      activeDevices.push(name);
      readSectors += sectorsRead;
      writeSectors += sectorsWritten;
    }

    const readBytes = readSectors * 512;
    const writeBytes = writeSectors * 512;
    const now = Date.now();

    if (lastDiskIoSample === null) {
      lastDiskIoSample = { readBytes, writeBytes, at: now };
    } else {
      const elapsedMs = now - lastDiskIoSample.at;
      if (elapsedMs >= 250) {
        const elapsedSec = elapsedMs / 1_000;
        const deltaRead = Math.max(0, readBytes - lastDiskIoSample.readBytes);
        const deltaWrite = Math.max(0, writeBytes - lastDiskIoSample.writeBytes);
        lastDiskIoRates = {
          readBytesPerSec: Math.round(deltaRead / elapsedSec),
          writeBytesPerSec: Math.round(deltaWrite / elapsedSec),
        };
        lastDiskIoSample = { readBytes, writeBytes, at: now };
      }
    }

    return {
      readBytesPerSec: lastDiskIoRates.readBytesPerSec,
      writeBytesPerSec: lastDiskIoRates.writeBytesPerSec,
      devices: activeDevices.sort(),
    };
  } catch {
    return { readBytesPerSec: 0, writeBytesPerSec: 0, devices: [] };
  }
}

async function readDisk(mount = '/'): Promise<SystemMetrics['disk']> {
  const [stats, io] = await Promise.all([statfs(mount), readDiskIo()]);
  const totalBytes = stats.blocks * stats.bsize;
  const usedBytes = Math.max(0, (stats.blocks - stats.bfree) * stats.bsize);
  const availableBytes = stats.bavail * stats.bsize;
  const percent = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;

  return {
    mount,
    usedBytes,
    totalBytes,
    availableBytes,
    percent,
    readBytesPerSec: io.readBytesPerSec,
    writeBytesPerSec: io.writeBytesPerSec,
    devices: io.devices,
  };
}

async function classifyInterface(
  name: string,
): Promise<'physical' | 'virtual'> {
  try {
    const target = await readlink(`/sys/class/net/${name}`);
    return target.includes('/virtual/') ? 'virtual' : 'physical';
  } catch {
    return 'physical';
  }
}

async function readNetwork(): Promise<SystemMetrics['network']> {
  const raw = await readFile('/proc/net/dev', 'utf8');
  const lines = raw.split('\n').slice(2);
  const parsed: Array<{ name: string; rxBytes: number; txBytes: number }> = [];

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const name = line.slice(0, colonIdx).trim();
    if (!name || name === 'lo') continue;

    const fields = line.slice(colonIdx + 1).trim().split(/\s+/);
    const ifaceRx = Number(fields[0] ?? 0);
    const ifaceTx = Number(fields[8] ?? 0);

    if (!Number.isFinite(ifaceRx) || !Number.isFinite(ifaceTx)) continue;
    parsed.push({ name, rxBytes: ifaceRx, txBytes: ifaceTx });
  }

  const interfaces: NetworkInterfaceMetric[] = await Promise.all(
    parsed.map(async (item) => ({
      ...item,
      kind: await classifyInterface(item.name),
    })),
  );

  // Sort physical NICs first, then virtual interfaces alphabetically.
  interfaces.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'physical' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  // Sum physical NICs only to avoid double-counting virtual tunnels (e.g. tailscale0 over enp5s0).
  const physical = interfaces.filter((iface) => iface.kind === 'physical');
  const counted = physical.length > 0 ? physical : interfaces;

  let rxBytes = 0;
  let txBytes = 0;
  for (const iface of counted) {
    rxBytes += iface.rxBytes;
    txBytes += iface.txBytes;
  }

  const now = Date.now();
  if (lastNetworkSample === null) {
    lastNetworkSample = { rxBytes, txBytes, at: now };
  } else {
    const elapsedMs = now - lastNetworkSample.at;
    if (elapsedMs >= 250) {
      const elapsedSec = elapsedMs / 1_000;
      const deltaRx = Math.max(0, rxBytes - lastNetworkSample.rxBytes);
      const deltaTx = Math.max(0, txBytes - lastNetworkSample.txBytes);
      lastNetworkRates = {
        rxBytesPerSec: Math.round(deltaRx / elapsedSec),
        txBytesPerSec: Math.round(deltaTx / elapsedSec),
      };
      lastNetworkSample = { rxBytes, txBytes, at: now };
    }
  }

  return {
    rxBytes,
    txBytes,
    rxBytesPerSec: lastNetworkRates.rxBytesPerSec,
    txBytesPerSec: lastNetworkRates.txBytesPerSec,
    interfaces,
  };
}

function classifyBindAddress(address: string): ListeningPort['scope'] {
  if (
    address === '0.0.0.0' ||
    address === '*' ||
    address === '[::]' ||
    address === '::'
  ) {
    return 'all';
  }
  if (address.includes('%tailscale') || address.startsWith('100.')) {
    return 'tailscale';
  }
  if (
    address.startsWith('127.') ||
    address === '[::1]' ||
    address === '::1' ||
    address.includes('%lo')
  ) {
    return 'local';
  }
  return 'other';
}

async function readPorts(): Promise<SystemMetrics['ports']> {
  try {
    const [listenRes, estabRes] = await Promise.all([
      execFileAsync('ss', ['-tlpnH']),
      execFileAsync('ss', ['-tnH', 'state', 'established']),
    ]);

    const seen = new Set<string>();
    const listening: ListeningPort[] = [];

    for (const line of listenRes.stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const fields = trimmed.split(/\s+/);
      const localAddrPort = fields[3];
      if (!localAddrPort) continue;

      const lastColon = localAddrPort.lastIndexOf(':');
      if (lastColon === -1) continue;

      const rawAddr = localAddrPort.slice(0, lastColon);
      const port = Number(localAddrPort.slice(lastColon + 1));
      if (!Number.isFinite(port)) continue;

      const scope = classifyBindAddress(rawAddr);
      const userMatch = /users:\(\("([^"]+)",pid=(\d+)/.exec(trimmed);
      const process = userMatch?.[1] ?? null;
      const pid = userMatch?.[2] ? Number(userMatch[2]) : null;

      // Deduplicate dual-stack 0.0.0.0:22 & [::]:22 on same port+scope+process.
      const dedupeKey = `${port}:${scope}:${process ?? ''}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      listening.push({
        port,
        address: rawAddr.replace(/%.*$/, ''),
        scope,
        process,
        pid,
      });
    }

    const scopeOrder: Record<ListeningPort['scope'], number> = {
      all: 0,
      tailscale: 1,
      other: 2,
      local: 3,
    };

    listening.sort((a, b) => {
      if (scopeOrder[a.scope] !== scopeOrder[b.scope]) {
        return scopeOrder[a.scope] - scopeOrder[b.scope];
      }
      return a.port - b.port;
    });

    const establishedTcp = estabRes.stdout
      .split('\n')
      .filter((line) => line.trim().length > 0).length;

    return { establishedTcp, listening };
  } catch {
    return { establishedTcp: 0, listening: [] };
  }
}

async function readSinglePressure(filePath: string): Promise<PressureMetric> {
  const raw = await readFile(filePath, 'utf8');
  const someLine = raw.split('\n').find((l) => l.startsWith('some ')) ?? '';
  const avg10 = Number(/avg10=([\d.]+)/.exec(someLine)?.[1] ?? 0);
  const avg60 = Number(/avg60=([\d.]+)/.exec(someLine)?.[1] ?? 0);
  const avg300 = Number(/avg300=([\d.]+)/.exec(someLine)?.[1] ?? 0);

  return {
    avg10: round2(avg10),
    avg60: round2(avg60),
    avg300: round2(avg300),
  };
}

async function readPressure(): Promise<SystemMetrics['pressure']> {
  try {
    const [cpu, memory, io] = await Promise.all([
      readSinglePressure('/proc/pressure/cpu'),
      readSinglePressure('/proc/pressure/memory'),
      readSinglePressure('/proc/pressure/io'),
    ]);
    return { available: true, cpu, memory, io };
  } catch {
    const empty: PressureMetric = { avg10: 0, avg60: 0, avg300: 0 };
    return { available: false, cpu: empty, memory: empty, io: empty };
  }
}

async function readSystemd(): Promise<SystemMetrics['systemd']> {
  try {
    const { stdout } = await execFileAsync('systemctl', [
      'list-units',
      '--type=service',
      '--all',
      '--no-legend',
      '--no-pager',
      '--plain',
    ]);

    let running = 0;
    let active = 0;
    const failed: SystemdServiceInfo[] = [];

    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const match = /^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(trimmed);
      if (!match) continue;

      const name = match[1] ?? '';
      const activeState = match[3] ?? '';
      const subState = match[4] ?? '';
      const description = (match[5] ?? '').trim();

      if (activeState === 'active') active += 1;
      if (subState === 'running') running += 1;
      if (activeState === 'failed') {
        failed.push({ name, state: subState, description });
      }
    }

    return {
      available: true,
      running,
      active,
      failedCount: failed.length,
      failed,
    };
  } catch {
    return {
      available: false,
      running: 0,
      active: 0,
      failedCount: 0,
      failed: [],
    };
  }
}

async function readLoad(): Promise<SystemMetrics['load']> {
  const raw = await readFile('/proc/loadavg', 'utf8');
  const parts = raw.trim().split(/\s+/);
  return {
    one: round2(Number(parts[0] ?? 0)),
    five: round2(Number(parts[1] ?? 0)),
    fifteen: round2(Number(parts[2] ?? 0)),
  };
}

async function readUptimeSeconds(): Promise<number> {
  const raw = await readFile('/proc/uptime', 'utf8');
  const seconds = Number(raw.trim().split(/\s+/)[0] ?? os.uptime());
  return Math.floor(seconds);
}

async function readTopProcesses(limit = 5): Promise<ProcessMetric[]> {
  const { stdout } = await execFileAsync('ps', [
    '-eo',
    'pid=,pcpu=,pmem=,rss=,comm=',
    '--sort=-pcpu,-pmem',
  ]);

  const processes: ProcessMetric[] = [];

  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const match = /^(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(trimmed);
    if (!match) continue;

    const pid = Number(match[1]);
    const cpuPercent = Number(match[2]);
    const memPercent = Number(match[3]);
    const rssKb = Number(match[4]);
    const command = (match[5] ?? '').trim();

    if (command === 'ps') continue;

    processes.push({
      pid,
      command,
      cpuPercent: round1(cpuPercent),
      memPercent: round1(memPercent),
      rssBytes: rssKb * 1024,
    });

    if (processes.length >= limit) break;
  }

  return processes;
}

export async function collectMetrics(): Promise<SystemMetrics> {
  const [
    cpuState,
    memory,
    disk,
    network,
    ports,
    pressure,
    systemd,
    load,
    uptimeSeconds,
    topProcesses,
  ] = await Promise.all([
    readCpuState(),
    readMemory(),
    readDisk('/'),
    readNetwork(),
    readPorts(),
    readPressure(),
    readSystemd(),
    readLoad(),
    readUptimeSeconds(),
    readTopProcesses(5),
  ]);

  const cpus = os.cpus();

  return {
    recordedAt: Date.now(),
    hostname: os.hostname(),
    kernel: os.release(),
    arch: os.arch(),
    cpu: {
      percent: cpuState.percent,
      cores: cpus.length,
      model: cpus[0]?.model.trim() ?? 'Linux CPU',
      perCore: cpuState.perCore,
      breakdown: cpuState.breakdown,
    },
    memory,
    disk,
    network,
    ports,
    pressure,
    systemd,
    load,
    uptimeSeconds,
    topProcesses,
  };
}
