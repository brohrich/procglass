import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight backdrop-blur-md transition-colors',
  {
    variants: {
      variant: {
        default: 'border-white/12 bg-white/8 text-zinc-200',
        live: 'border-emerald-400/25 bg-emerald-400/12 text-emerald-200',
        sky: 'border-sky-400/25 bg-sky-400/12 text-sky-200',
        violet: 'border-violet-400/25 bg-violet-400/12 text-violet-200',
        amber: 'border-amber-400/25 bg-amber-400/12 text-amber-200',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export function Badge({
  className,
  variant,
  ...props
}: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}
