import * as React from 'react';
import { cn } from '@/lib/utils';

export interface LabelProps
  extends React.LabelHTMLAttributes<HTMLLabelElement> {
  requiredMark?: boolean;
}

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, children, requiredMark, ...props }, ref) => (
    <label
      ref={ref}
      className={cn(
        'block text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase',
        className,
      )}
      {...props}
    >
      {children}
      {requiredMark ? <span className="ml-1 text-[#DC2626]">*</span> : null}
    </label>
  ),
);
Label.displayName = 'Label';
