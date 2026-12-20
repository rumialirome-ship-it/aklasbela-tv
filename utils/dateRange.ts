export interface DateRangeFilter {
    fromDate: string;
    toDate: string;
}

export const EMPTY_DATE_RANGE: DateRangeFilter = { fromDate: '', toDate: '' };

export const toLocalDateString = (d: Date = new Date()): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

export const getTodayDateString = (): string => toLocalDateString(new Date());

export const hasDateRange = (range?: DateRangeFilter | null): boolean =>
    Boolean(range && (range.fromDate || range.toDate));

export const resolveEffectiveRangeBounds = (range?: DateRangeFilter | null): { from: string; to: string } | null => {
    if (!range || (!range.fromDate && !range.toDate)) return null;
    let from = (range.fromDate || range.toDate).trim();
    let to = (range.toDate || range.fromDate).trim();
    if (from && to && from > to) {
        [from, to] = [to, from];
    }
    return { from, to };
};

export const formatDateRangeLabel = (range?: DateRangeFilter | null): string => {
    const bounds = resolveEffectiveRangeBounds(range);
    if (!bounds) return '';
    return bounds.from === bounds.to ? bounds.from : `${bounds.from} → ${bounds.to}`;
};

export const buildDateRangeQuery = (range?: DateRangeFilter | null): string => {
    const bounds = resolveEffectiveRangeBounds(range);
    if (!bounds) return '';
    const [fy, fm, fd] = bounds.from.split('-').map(Number);
    const [ty, tm, td] = bounds.to.split('-').map(Number);
    const start = new Date(fy, fm - 1, fd, 0, 0, 0, 0);
    const end = new Date(ty, tm - 1, td, 23, 59, 59, 999);
    const label = bounds.from === bounds.to ? bounds.from : `${bounds.from} → ${bounds.to}`;
    return new URLSearchParams({
        fromDate: bounds.from,
        toDate: bounds.to,
        date: label,
        startIso: start.toISOString(),
        endIso: end.toISOString()
    }).toString();
};
