import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm',
  {
    variants: {
      variant: {
        info: 'border-[#D8E3E1] bg-[#EEF4F3] text-[#1A2423]',
        success: 'border-[#A7F3D0] bg-[#D1FAE5]/70 text-[#065F46]',
        warning: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
        destructive: 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]',
      },
    },
    defaultVariants: {
      variant: 'info',
    },
  },
);

export interface AlertProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof alertVariants> {}

export function Alert({ className, variant, ...props }: AlertProps) {
  return (
    <div
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}
