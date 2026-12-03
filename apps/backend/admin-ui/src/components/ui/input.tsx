import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#4A5D5B]/60 focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15 disabled:cursor-not-allowed disabled:bg-[#F8FAF9] disabled:opacity-60 aria-invalid:border-[#DC2626] aria-invalid:focus:ring-[#DC2626]/15',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';
