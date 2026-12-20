import React from 'react';
import { SortDirection, SortState } from '../utils/sort';

export interface SortOption<K extends string = string> {
  key: K;
  label: string;
}

interface SortControlProps<K extends string = string> {
  options: SortOption<K>[];
  value: SortState<K>;
  onChange: (next: SortState<K>) => void;
  variant?: 'dealer' | 'admin';
  label?: string;
  className?: string;
}

export function SortControl<K extends string = string>({
  options,
  value,
  onChange,
  variant = 'dealer',
  label = 'Sort',
  className = '',
}: SortControlProps<K>) {
  const isAdmin = variant === 'admin';
  const focusBorder = isAdmin ? 'focus:border-red-500' : 'focus:border-emerald-500';
  const btnAccent = isAdmin
    ? 'hover:border-red-500/40 hover:text-red-300 border-slate-700/80'
    : 'hover:border-emerald-500/40 hover:text-emerald-300 border-slate-700/80';

  const toggleDirection = () => {
    const nextDir: SortDirection = value.direction === 'asc' ? 'desc' : 'asc';
    onChange({ ...value, direction: nextDir });
  };

  return (
    <div className={`flex items-center gap-2 flex-wrap sm:flex-nowrap ${className}`}>
      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 whitespace-nowrap shrink-0">
        {label}
      </span>
      <select
        aria-label="Sort field"
        value={value.key}
        onChange={(e) => onChange({ ...value, key: e.target.value as K })}
        className={`min-h-[40px] bg-slate-900/90 border border-slate-700/80 rounded-xl px-3 py-1.5 text-xs font-semibold text-white outline-none transition-colors ${focusBorder}`}
      >
        {options.map((opt) => (
          <option key={opt.key} value={opt.key}>
            {opt.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={toggleDirection}
        title={value.direction === 'asc' ? 'Sorting Ascending (click to switch to Descending)' : 'Sorting Descending (click to switch to Ascending)'}
        className={`min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900/90 border text-xs font-black uppercase tracking-wider text-slate-200 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${btnAccent}`}
      >
        <span className="text-sm leading-none">{value.direction === 'asc' ? '↑' : '↓'}</span>
        <span>{value.direction === 'asc' ? 'Asc' : 'Desc'}</span>
      </button>
    </div>
  );
}
