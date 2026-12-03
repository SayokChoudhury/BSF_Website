import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
  {
    variants: {
      variant: {
        neutral: 'border-[#E2E8F0] bg-[#F1F5F9] text-[#475569]',
        brand: 'border-[#B9E9E4] bg-[#EEF4F3] text-[#1E5F5B]',
        success: 'border-[#A7F3D0] bg-[#D1FAE5] text-[#065F46]',
        warning: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
        danger: 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
