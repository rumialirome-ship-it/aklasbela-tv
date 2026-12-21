import React from 'react';

interface PaginationProps {
    currentPage: number;
    totalItems: number;
    pageSize?: number;
    onPageChange: (page: number) => void;
    variant?: 'admin' | 'dealer';
    itemLabel?: string;
}

export const Pagination: React.FC<PaginationProps> = ({
    currentPage,
    totalItems,
    pageSize = 10,
    onPageChange,
    variant = 'admin',
    itemLabel = 'items',
}) => {
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    if (totalItems === 0 || totalPages <= 1) {
        if (totalItems === 0) return null;
        return (
            <div className="px-4 sm:px-6 py-3 border-t border-white/5 flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                <span>
                    Showing 1–{totalItems} of {totalItems} {itemLabel}
                </span>
                <span className="text-slate-500">Page 1 / 1</span>
            </div>
        );
    }

    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const startIdx = (safePage - 1) * pageSize + 1;
    const endIdx = Math.min(totalItems, safePage * pageSize);

    const activeBtnClass =
        variant === 'dealer'
            ? 'bg-emerald-600 text-white border-emerald-500 shadow-lg shadow-emerald-900/30'
            : 'bg-red-600 text-white border-red-500 shadow-lg shadow-red-900/30';

    const buildPageTokens = (): Array<number | 'ellipsis-left' | 'ellipsis-right'> => {
        if (totalPages <= 7) {
            return Array.from({ length: totalPages }, (_, i) => i + 1);
        }
        const tokens: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
        const left = Math.max(2, safePage - 1);
        const right = Math.min(totalPages - 1, safePage + 1);
        if (left > 2) tokens.push('ellipsis-left');
        for (let p = left; p <= right; p++) tokens.push(p);
        if (right < totalPages - 1) tokens.push('ellipsis-right');
        tokens.push(totalPages);
        return tokens;
    };

    const pageTokens = buildPageTokens();

    return (
        <div className="px-4 sm:px-6 py-3.5 border-t border-white/5 bg-slate-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                Showing <strong className="text-white">{startIdx}–{endIdx}</strong> of{' '}
                <strong className="text-white">{totalItems}</strong> {itemLabel}
            </span>
            <nav aria-label="Pagination" className="flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => onPageChange(safePage - 1)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900 border border-white/10 text-slate-200 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none text-[10px] font-black uppercase tracking-wider transition-colors"
                >
                    Prev
                </button>
                {pageTokens.map(token => {
                    if (token === 'ellipsis-left' || token === 'ellipsis-right') {
                        return (
                            <span key={token} className="px-1.5 text-slate-500 font-mono text-xs select-none">
                                …
                            </span>
                        );
                    }
                    const isActive = token === safePage;
                    return (
                        <button
                            key={token}
                            type="button"
                            onClick={() => onPageChange(token)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`min-h-[40px] min-w-[40px] px-2.5 py-1.5 rounded-xl border text-xs font-mono font-black tabular-nums transition-colors ${
                                isActive
                                    ? activeBtnClass
                                    : 'bg-slate-900 border-white/10 text-slate-300 hover:bg-slate-800 hover:text-white'
                            }`}
                        >
                            {token}
                        </button>
                    );
                })}
                <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => onPageChange(safePage + 1)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900 border border-white/10 text-slate-200 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none text-[10px] font-black uppercase tracking-wider transition-colors"
                >
                    Next
                </button>
            </nav>
        </div>
    );
};
