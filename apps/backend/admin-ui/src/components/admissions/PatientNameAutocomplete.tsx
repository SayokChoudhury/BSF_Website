import * as React from 'react';
import { Loader2, Search, UserCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { fetchAdmissionSuggestions } from '@/lib/api-client';
import { formatIstDate } from '@/lib/ist-date';
import { cn } from '@/lib/utils';
import type { AdmissionSuggestionView } from '@/types/step42b';

interface PatientNameAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  onSelect: (suggestion: AdmissionSuggestionView) => void;
  placeholder?: string;
  id?: string;
  label?: string;
  disabled?: boolean;
  includeArchived?: boolean;
}

/**
 * Accessible Patient Name (`PATIENT_NAME`) search input with prefilled/auto-complete
 * suggestions fetched live from PostgreSQL (`patient_admissions` by default, or
 * `patient_finance_profiles` when `includeArchived` is enabled).
 */
export function PatientNameAutocomplete({
  value,
  onChange,
  onSelect,
  placeholder = 'Search patient by full name or Patient ID...',
  id = 'patient-autocomplete-search',
  disabled = false,
  includeArchived = false,
}: PatientNameAutocompleteProps) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [suggestions, setSuggestions] = React.useState<
    AdmissionSuggestionView[]
  >([]);
  const [activeIndex, setActiveIndex] = React.useState<number>(-1);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const requestSeqRef = React.useRef(0);

  React.useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  React.useEffect(() => {
    if (!open || disabled) return;
    const seq = ++requestSeqRef.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetchAdmissionSuggestions(value, 15, { includeArchived })
        .then((items) => {
          if (requestSeqRef.current === seq) {
            setSuggestions(items);
            setActiveIndex(items.length > 0 ? 0 : -1);
          }
        })
        .catch(() => {
          if (requestSeqRef.current === seq) {
            setSuggestions([]);
          }
        })
        .finally(() => {
          if (requestSeqRef.current === seq) {
            setLoading(false);
          }
        });
    }, 180);

    return () => window.clearTimeout(timer);
  }, [value, open, disabled, includeArchived]);

  function handleSelectItem(item: AdmissionSuggestionView) {
    onChange(item.patientName);
    setOpen(false);
    onSelect(item);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) {
      if (event.key === 'ArrowDown') {
        setOpen(true);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) =>
        suggestions.length === 0 ? -1 : (prev + 1) % suggestions.length,
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) =>
        suggestions.length === 0
          ? -1
          : (prev - 1 + suggestions.length) % suggestions.length,
      );
    } else if (event.key === 'Enter' && activeIndex >= 0 && suggestions[activeIndex]) {
      event.preventDefault();
      handleSelectItem(suggestions[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
          aria-hidden="true"
        />
        <Input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={`${id}-listbox`}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className="pl-9 pr-9"
        />
        {loading ? (
          <Loader2
            className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#1E5F5B]"
            aria-hidden="true"
          />
        ) : null}
      </div>

      {open ? (
        <div
          id={`${id}-listbox`}
          role="listbox"
          className="absolute z-40 mt-1.5 max-h-72 w-full overflow-y-auto rounded-lg border border-[#D8E3E1] bg-white shadow-lg"
        >
          {loading && suggestions.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-[#4A5D5B]">
              Loading patient suggestions...
            </div>
          ) : suggestions.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-[#4A5D5B]">
              No matching patient records found in the database.
            </div>
          ) : (
            <ul className="divide-y divide-[#F1F5F4] py-1">
              {suggestions.map((item, idx) => (
                <li key={item.patientName} role="option" aria-selected={idx === activeIndex}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectItem(item);
                    }}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm transition-colors',
                      idx === activeIndex
                        ? 'bg-[#EEF4F3] text-[#1A2423]'
                        : 'hover:bg-[#F8FAF9] text-[#1A2423]',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#1E5F5B]" />
                        <span className="truncate">{item.patientName}</span>
                        {item.isArchived ? (
                          <Badge variant="neutral" className="shrink-0 text-[10px]">
                            Archived
                          </Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-[#4A5D5B]">
                        Admitted {formatIstDate(item.admissionDate)}
                        {item.admissionStatus ? ` · ${item.admissionStatus}` : ''}
                      </p>
                    </div>
                    <Badge variant="brand" className="shrink-0 font-mono text-[11px]">
                      {item.patientId}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
