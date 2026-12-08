import * as React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const CUSTOM_OPTION_VALUE = '__custom__';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

function mergeUniqueOptions(
  suggestions: readonly string[],
  existingValues: readonly string[] = [],
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const candidate of [...suggestions, ...existingValues]) {
    const trimmed = candidate.trim();
    const lower = trimmed.toLowerCase();
    if (trimmed && !seen.has(lower)) {
      seen.add(lower);
      merged.push(trimmed);
    }
  }
  return merged;
}

export interface SuggestedSelectFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  suggestions: readonly string[];
  existingValues?: readonly string[];
  customOptionLabel?: string;
  customPlaceholder?: string;
  customAriaLabel?: string;
  maxLength?: number;
}

/**
 * Renders a `<select>` populated with suggested and existing values plus an
 * "Other / Custom" fallback input so browser `<datalist>` filtering never hides options.
 */
export function SuggestedSelectField({
  id,
  label,
  value,
  onChange,
  suggestions,
  existingValues = [],
  customOptionLabel = 'Other / Custom...',
  customPlaceholder = 'Enter custom value',
  customAriaLabel,
  maxLength = 80,
}: SuggestedSelectFieldProps) {
  const [isCustomMode, setIsCustomMode] = React.useState(false);
  const customInputRef = React.useRef<HTMLInputElement>(null);

  const options = React.useMemo(
    () => mergeUniqueOptions(suggestions, existingValues),
    [suggestions, existingValues],
  );

  const matchedOption = React.useMemo(() => {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) return undefined;
    return options.find((opt) => opt.toLowerCase() === trimmed);
  }, [options, value]);

  const showCustomInput = isCustomMode || (value.trim() !== '' && !matchedOption);

  function handleSelectChange(nextValue: string) {
    if (nextValue === CUSTOM_OPTION_VALUE) {
      setIsCustomMode(true);
      if (matchedOption) {
        onChange('');
      }
      requestAnimationFrame(() => customInputRef.current?.focus());
      return;
    }

    setIsCustomMode(false);
    onChange(nextValue);
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={showCustomInput ? CUSTOM_OPTION_VALUE : (matchedOption ?? value)}
        onChange={(e) => handleSelectChange(e.target.value)}
        className={SELECT_CLASSES}
      >
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
        <option value={CUSTOM_OPTION_VALUE}>{customOptionLabel}</option>
      </select>
      {showCustomInput ? (
        <Input
          ref={customInputRef}
          id={`${id}-custom`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={maxLength}
          placeholder={customPlaceholder}
          aria-label={customAriaLabel ?? customOptionLabel}
        />
      ) : null}
    </div>
  );
}
