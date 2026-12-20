import React from 'react';
import { DateRangeFilter, getTodayDateString } from '../utils/dateRange';

interface DateRangePickerProps {
    value: DateRangeFilter;
    onChange: (next: DateRangeFilter) => void;
    inputClassName?: string;
    labelPrefix?: string;
    compact?: boolean;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
    value,
    onChange,
    inputClassName = 'bg-slate-950 border border-white/10 rounded-xl px-2.5 py-2 text-[11px] sm:text-xs text-white focus:outline-none focus:border-red-500/50',
    labelPrefix = 'Filter',
    compact = false
}) => {
    const maxToday = getTodayDateString();

    const handleFromChange = (nextFrom: string) => {
        if (!nextFrom) {
            onChange({ fromDate: '', toDate: value.toDate });
            return;
        }
        const nextTo = value.toDate && nextFrom > value.toDate ? nextFrom : value.toDate;
        onChange({ fromDate: nextFrom, toDate: nextTo });
    };

    const handleToChange = (nextTo: string) => {
        if (!nextTo) {
            onChange({ fromDate: value.fromDate, toDate: '' });
            return;
        }
        const nextFrom = value.fromDate && nextTo < value.fromDate ? nextTo : value.fromDate;
        onChange({ fromDate: nextFrom, toDate: nextTo });
    };

    return (
        <div className={`flex flex-wrap items-center ${compact ? 'gap-1.5' : 'gap-2'}`}>
            <label className="flex items-center gap-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-400 shrink-0">From</span>
                <input
                    type="date"
                    max={maxToday}
                    value={value.fromDate}
                    onChange={e => handleFromChange(e.target.value)}
                    className={inputClassName}
                    aria-label={`${labelPrefix} from date`}
                />
            </label>
            <label className="flex items-center gap-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-400 shrink-0">To</span>
                <input
                    type="date"
                    min={value.fromDate || undefined}
                    max={maxToday}
                    value={value.toDate}
                    onChange={e => handleToChange(e.target.value)}
                    className={inputClassName}
                    aria-label={`${labelPrefix} to date`}
                />
            </label>
        </div>
    );
};
