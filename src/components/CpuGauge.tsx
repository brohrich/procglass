import { motion } from 'motion/react';

interface CpuGaugeProps {
  percent: number;
  cores: number;
}

const SIZE = 204;
const STROKE = 14;
const RADIUS = (SIZE - STROKE) / 2 - 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const TICK_COUNT = 36;

export function CpuGauge({ percent, cores }: CpuGaugeProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeDashoffset = CIRCUMFERENCE * (1 - clamped / 100);
  const angleRad = ((clamped / 100) * 360 - 90) * (Math.PI / 180);
  const tipX = SIZE / 2 + RADIUS * Math.cos(angleRad);
  const tipY = SIZE / 2 + RADIUS * Math.sin(angleRad);

  const ticks = Array.from({ length: TICK_COUNT }, (_, idx) => {
    const a = ((idx / TICK_COUNT) * 360 - 90) * (Math.PI / 180);
    const innerR = RADIUS - 15;
    const outerR = RADIUS - 11;
    return {
      x1: SIZE / 2 + innerR * Math.cos(a),
      y1: SIZE / 2 + innerR * Math.sin(a),
      x2: SIZE / 2 + outerR * Math.cos(a),
      y2: SIZE / 2 + outerR * Math.sin(a),
    };
  });

  return (
    <div className="relative mx-auto flex items-center justify-center">
      <svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="overflow-visible"
        role="img"
        aria-label={`CPU usage ${clamped.toFixed(1)} percent across ${cores} cores`}
      >
        <defs>
          <linearGradient id="cpuRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#7dd3fc" />
            <stop offset="55%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#60a5fa" />
          </linearGradient>
          <filter id="cpuRingGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="4.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Subtle inner tick marks */}
        {ticks.map((t, i) => (
          <line
            key={i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={1.25}
            strokeLinecap="round"
          />
        ))}

        {/* Track circle */}
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="rgba(255,255,255,0.03)"
          stroke="rgba(255,255,255,0.1)"
          strokeWidth={STROKE}
        />

        {/* Animated glowing progress arc */}
        <motion.circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          stroke="url(#cpuRingGrad)"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          initial={{ strokeDashoffset: CIRCUMFERENCE }}
          animate={{ strokeDashoffset }}
          transition={{ type: 'spring', stiffness: 110, damping: 20 }}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          filter="url(#cpuRingGlow)"
        />

        {/* Tip highlight knob */}
        {clamped > 0.5 && (
          <motion.circle
            cx={tipX}
            cy={tipY}
            r={5}
            fill="#f0f9ff"
            stroke="#38bdf8"
            strokeWidth={2.5}
            animate={{ cx: tipX, cy: tipY }}
            transition={{ type: 'spring', stiffness: 110, damping: 20 }}
          />
        )}
      </svg>

      {/* Center readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-4xl font-semibold tracking-tight tabular-nums text-white">
          {clamped.toFixed(1)}
          <span className="ml-0.5 text-xl font-medium text-zinc-300">%</span>
        </span>
        <span className="mt-1 text-xs font-medium text-zinc-400">
          CPU Load
        </span>
        <span className="mt-0.5 text-[11px] tabular-nums text-sky-300/90">
          {cores} cores active
        </span>
      </div>
    </div>
  );
}
