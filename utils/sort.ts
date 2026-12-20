export type SortDirection = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K;
  direction: SortDirection;
}

const toComparable = (value: unknown): string | number | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'number') {
    return Number.isNaN(value) ? null : value;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    // Detect ISO-like date/time strings safely
    if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?/.test(trimmed)) {
      const ms = Date.parse(trimmed);
      if (!Number.isNaN(ms)) return ms;
    }
    return trimmed;
  }
  return String(value);
};

export const compareValues = (a: unknown, b: unknown, direction: SortDirection = 'asc'): number => {
  const va = toComparable(a);
  const vb = toComparable(b);

  if (va === null && vb === null) return 0;
  if (va === null) return 1;
  if (vb === null) return -1;

  let cmp = 0;
  if (typeof va === 'number' && typeof vb === 'number') {
    cmp = va - vb;
  } else {
    cmp = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
  }

  return direction === 'asc' ? cmp : -cmp;
};

export const sortItems = <T, K extends string>(
  items: readonly T[],
  sort: SortState<K>,
  accessors: Record<K, (item: T) => unknown>
): T[] => {
  const getter = accessors[sort.key];
  if (!getter || !Array.isArray(items)) return [...(items || [])];

  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const diff = compareValues(getter(a.item), getter(b.item), sort.direction);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map(({ item }) => item);
};
