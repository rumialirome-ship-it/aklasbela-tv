import React from 'react';
import { BulkEntryKind, BulkParseResult } from '../utils/bulkBetParser';

interface BulkBetPreviewProps {
    result: BulkParseResult;
    deduplicate: boolean;
    onToggleDeduplicate: (next: boolean) => void;
    variant?: 'user' | 'dealer';
    maxHeightClass?: string;
}

const KIND_STYLES: Record<BulkEntryKind, { badge: string; text: string }> = {
    TWO_DIGIT: {
        badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        text: 'text-amber-300',
    },
    OPEN: {
        badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
        text: 'text-sky-300',
    },
    CLOSE: {
        badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        text: 'text-emerald-300',
    },
    COMBO: {
        badge: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
        text: 'text-fuchsia-300',
    },
};

export const BulkBetPreview: React.FC<BulkBetPreviewProps> = ({
    result,
    deduplicate,
    onToggleDeduplicate,
    variant = 'user',
    maxHeightClass = 'max-h-72',
}) => {
    const hasLines = result.lines.length > 0;
    const { breakdown } = result;
    const panelSurface = variant === 'dealer' ? 'bg-slate-900/90 border-slate-700' : 'bg-slate-950/60 border-white/10';
    const rowSurface = variant === 'dealer' ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-900/80 border-white/5';

    return (
        <div className={`rounded-2xl border ${panelSurface} overflow-hidden`}>
            {/* Top Summary Bar */}
            <div className="px-3.5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-slate-950/70">
                <div className="flex flex-wrap items-center gap-2 text-[10px] sm:text-[11px] font-mono tabular-nums">
                    <span className="font-black uppercase tracking-wider text-slate-300">Live Preview</span>
                    {hasLines && (
                        <>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-bold">
                                {result.validLineCount} Valid
                            </span>
                            {result.errorLineCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-500/30 font-bold">
                                    {result.errorLineCount} Error{result.errorLineCount > 1 ? 's' : ''}
                                </span>
                            )}
                            {result.duplicates.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">
                                    {result.duplicates.length} Dup Skipped
                                </span>
                            )}
                        </>
                    )}
                </div>

                <label className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold text-slate-300 cursor-pointer select-none">
                    <input
                        type="checkbox"
                        checked={deduplicate}
                        onChange={(e) => onToggleDeduplicate(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-amber-500 cursor-pointer"
                    />
                    Skip duplicates
                </label>
            </div>

            {!hasLines ? (
                <div className="px-3.5 py-4 text-center text-[11px] font-mono text-slate-500">
                    Type or paste bets above to see instant validation, generated combos, and exact totals.
                </div>
            ) : (
                <>
                    {/* Category Breakdown Strip */}
                    {(result.totalEntries > 0 || result.hasErrors) && (
                        <div className="px-3.5 py-2 border-b border-white/5 bg-slate-950/40 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] font-mono tabular-nums">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                {breakdown.twoDigit.count > 0 && (
                                    <span className="text-amber-300">
                                        2D: <strong>{breakdown.twoDigit.count}</strong> (PKR {breakdown.twoDigit.stake.toLocaleString()})
                                    </span>
                                )}
                                {breakdown.open.count > 0 && (
                                    <span className="text-sky-300">
                                        Open: <strong>{breakdown.open.count}</strong> (PKR {breakdown.open.stake.toLocaleString()})
                                    </span>
                                )}
                                {breakdown.close.count > 0 && (
                                    <span className="text-emerald-300">
                                        Close: <strong>{breakdown.close.count}</strong> (PKR {breakdown.close.stake.toLocaleString()})
                                    </span>
                                )}
                                {breakdown.combo.count > 0 && (
                                    <span className="text-fuchsia-300">
                                        Combo: <strong>{breakdown.combo.count}</strong> (PKR {breakdown.combo.stake.toLocaleString()})
                                    </span>
                                )}
                                {result.totalEntries === 0 && (
                                    <span className="text-slate-500">No valid entries ready yet</span>
                                )}
                            </div>

                            <div className="text-right ml-auto flex flex-wrap items-center justify-end gap-x-2">
                                {breakdown.combo.count > 0 && (
                                    <span className="text-fuchsia-300">
                                        {breakdown.combo.count} combo{breakdown.combo.count > 1 ? 's' : ''}
                                    </span>
                                )}
                                <span className="text-slate-400">
                                    {result.totalEntries} entr{result.totalEntries === 1 ? 'y' : 'ies'}
                                </span>
                                <strong className={result.hasErrors ? 'text-amber-300' : 'text-white'}>
                                    PKR {result.totalStake.toLocaleString()}
                                </strong>
                            </div>
                        </div>
                    )}

                    {/* Line-by-Line Validation List */}
                    <div className={`p-2.5 space-y-2 overflow-y-auto no-scrollbar ${maxHeightClass}`}>
                        {result.lines.map((line) => {
                            const isError = line.status === 'error';
                            const isWarning = line.status === 'warning';
                            const borderClass = isError
                                ? 'border-red-500/40 bg-red-500/[0.06]'
                                : isWarning
                                    ? 'border-amber-500/35 bg-amber-500/[0.05]'
                                    : rowSurface;

                            const statusBadgeClass = isError
                                ? 'bg-red-500/20 text-red-300 border-red-500/30'
                                : isWarning
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';

                            const statusLabel = isError ? 'ERROR' : isWarning ? 'WARN' : 'OK';

                            return (
                                <div key={`${line.lineNumber}-${line.raw}`} className={`rounded-xl border px-3 py-2 space-y-1.5 ${borderClass}`}>
                                    {/* Line Header */}
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="text-[10px] font-mono font-bold text-slate-500 shrink-0">
                                                L{line.lineNumber}
                                            </span>
                                            <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${statusBadgeClass}`}>
                                                {statusLabel}
                                            </span>
                                            <span className="text-[11px] font-mono text-slate-300 truncate">
                                                {line.raw}
                                            </span>
                                        </div>
                                        {line.lineTotal > 0 && (
                                            <span className="text-[11px] font-mono tabular-nums font-bold text-emerald-300 shrink-0">
                                                PKR {line.lineTotal.toLocaleString()}
                                            </span>
                                        )}
                                    </div>

                                    {/* Parsed Segments */}
                                    {line.segments.length > 0 && (
                                        <div className="space-y-1 pt-0.5">
                                            {line.segments.map((seg, sIdx) => {
                                                const st = KIND_STYLES[seg.kind];
                                                return (
                                                    <div key={sIdx} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums">
                                                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                                            <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${st.badge}`}>
                                                                {seg.label}
                                                            </span>
                                                            {seg.sourceDigits && (
                                                                <span className="text-fuchsia-200/80 text-[10px]">
                                                                    K {seg.sourceDigits} ({seg.numbers.length} pairs) →
                                                                </span>
                                                            )}
                                                            <span className={`${st.text} break-words`}>
                                                                {seg.numbers.join(', ')}
                                                            </span>
                                                        </div>
                                                        <span className="text-slate-300 shrink-0">
                                                            {seg.amountPerNumber > 0
                                                                ? `PKR ${seg.amountPerNumber.toLocaleString()} × ${seg.numbers.length} = PKR ${seg.subtotal.toLocaleString()}`
                                                                : `${seg.numbers.length} # (no amount)`}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {/* Errors */}
                                    {line.errors.length > 0 && (
                                        <div className="space-y-0.5 pt-0.5">
                                            {line.errors.map((err, eIdx) => (
                                                <p key={eIdx} className="text-[11px] font-mono text-red-300 leading-snug">
                                                    ✕ {err}
                                                </p>
                                            ))}
                                        </div>
                                    )}

                                    {/* Warnings / Duplicate Skips */}
                                    {line.warnings.length > 0 && (
                                        <div className="space-y-0.5 pt-0.5">
                                            {line.warnings.map((warn, wIdx) => (
                                                <p key={wIdx} className="text-[11px] font-mono text-amber-300/90 leading-snug">
                                                    ! {warn}
                                                </p>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Footer Gate Notice */}
                    {result.hasErrors && (
                        <div className="px-3.5 py-2 border-t border-red-500/30 bg-red-500/10 text-[11px] font-bold text-red-300">
                            Fix or remove {result.errorLineCount} invalid line{result.errorLineCount > 1 ? 's' : ''} before submitting.
                        </div>
                    )}
                </>
            )}
        </div>
    );
};
