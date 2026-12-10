import { useEffect, useRef, useState } from 'react';
import { hapticTap } from '../utils/tg';

export interface SelectOption {
  value: string;
  label: string;
}

interface GlassSelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  compact?: boolean;
}

export function GlassSelect({ value, options, onChange, compact = false }: GlassSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const active = options.find((o) => o.value === value) || options[0];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={rootRef} className={`glass-select ${compact ? 'compact' : ''} ${open ? 'open' : ''}`}>
      <button
        type="button"
        className="glass-select__trigger"
        onClick={() => {
          hapticTap();
          setOpen((o) => !o);
        }}
      >
        <span className="glass-select__value">{active?.label || ''}</span>
        <svg
          className={`glass-select__chevron ${open ? 'open' : ''}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="glass-select__menu">
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`glass-select__option ${isSelected ? 'selected' : ''}`}
                onClick={() => {
                  hapticTap();
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span>{opt.label}</span>
                {isSelected && <span className="glass-select__check">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
