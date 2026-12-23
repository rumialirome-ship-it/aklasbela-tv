
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Dealer, User, PrizeRates, LedgerEntry, Bet, Game, SubGameType, UserChangeRequest } from '../types';
import { Icons } from '../constants';
import { useCountdown } from '../hooks/useCountdown';
import { useAuth } from '../hooks/useAuth';
import { SortControl } from './SortControl';
import { Pagination } from './Pagination';
import { sortItems, SortState } from '../utils/sort';

import { DateRangePicker } from './DateRangePicker';
import {
    DateRangeFilter,
    EMPTY_DATE_RANGE,
    hasDateRange,
    formatDateRangeLabel,
    buildDateRangeQuery
} from '../utils/dateRange';
import { parseAdvancedBulkInput } from '../utils/bulkBetParser';
import { BulkBetPreview } from './BulkBetPreview';

const formatTime12h = (time24: string) => {
    if (!time24) return '';
    const [hours, minutes] = time24.split(':').map(Number);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hours12 = hours % 12 || 12;
    return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${ampm}`;
};

const MODAL_THEME_CLASSES: Record<string, { border: string; title: string }> = {
    emerald: { border: 'border-emerald-500/30', title: 'text-emerald-400' },
    amber: { border: 'border-amber-500/30', title: 'text-amber-400' },
    cyan: { border: 'border-cyan-500/30', title: 'text-cyan-400' },
    red: { border: 'border-red-500/30', title: 'text-red-400' },
};

const Modal: React.FC<{ isOpen: boolean; onClose: () => void; title: string; children: React.ReactNode; size?: 'md' | 'lg' | 'xl'; themeColor?: 'emerald' | 'amber' | 'cyan' | 'red' }> = ({ isOpen, onClose, title, children, size = 'md', themeColor = 'emerald' }) => {
    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen) return null;
    const sizeClasses: Record<string, string> = { md: 'max-w-md', lg: 'max-w-3xl', xl: 'max-w-5xl' };
    const theme = MODAL_THEME_CLASSES[themeColor] || MODAL_THEME_CLASSES.emerald;
    return (
        <div
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            className="fixed inset-0 bg-black bg-opacity-85 backdrop-blur-sm flex justify-center items-start sm:items-center z-[120] p-3 sm:p-4 overflow-y-auto"
        >
            <div className={`bg-slate-900/95 rounded-xl shadow-2xl w-full border ${theme.border} ${sizeClasses[size]} flex flex-col my-auto max-h-[92vh] relative z-10`}>
                <div className="flex justify-between items-center gap-3 p-4 sm:p-5 border-b border-slate-700 flex-shrink-0">
                    <h3 className={`text-base sm:text-lg font-bold ${theme.title} uppercase tracking-widest truncate`}>{title}</h3>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close modal"
                        className="w-9 h-9 flex items-center justify-center rounded-lg bg-slate-800/80 hover:bg-red-500/20 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                        {Icons.close}
                    </button>
                </div>
                <div className="p-4 sm:p-6 overflow-y-auto">{children}</div>
            </div>
        </div>
    );
};

const Toast: React.FC<{ message: string; type: 'success' | 'error'; onClose: () => void }> = ({ message, type, onClose }) => {
    useEffect(() => {
        const timer = setTimeout(onClose, 4000);
        return () => clearTimeout(timer);
    }, [onClose]);

    return (
        <div className={`fixed top-4 right-4 z-[200] p-4 rounded-lg shadow-2xl border flex items-center gap-3 animate-slide-in max-w-[90vw] sm:max-w-md ${
            type === 'success' ? 'bg-emerald-900 border-emerald-500 text-emerald-50' : 'bg-red-900 border-red-500 text-red-50'
        }`}>
            <span className="text-xl shrink-0">{type === 'success' ? '✅' : '⚠️'}</span>
            <span className="font-semibold text-sm">{message}</span>
            <button onClick={onClose} className="ml-auto opacity-50 hover:opacity-100 p-1">{Icons.close}</button>
        </div>
    );
};

type LedgerSortKey = 'date' | 'description' | 'debit' | 'credit' | 'amount' | 'balance';

const LedgerTable: React.FC<{
    entries: LedgerEntry[];
    fetchArchive?: (dateQuery: string) => Promise<LedgerEntry[]>;
    resetKey?: string;
    onRefreshParent?: () => Promise<void> | void;
}> = ({ entries, fetchArchive, resetKey, onRefreshParent }) => {
    const [dateRange, setDateRange] = useState<DateRangeFilter>(EMPTY_DATE_RANGE);
    const [archiveEntries, setArchiveEntries] = useState<LedgerEntry[] | null>(null);
    const [cycleEntries, setCycleEntries] = useState<LedgerEntry[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);
    const [refreshNonce, setRefreshNonce] = useState(0);
    const [sort, setSort] = useState<SortState<LedgerSortKey>>({ key: 'date', direction: 'desc' });

    const fetchArchiveRef = useRef(fetchArchive);
    fetchArchiveRef.current = fetchArchive;
    const hasFetchArchive = Boolean(fetchArchive);

    const isDateFiltered = hasDateRange(dateRange);
    const dateRangeLabel = formatDateRangeLabel(dateRange);
    const dateRangeKey = isDateFiltered ? buildDateRangeQuery(dateRange) : '';
    const hasInlineEntries = Array.isArray(entries) && entries.length > 0;

    useEffect(() => {
        setDateRange(EMPTY_DATE_RANGE);
        setArchiveEntries(null);
        setCycleEntries(null);
        setIsLoadingArchive(false);
        setRefreshNonce(0);
    }, [resetKey]);

    useEffect(() => {
        let cancelled = false;
        const fetcher = fetchArchiveRef.current;
        if (!hasFetchArchive || !fetcher) return;
        if (!isDateFiltered) {
            setArchiveEntries(null);
            if (hasInlineEntries && refreshNonce === 0) {
                setCycleEntries(null);
                setIsLoadingArchive(false);
                return;
            }
            const loadCurrent = async () => {
                setIsLoadingArchive(true);
                try {
                    const list = await fetcher('');
                    if (!cancelled) setCycleEntries(list);
                } catch (e) {
                    if (!cancelled) setCycleEntries([]);
                } finally {
                    if (!cancelled) setIsLoadingArchive(false);
                }
            };
            loadCurrent();
            return () => { cancelled = true; };
        }
        const loadArchive = async () => {
            setIsLoadingArchive(true);
            try {
                const list = await fetcher(dateRangeKey);
                if (!cancelled) setArchiveEntries(list);
            } catch (e) {
                if (!cancelled) setArchiveEntries([]);
            } finally {
                if (!cancelled) setIsLoadingArchive(false);
            }
        };
        loadArchive();
        return () => { cancelled = true; };
    }, [dateRangeKey, isDateFiltered, hasFetchArchive, hasInlineEntries, resetKey, refreshNonce]);

    const rawEntries = useMemo(() => {
        if (isDateFiltered) return archiveEntries || [];
        if (cycleEntries !== null) return cycleEntries;
        if (hasInlineEntries) return entries;
        return [];
    }, [isDateFiltered, archiveEntries, hasInlineEntries, entries, cycleEntries]);

    const ledgerSummary = useMemo(() => {
        let totalDebit = 0;
        let totalCredit = 0;
        rawEntries.forEach(e => {
            totalDebit += Number(e.debit) || 0;
            totalCredit += Number(e.credit) || 0;
        });
        const chronological = [...rawEntries].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        const closingBalance = chronological.length > 0 ? Number(chronological[chronological.length - 1].balance) || 0 : 0;
        return {
            count: rawEntries.length,
            totalDebit: Math.round(totalDebit * 100) / 100,
            totalCredit: Math.round(totalCredit * 100) / 100,
            closingBalance: Math.round(closingBalance * 100) / 100,
        };
    }, [rawEntries]);

    const displayedEntries = useMemo(() => {
        const chronological = [...rawEntries]
            .map((entry, idx) => ({ entry, idx }))
            .sort((a, b) => {
                const ta = a.entry.timestamp ? new Date(a.entry.timestamp).getTime() : 0;
                const tb = b.entry.timestamp ? new Date(b.entry.timestamp).getTime() : 0;
                return ta !== tb ? ta - tb : a.idx - b.idx;
            })
            .map((item, seq) => ({ ...item.entry, _seq: seq }));
        if (sort.key === 'date') {
            return [...chronological].sort((a, b) => {
                const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
                const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
                const diff = ta !== tb ? ta - tb : a._seq - b._seq;
                return sort.direction === 'asc' ? diff : -diff;
            });
        }
        return sortItems(chronological, sort, {
            date: (e) => e.timestamp ? new Date(e.timestamp).getTime() : 0,
            description: (e) => e.description || '',
            debit: (e) => Number(e.debit) || 0,
            credit: (e) => Number(e.credit) || 0,
            amount: (e) => Math.max(Number(e.debit) || 0, Number(e.credit) || 0),
            balance: (e) => Number(e.balance) || 0,
        });
    }, [rawEntries, sort]);

    return (
        <div className="space-y-3">
            <div className="bg-slate-800/50 p-3 rounded-xl border border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border ${
                        isDateFiltered
                            ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {isDateFiltered ? `Archive: ${dateRangeLabel}` : 'Current Daily Cycle'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">{displayedEntries.length} record(s)</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {fetchArchive && (
                        <>
                            <DateRangePicker
                                value={dateRange}
                                onChange={setDateRange}
                                inputClassName="bg-slate-900 text-white px-2.5 py-1.5 rounded-lg text-xs border border-slate-700 font-bold"
                                labelPrefix="Ledger"
                                compact
                            />
                            {isDateFiltered && (
                                <button
                                    type="button"
                                    onClick={() => setDateRange(EMPTY_DATE_RANGE)}
                                    className="min-h-[40px] bg-slate-700 hover:bg-slate-600 text-white px-3 py-1.5 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all"
                                >
                                    Current Cycle
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={isLoadingArchive}
                                onClick={() => {
                                    setRefreshNonce(n => n + 1);
                                    if (onRefreshParent) void onRefreshParent();
                                }}
                                className="min-h-[40px] bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 border border-cyan-500/30 text-cyan-300 px-3 py-1.5 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all"
                            >
                                {isLoadingArchive ? 'Refreshing...' : 'Refresh'}
                            </button>
                        </>
                    )}
                    <SortControl
                        options={[
                            { key: 'date', label: 'Date' },
                            { key: 'amount', label: 'Amount' },
                            { key: 'debit', label: 'Debit' },
                            { key: 'credit', label: 'Credit' },
                            { key: 'balance', label: 'Balance' },
                            { key: 'description', label: 'Description' },
                        ]}
                        value={sort}
                        onChange={setSort}
                        variant="dealer"
                    />
                </div>
            </div>

            {/* Aligned Mobile & Desktop Ledger Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-slate-900/70 border border-slate-700/80 rounded-xl p-3">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Entries</p>
                    <p className="text-sm sm:text-base font-black text-white font-mono tabular-nums mt-0.5">{ledgerSummary.count}</p>
                </div>
                <div className="bg-slate-900/70 border border-slate-700/80 rounded-xl p-3">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Total Debits</p>
                    <p className="text-sm sm:text-base font-black text-red-400 font-mono tabular-nums mt-0.5">-PKR {ledgerSummary.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-slate-900/70 border border-slate-700/80 rounded-xl p-3">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Total Credits</p>
                    <p className="text-sm sm:text-base font-black text-emerald-400 font-mono tabular-nums mt-0.5">+PKR {ledgerSummary.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-slate-900/70 border border-slate-700/80 rounded-xl p-3">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Latest Balance</p>
                    <p className="text-sm sm:text-base font-black text-white font-mono tabular-nums mt-0.5">PKR {ledgerSummary.closingBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
            </div>

            <div className="bg-slate-900/50 rounded-xl overflow-hidden border border-slate-700">
                {/* Mobile Card Ledger Layout */}
                <div className="md:hidden divide-y divide-slate-800/90 max-h-[62vh] overflow-y-auto">
                    {isLoadingArchive ? (
                        <div className="p-8 text-center text-cyan-400 font-bold text-xs uppercase tracking-widest animate-pulse">
                            {isDateFiltered ? `Loading entries for ${dateRangeLabel}...` : 'Loading current daily cycle...'}
                        </div>
                    ) : displayedEntries.length > 0 ? displayedEntries.map((entry, idx) => {
                        const debit = Number(entry.debit) || 0;
                        const credit = Number(entry.credit) || 0;
                        const balance = Number(entry.balance) || 0;
                        const isCredit = credit > 0 && debit === 0;
                        return (
                            <div key={entry.id || `${idx}`} className="p-3.5 space-y-2.5 bg-slate-900/40">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                        <p className="text-xs font-bold text-white leading-snug break-words">{entry.description}</p>
                                        <p className="text-[10px] font-mono text-slate-400 mt-1">
                                            {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : 'N/A'}
                                        </p>
                                    </div>
                                    <span className={`text-[10px] font-black uppercase tracking-wider shrink-0 ${isCredit ? 'text-emerald-400' : debit > 0 ? 'text-red-400' : 'text-slate-400'}`}>
                                        {isCredit ? 'Credit' : debit > 0 ? 'Debit' : 'Entry'}
                                    </span>
                                </div>
                                <div className="grid grid-cols-3 gap-2 bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 font-mono tabular-nums">
                                    <div>
                                        <span className="block text-[9px] font-sans font-black uppercase tracking-wider text-slate-500">Debit</span>
                                        <span className={`text-xs font-bold ${debit > 0 ? 'text-red-400' : 'text-slate-600'}`}>
                                            {debit > 0 ? `-${debit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                        </span>
                                    </div>
                                    <div className="text-center">
                                        <span className="block text-[9px] font-sans font-black uppercase tracking-wider text-slate-500">Credit</span>
                                        <span className={`text-xs font-bold ${credit > 0 ? 'text-emerald-400' : 'text-slate-600'}`}>
                                            {credit > 0 ? `+${credit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                        </span>
                                    </div>
                                    <div className="text-right">
                                        <span className="block text-[9px] font-sans font-black uppercase tracking-wider text-slate-500">Balance</span>
                                        <span className="text-xs font-black text-white">
                                            {balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        );
                    }) : (
                        <div className="p-8 text-center text-slate-500 text-xs">
                            {isDateFiltered ? `No ledger entries recorded for ${dateRangeLabel}.` : 'No records in current daily cycle yet.'}
                        </div>
                    )}
                </div>

                {/* Desktop Table Ledger Layout */}
                <div className="hidden md:block overflow-y-auto max-h-[60vh] overflow-x-auto">
                    <table className="w-full text-left min-w-[600px]">
                        <thead className="bg-slate-800/70 sticky top-0 backdrop-blur-sm">
                            <tr>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Date</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Description</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Debit</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Credit</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Balance</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 tabular-nums">
                            {isLoadingArchive ? (
                                <tr>
                                    <td colSpan={5} className="p-8 text-center text-cyan-400 font-bold text-xs uppercase tracking-widest animate-pulse">
                                        {isDateFiltered ? `Loading entries for ${dateRangeLabel}...` : 'Loading current daily cycle...'}
                                    </td>
                                </tr>
                            ) : displayedEntries.length > 0 ? displayedEntries.map(entry => (
                                <tr key={entry.id} className="hover:bg-emerald-500/10 text-sm transition-colors">
                                    <td className="p-3 text-slate-400 whitespace-nowrap font-mono text-xs">{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : 'N/A'}</td>
                                    <td className="p-3 text-white">{entry.description}</td>
                                    <td className="p-3 text-right text-red-400 font-mono">{entry.debit > 0 ? entry.debit.toFixed(2) : '-'}</td>
                                    <td className="p-3 text-right text-green-400 font-mono">{entry.credit > 0 ? entry.credit.toFixed(2) : '-'}</td>
                                    <td className="p-3 text-right font-semibold text-white font-mono">{entry.balance.toFixed(2)}</td>
                                </tr>
                            )) : (
                                <tr>
                                    <td colSpan={5} className="p-8 text-center text-slate-500">
                                        {isDateFiltered ? `No ledger entries recorded for ${dateRangeLabel}.` : 'No records in current daily cycle yet.'}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

export const UserForm: React.FC<{ 
    user?: User; 
    users: User[]; 
    onSave: (user: User, originalId?: string, initialDeposit?: number) => Promise<any>; 
    onCancel: () => void; 
    dealerPrizeRates: PrizeRates;
    dealerCommissionRate: number;
    dealerId: string;
    showToast: (msg: string, type: 'success' | 'error') => void 
}> = ({ user, users, onSave, onCancel, dealerCommissionRate, dealerId, showToast }) => {
    const maxAllowedCommission = Math.max(0, Math.min(100, Number(dealerCommissionRate) || 0));
    const [isLoading, setIsLoading] = useState(false);
    const [isPasswordVisible, setIsPasswordVisible] = useState(false);
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');

    const [formData, setFormData] = useState(() => {
        if (user) {
            return {
                ...user,
                password: '',
                betLimits: {
                    oneDigit: user.betLimits?.oneDigit ?? 1000,
                    twoDigit: user.betLimits?.twoDigit ?? 5000,
                    perDraw: user.betLimits?.perDraw ?? 20000,
                },
                prizeRates: {
                    oneDigitOpen: user.prizeRates?.oneDigitOpen ?? 90,
                    oneDigitClose: user.prizeRates?.oneDigitClose ?? 90,
                    twoDigit: user.prizeRates?.twoDigit ?? 900
                }
            };
        }
        return {
            id: '', name: '', area: '', contact: '', commissionRate: 0, 
            prizeRates: { oneDigitOpen: 90, oneDigitClose: 90, twoDigit: 900 }, 
            avatarUrl: '', wallet: 0,
            betLimits: { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 }
        };
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value, type } = e.target;
        const parsedVal = type === 'number' ? (value === '' ? '' : (Number.isFinite(parseFloat(value)) ? parseFloat(value) : '')) : value;
        if (name.includes('.')) {
            const [parent, child] = name.split('.');
            setFormData(prev => ({ 
                ...prev, 
                [parent]: { ...(prev[parent as keyof typeof prev] as object), [child]: parsedVal } 
            }));
        } else {
            setFormData(prev => ({ ...prev, [name]: parsedVal }));
        }
    };
    
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.id.trim()) {
            showToast("⚠️ Login ID is required.", "error");
            return;
        }

        const activePass = user ? password : password;
        
        if (!user && !password) { showToast("⚠️ Password is required.", "error"); return; }
        if (password && password !== confirmPassword) { showToast("⚠️ Passwords do not match.", "error"); return; }
        
        const isIdTaken = !user && users.some(u => u.id.toLowerCase() === formData.id.toLowerCase());
        if (isIdTaken) { showToast("⚠️ Username already exists in your managed pool.", "error"); return; }

        const numericComm = Number(formData.commissionRate);
        if (!Number.isFinite(numericComm) || numericComm < 0) {
            showToast("⚠️ Commission rate must be 0% or higher.", "error");
            return;
        }
        if (numericComm > maxAllowedCommission) {
            showToast(`⚠️ Commission rate (${numericComm}%) cannot exceed your allowed limit of ${maxAllowedCommission}%.`, "error");
            return;
        }

        setIsLoading(true);
        try {
            const userPayload = {
                ...formData,
                password: activePass,
                dealerId,
                isRestricted: user?.isRestricted ?? false,
                ledger: user?.ledger ?? [],
                betLimits: {
                    oneDigit: Number(formData.betLimits.oneDigit) || 0,
                    twoDigit: Number(formData.betLimits.twoDigit) || 0,
                    perDraw: Number(formData.betLimits.perDraw) || 0
                },
                prizeRates: {
                    oneDigitOpen: Number(formData.prizeRates.oneDigitOpen) || 0,
                    oneDigitClose: Number(formData.prizeRates.oneDigitClose) || 0,
                    twoDigit: Number(formData.prizeRates.twoDigit) || 0
                }
            } as User;

            const result = await onSave(userPayload, user?.id, user ? undefined : Number(formData.wallet) || 0);
            showToast(result?.message || (user ? "Update request sent to Admin for approval." : "New user request sent to Admin for approval."), "success");
            onCancel();
        } catch (err: any) {
            showToast(`⚠️ ${err.message || 'Request could not be submitted.'}`, 'error');
        } finally {
            setIsLoading(false); 
        }
    };

    const inputClass = "w-full bg-slate-800 p-2.5 rounded-md border border-slate-700 focus:ring-2 focus:ring-emerald-500 focus:outline-none text-white text-sm transition-all";
    const labelClass = "block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-widest";

    return (
        <form onSubmit={handleSubmit} className="space-y-5">
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-200 leading-relaxed">
                <strong className="uppercase tracking-wider text-amber-300 block text-[10px] mb-0.5">Admin Approval Workflow</strong>
                Submitting this form queues a request for Admin review. Existing balances, betting history, and ledgers stay unchanged until Admin approves.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-1">
                    <label className={labelClass}>Username / Login ID</label>
                    <input 
                        type="text" 
                        name="id" 
                        value={formData.id} 
                        onChange={handleChange}
                        className={inputClass} 
                        required 
                        disabled={!!user} 
                        placeholder="e.g. jhon123" 
                    />
                </div>
                <div className="sm:col-span-1">
                    <label className={labelClass}>Full Display Name</label>
                    <input type="text" name="name" value={formData.name} onChange={handleChange} className={inputClass} required placeholder="e.g. Jhon Doe" />
                </div>
                <div className="sm:col-span-1">
                    <label className={labelClass}>Phone Number</label>
                    <input type="tel" name="contact" value={formData.contact} onChange={handleChange} className={inputClass} required placeholder="e.g. 03001234567" />
                </div>
                <div className="sm:col-span-1">
                    <label className={labelClass}>City / Area</label>
                    <input type="text" name="area" value={formData.area} onChange={handleChange} className={inputClass} required placeholder="e.g. Karachi" />
                </div>
                
                <div className="sm:col-span-1 relative">
                    <label className={labelClass}>{user ? `Password (current: ${user.password || '—'})` : "Password"}</label>
                    <input type={isPasswordVisible ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder={user ? 'Leave blank to keep current' : ''} className={inputClass} required={!user} />
                    <button type="button" onClick={() => setIsPasswordVisible(!isPasswordVisible)} className="absolute right-3 top-7 text-slate-500">{isPasswordVisible ? Icons.eyeOff : Icons.eye}</button>
                </div>
                <div className="sm:col-span-1">
                    <label className={labelClass}>Confirm Password</label>
                    <input type={isPasswordVisible ? 'text' : 'password'} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className={inputClass} required={!!password} />
                </div>

                <div className="sm:col-span-1">
                    <label className={labelClass}>Initial Wallet Top-up (PKR)</label>
                    <input type="number" name="wallet" value={formData.wallet} onChange={handleChange} className={inputClass} disabled={!!user} min="0" step="0.01" />
                </div>
                <div className="sm:col-span-1">
                    <label className={labelClass}>Comm. Rate (%) — Max {maxAllowedCommission}%</label>
                    <input
                        type="number"
                        name="commissionRate"
                        value={formData.commissionRate}
                        onChange={handleChange}
                        className={`${inputClass} ${(Number(formData.commissionRate) || 0) > maxAllowedCommission ? 'border-red-500 focus:ring-red-500' : ''}`}
                        min="0"
                        max={maxAllowedCommission}
                        step="0.1"
                    />
                    {(Number(formData.commissionRate) || 0) > maxAllowedCommission ? (
                        <p className="text-[11px] font-bold text-red-400 mt-1">
                            Cannot exceed your dealer commission limit of {maxAllowedCommission}%.
                        </p>
                    ) : (
                        <p className="text-[10px] text-slate-400 mt-1">
                            Allowed: 0% to {maxAllowedCommission}% (deducted from your dealer commission).
                        </p>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-lg bg-slate-800/30 border border-slate-700/50">
                <div className="sm:col-span-3 text-xs font-black text-emerald-500 uppercase tracking-tighter mb-1">Prize Rates</div>
                <div>
                    <label className={labelClass}>Multiplier (2 Digit)</label>
                    <input type="number" min="0" step="0.01" name="prizeRates.twoDigit" value={formData.prizeRates.twoDigit} onChange={handleChange} className={inputClass} />
                </div>
                <div>
                    <label className={labelClass}>Multiplier (Open)</label>
                    <input type="number" min="0" step="0.01" name="prizeRates.oneDigitOpen" value={formData.prizeRates.oneDigitOpen} onChange={handleChange} className={inputClass} />
                </div>
                <div>
                    <label className={labelClass}>Multiplier (Close)</label>
                    <input type="number" min="0" step="0.01" name="prizeRates.oneDigitClose" value={formData.prizeRates.oneDigitClose} onChange={handleChange} className={inputClass} />
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-lg bg-slate-800/30 border border-slate-700/50">
                <div className="sm:col-span-3 text-xs font-black text-cyan-500 uppercase tracking-tighter mb-1">Bet Limits</div>
                <div>
                    <label className={labelClass}>Limit (2D)</label>
                    <input type="number" min="0" name="betLimits.twoDigit" value={formData.betLimits.twoDigit} onChange={handleChange} className={inputClass} />
                </div>
                <div>
                    <label className={labelClass}>Limit (1D)</label>
                    <input type="number" min="0" name="betLimits.oneDigit" value={formData.betLimits.oneDigit} onChange={handleChange} className={inputClass} />
                </div>
                <div>
                    <label className={labelClass}>Per Draw</label>
                    <input type="number" min="0" name="betLimits.perDraw" value={formData.betLimits.perDraw} onChange={handleChange} className={inputClass} />
                </div>
            </div>

            <div className="flex justify-end gap-3 pt-2 border-t border-slate-700">
                <button type="button" onClick={onCancel} className="flex-1 sm:flex-none px-6 py-2.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold text-sm transition-all">Cancel</button>
                <button type="submit" disabled={isLoading} className="flex-[2] sm:flex-none px-8 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/30">
                    {isLoading ? <><div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div> Submitting...</> : user ? "Submit Edit Request" : "Submit User Request"}
                </button>
            </div>
        </form>
    );
};

const MoreOptionsDropdown: React.FC<{ 
    user: User; 
    onEdit: () => void; 
    onLedger: () => void; 
    onToggleStatus: () => void; 
}> = ({ user, onEdit, onLedger, onToggleStatus }) => {
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const clickOut = (e: MouseEvent) => { if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setIsOpen(false); };
        document.addEventListener('mousedown', clickOut);
        return () => document.removeEventListener('mousedown', clickOut);
    }, []);

    const btnClass = "w-full text-left px-4 py-2.5 text-xs font-bold uppercase tracking-wider hover:bg-slate-700 transition-colors flex items-center gap-3";

    return (
        <div className="relative inline-block" ref={dropdownRef}>
            <button type="button" onClick={() => setIsOpen(!isOpen)} aria-label="User actions" className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 hover:bg-slate-700/50 rounded-lg transition-all text-slate-400 hover:text-white border border-transparent hover:border-slate-600">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" /></svg>
            </button>
            {isOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl z-[60] overflow-hidden animate-fade-in divide-y divide-slate-700/50">
                    <button type="button" onClick={() => { onEdit(); setIsOpen(false); }} className={`${btnClass} text-sky-400`}>Request Profile Edit</button>
                    <button type="button" onClick={() => { onLedger(); setIsOpen(false); }} className={`${btnClass} text-emerald-400`}>Transaction Ledger</button>
                    <button type="button" onClick={() => { onToggleStatus(); setIsOpen(false); }} className={`${btnClass} ${user.isRestricted ? 'text-green-400' : 'text-amber-400'}`}>
                        {user.isRestricted ? 'Unblock Access' : 'Restrict Access'}
                    </button>
                </div>
            )}
        </div>
    );
};

interface DealerPanelProps {
  dealer: Dealer;
  users: User[];
  onSaveUser: (user: User, originalId?: string, initialDeposit?: number) => Promise<any>;
  userRequests?: UserChangeRequest[];
  onCancelUserRequest?: (requestId: string) => Promise<any>;
  topUpUserWallet: (userId: string, amount: number) => Promise<void>;
  withdrawFromUserWallet: (userId: string, amount: number) => Promise<void>;
  toggleAccountRestriction: (userId: string, userType: 'user') => Promise<void> | void;
  bets: Bet[];
  games: Game[];
  placeBetAsDealer: (details: { userId: string; gameId: string; betGroups: any[] }) => Promise<void>;
  isLoaded?: boolean;
  onRefreshData?: () => Promise<void>;
}

type DealerUserSortKey = 'name' | 'id' | 'balance' | 'commission' | 'played' | 'won';
type DealerRequestSortKey = 'date' | 'name' | 'status' | 'type';

const DealerPanel: React.FC<DealerPanelProps> = ({
    dealer,
    users,
    onSaveUser,
    userRequests = [],
    onCancelUserRequest,
    topUpUserWallet,
    withdrawFromUserWallet,
    toggleAccountRestriction,
    bets,
    games,
    placeBetAsDealer,
    isLoaded = false,
    onRefreshData
}) => {
  const { fetchWithAuth } = useAuth();
  const [activeTab, setActiveTab] = useState('users');
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | undefined>(undefined);
  const [isTopUpModalOpen, setIsTopUpModalOpen] = useState(false);
  const [isWithdrawalModalOpen, setIsWithdrawalModalOpen] = useState(false);
  const [viewingUserLedgerFor, setViewingUserLedgerFor] = useState<User | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [userSort, setUserSort] = useState<SortState<DealerUserSortKey>>({ key: 'name', direction: 'asc' });
  const [usersPage, setUsersPage] = useState(1);
  const [serverUsersState, setServerUsersState] = useState<{
      items: User[];
      total: number;
      page: number;
      totalPages: number;
      loading: boolean;
  } | null>(null);
  const [exposureSummary, setExposureSummary] = useState<{
      criticalCount: number;
      warningCount: number;
      totalOpenStake: number;
      highestExposureGame: string | null;
  } | null>(null);
  const [requestFilter, setRequestFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'>('ALL');
  const [requestSort, setRequestSort] = useState<SortState<DealerRequestSortKey>>({ key: 'date', direction: 'desc' });
  const [cancellingReqId, setCancellingReqId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const safeUsers = useMemo(() => Array.isArray(users) ? users : [], [users]);
  const safeRequests = useMemo(() => Array.isArray(userRequests) ? userRequests : [], [userRequests]);
  const safeDealer = dealer || { id: '', name: '', prizeRates: {}, ledger: [], commissionRate: 0, wallet: 0 };

  const showToast = (msg: string, type: 'success' | 'error') => setToast({ msg, type });

  const userStatsById = useMemo(() => {
    const map = new Map<string, { played: number; userComm: number; dealerComm: number; won: number; betsCount: number }>();
    (Array.isArray(bets) ? bets : []).forEach((b: Bet) => {
      const key = String(b.userId || '').toLowerCase();
      const prev = map.get(key) || { played: 0, userComm: 0, dealerComm: 0, won: 0, betsCount: 0 };
      const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED');
      prev.betsCount += 1;
      if (!isRef) {
        prev.played = Math.round((prev.played + (Number(b.totalAmount) || 0)) * 100) / 100;
        prev.userComm = Math.round((prev.userComm + (Number(b.userCommission) || 0)) * 100) / 100;
        prev.dealerComm = Math.round((prev.dealerComm + (Number(b.dealerCommission) || 0)) * 100) / 100;
        prev.won = Math.round((prev.won + (Number(b.payout) || 0)) * 100) / 100;
      }
      map.set(key, prev);
    });
    return map;
  }, [bets]);

  const dealerUsers = useMemo(() => {
        const filtered = safeUsers
            .filter(user => {
                if (!user) return false;
                const query = searchQuery.toLowerCase();
                return (user.name || '').toLowerCase().includes(query) || (user.id || '').toLowerCase().includes(query) || (user.area || '').toLowerCase().includes(query);
            });
        return sortItems(filtered, userSort, {
            name: (u) => u.name || '',
            id: (u) => u.id || '',
            balance: (u) => Number(u.wallet) || 0,
            commission: (u) => Number(u.commissionRate) || 0,
            played: (u) => userStatsById.get(String(u.id || '').toLowerCase())?.played || 0,
            won: (u) => userStatsById.get(String(u.id || '').toLowerCase())?.won || 0,
        });
  }, [safeUsers, searchQuery, userSort, userStatsById]);

  const USERS_PAGE_SIZE = 10;
  const usesServerUserPaging = userSort.key !== 'played' && userSort.key !== 'won';

  useEffect(() => {
      setUsersPage(1);
  }, [searchQuery, userSort]);

  const usersSig = `${safeUsers.length}:${safeUsers.map(u => `${u.id}:${u.wallet}:${u.isRestricted ? 1 : 0}`).join('|')}`;
  const betsSig = `${(bets || []).length}:${(bets && bets[0]?.id) || ''}`;

  useEffect(() => {
      if (!isLoaded || activeTab !== 'users' || !usesServerUserPaging) return;
      let cancelled = false;
      const sortKeyMap: Record<string, string> = {
          name: 'name',
          id: 'id',
          balance: 'wallet',
          commission: 'comm',
      };
      const timer = setTimeout(async () => {
          setServerUsersState(prev => prev ? { ...prev, loading: true } : { items: [], total: 0, page: usersPage, totalPages: 1, loading: true });
          try {
              const params = new URLSearchParams({
                  search: searchQuery.trim(),
                  sortKey: sortKeyMap[userSort.key] || 'name',
                  sortDir: userSort.direction,
                  page: String(usersPage),
                  pageSize: String(USERS_PAGE_SIZE),
              });
              const res = await fetchWithAuth(`/api/dealer/users?${params.toString()}`);
              if (!res.ok) throw new Error('Failed to fetch users');
              const data = await res.json();
              if (!cancelled && Array.isArray(data.items)) {
                  setServerUsersState({
                      items: data.items,
                      total: Number(data.total) || 0,
                      page: Number(data.page) || 1,
                      totalPages: Number(data.totalPages) || 1,
                      loading: false,
                  });
              }
          } catch {
              if (!cancelled) setServerUsersState(null);
          }
      }, searchQuery ? 180 : 0);
      return () => { cancelled = true; clearTimeout(timer); };
  }, [isLoaded, activeTab, usesServerUserPaging, searchQuery, userSort.key, userSort.direction, usersPage, usersSig, fetchWithAuth]);

  const fetchViewedUserLedger = useCallback(async (q: string) => {
      if (!viewingUserLedgerFor?.id) return [];
      const url = q
          ? `/api/dealer/users/${encodeURIComponent(viewingUserLedgerFor.id)}/ledger?${q}`
          : `/api/dealer/users/${encodeURIComponent(viewingUserLedgerFor.id)}/ledger`;
      const res = await fetchWithAuth(url);
      const data = await res.json();
      return (data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) }));
  }, [viewingUserLedgerFor?.id, fetchWithAuth]);

  useEffect(() => {
      if (!isLoaded) return;
      let cancelled = false;
      const loadExposureSummary = async () => {
          try {
              const res = await fetchWithAuth('/api/dealer/exposure');
              if (!res.ok) return;
              const data = await res.json();
              if (!cancelled && data?.summary) {
                  setExposureSummary(data.summary);
              }
          } catch {
              // ignore silent exposure summary polling errors
          }
      };
      loadExposureSummary();
      return () => { cancelled = true; };
  }, [isLoaded, betsSig, fetchWithAuth]);

  const totalUserCount = usesServerUserPaging && serverUsersState ? serverUsersState.total : dealerUsers.length;
  const totalUserPages = usesServerUserPaging && serverUsersState
      ? serverUsersState.totalPages
      : Math.max(1, Math.ceil(dealerUsers.length / USERS_PAGE_SIZE));
  const safeUsersPage = Math.min(usersPage, totalUserPages);
  const paginatedDealerUsers = useMemo(() => {
      if (usesServerUserPaging && serverUsersState && !serverUsersState.loading) {
          return serverUsersState.items;
      }
      const start = (safeUsersPage - 1) * USERS_PAGE_SIZE;
      return dealerUsers.slice(start, start + USERS_PAGE_SIZE);
  }, [usesServerUserPaging, serverUsersState, dealerUsers, safeUsersPage]);

  const pendingRequestUserIds = useMemo(() => {
      const set = new Set<string>();
      safeRequests.forEach(r => {
          if (r.status === 'PENDING' && r.targetUserId) {
              set.add(String(r.targetUserId).toLowerCase());
          }
      });
      return set;
  }, [safeRequests]);

  const pendingRequestsCount = useMemo(() => safeRequests.filter(r => r.status === 'PENDING').length, [safeRequests]);

  const filteredRequests = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      const filtered = safeRequests.filter(r => {
          if (requestFilter !== 'ALL' && r.status !== requestFilter) return false;
          if (!q) return true;
          return (
              (r.targetUserId || '').toLowerCase().includes(q) ||
              (r.payload?.name || '').toLowerCase().includes(q) ||
              (r.adminNote || '').toLowerCase().includes(q)
          );
      });
      return sortItems(filtered, requestSort, {
          date: (r) => r.createdAt ? new Date(r.createdAt).getTime() : 0,
          name: (r) => r.payload?.name || r.targetUserId || '',
          status: (r) => r.status || '',
          type: (r) => r.requestType || '',
      });
  }, [safeRequests, requestFilter, searchQuery, requestSort]);

  const tabs = [
    { id: 'users', label: 'Users', icon: Icons.userGroup },
    { id: 'monitor', label: 'Monitor', icon: Icons.eye },
    { id: 'terminal', label: 'Terminal', icon: Icons.clipboardList },
    { id: 'wallet', label: 'Wallet', icon: Icons.wallet },
    { id: 'dealerUserLedger', label: 'Dealer-User Ledger', icon: Icons.bookOpen },
    { id: 'history', label: 'History', icon: Icons.bookOpen },
  ];

  if (!dealer) return <div className="p-8 text-center text-slate-400">Loading dealer profile...</div>;

  const dealerInitial = (safeDealer.name || safeDealer.id || 'D').charAt(0).toUpperCase();

  return (
    <div className="p-3 sm:p-6 lg:p-8 max-w-7xl mx-auto min-h-[85vh]">
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      {safeDealer.isRestricted && (
          <div className="mb-5 bg-red-950/70 border border-red-500/40 rounded-2xl p-4 text-xs font-bold text-red-200 flex items-center justify-between gap-3">
              <span>Account Restricted: Admin has temporarily disabled your dealer operations (deposits, withdrawals, user requests, and betting).</span>
          </div>
      )}
      {exposureSummary && (exposureSummary.criticalCount > 0 || exposureSummary.warningCount > 0) && activeTab !== 'monitor' && (
          <div className={`mb-5 rounded-2xl border p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 ${
              exposureSummary.criticalCount > 0
                  ? 'bg-red-950/50 border-red-500/35 text-red-100'
                  : 'bg-amber-950/45 border-amber-500/35 text-amber-100'
          }`}>
              <div className="text-xs font-bold leading-snug tabular-nums">
                  <span className={`uppercase tracking-wider mr-2 font-black ${exposureSummary.criticalCount > 0 ? 'text-red-400' : 'text-amber-400'}`}>
                      {exposureSummary.criticalCount > 0 ? 'Exposure Critical' : 'Exposure Warning'}
                  </span>
                  <span>
                      {exposureSummary.criticalCount} critical · {exposureSummary.warningCount} warning alert(s)
                      {exposureSummary.highestExposureGame ? ` · Peak: ${exposureSummary.highestExposureGame}` : ''}
                  </span>
              </div>
              <button
                  type="button"
                  onClick={() => setActiveTab('monitor')}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/15 text-white text-[10px] font-black uppercase tracking-widest shrink-0"
              >
                  Inspect Monitor
              </button>
          </div>
      )}
      
      {/* Responsive Dealer Identity & Navigation Header */}
      <div className="bg-slate-900/70 border border-slate-700/80 rounded-2xl p-3.5 sm:p-5 mb-5 sm:mb-7 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                  {safeDealer.avatarUrl ? (
                      <img
                          src={safeDealer.avatarUrl}
                          alt={safeDealer.name || safeDealer.id}
                          className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl object-cover border-2 border-emerald-500/50 shrink-0"
                      />
                  ) : (
                      <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-emerald-600/20 border-2 border-emerald-500/50 flex items-center justify-center shrink-0">
                          <span className="russo text-lg sm:text-2xl text-emerald-300">{dealerInitial}</span>
                      </div>
                  )}
                  <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg sm:text-2xl font-black text-white uppercase tracking-tight truncate">
                              {safeDealer.name || safeDealer.id}
                          </h2>
                          <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400">
                              Dealer Panel
                          </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                          ID: <span className="text-slate-200">{safeDealer.id}</span>
                          {safeDealer.area ? ` · ${safeDealer.area}` : ''}
                      </p>
                  </div>
              </div>

              <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 shrink-0">
                  <div className="bg-slate-950/70 border border-emerald-500/25 rounded-xl px-3.5 py-2">
                      <span className="block text-[9px] font-black uppercase tracking-widest text-slate-400">Available Wallet</span>
                      <span className="font-mono font-black text-sm sm:text-base text-emerald-400 tabular-nums">
                          PKR {(safeDealer.wallet || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                  </div>
                  <div className="bg-slate-950/70 border border-amber-500/25 rounded-xl px-3.5 py-2">
                      <span className="block text-[9px] font-black uppercase tracking-widest text-slate-400">Dealer Comm</span>
                      <span className="font-mono font-black text-sm sm:text-base text-amber-400 tabular-nums">
                          {safeDealer.commissionRate ?? 0}%
                      </span>
                  </div>
              </div>
          </div>

          <div className="bg-slate-800/50 p-1 rounded-xl flex items-center gap-1 border border-slate-700 w-full overflow-x-auto no-scrollbar">
            {tabs.map(tab => (
                <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`min-h-[40px] shrink-0 whitespace-nowrap flex items-center gap-2 py-2 px-3.5 sm:px-4 text-[10px] sm:text-xs font-black uppercase tracking-widest rounded-lg transition-all ${activeTab === tab.id ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-700 hover:text-white'}`}
                >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {tab.id === 'users' && pendingRequestsCount > 0 && (
                        <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-black leading-none tabular-nums">
                            {pendingRequestsCount}
                        </span>
                    )}
                </button>
            ))}
          </div>
      </div>
      
      {activeTab === 'users' && (
        <div className="animate-fade-in space-y-6">
           <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
            <h3 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
                Managed Users
                <span className="bg-slate-800 px-2 py-0.5 rounded text-xs text-emerald-400 font-mono tabular-nums">{totalUserCount}</span>
            </h3>
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-grow sm:w-56">
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">{Icons.search}</span>
                    <input
                        type="text"
                        placeholder="Search accounts..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="min-h-[40px] bg-slate-800 p-2 pl-10 rounded-xl border border-slate-700 text-white w-full text-xs focus:ring-1 focus:ring-emerald-500 outline-none"
                    />
                </div>
                <SortControl
                    options={[
                        { key: 'name', label: 'Name' },
                        { key: 'balance', label: 'Balance' },
                        { key: 'commission', label: 'Comm %' },
                        { key: 'played', label: 'Played' },
                        { key: 'won', label: 'Won' },
                        { key: 'id', label: 'User ID' },
                    ]}
                    value={userSort}
                    onChange={setUserSort}
                    variant="dealer"
                />
                <button
                    type="button"
                    onClick={() => { setSelectedUser(undefined); setIsUserModalOpen(true); }}
                    className="min-h-[40px] bg-emerald-600 hover:bg-emerald-500 text-white py-2 px-4 sm:px-6 rounded-xl font-black transition-all shadow-xl shadow-emerald-900/20 whitespace-nowrap text-xs uppercase tracking-widest"
                >
                    New User
                </button>
            </div>
          </div>

          <div className="bg-slate-800/40 rounded-xl overflow-hidden border border-slate-700 backdrop-blur-sm shadow-2xl">
            {/* Mobile User Cards */}
            <div className="md:hidden divide-y divide-slate-800">
                {!isLoaded ? (
                    <div className="p-10 text-center text-slate-500 font-bold animate-pulse text-xs uppercase tracking-widest">Synchronizing Encrypted Data...</div>
                ) : paginatedDealerUsers.length === 0 ? (
                    <div className="p-10 text-center text-slate-500 font-bold text-xs uppercase tracking-widest">No users found in your network.</div>
                ) : paginatedDealerUsers.map(user => {
                    const uStats = userStatsById.get(String(user.id || '').toLowerCase()) || { played: 0, userComm: 0, dealerComm: 0, won: 0, betsCount: 0 };
                    const hasPendingEdit = pendingRequestUserIds.has(String(user.id || '').toLowerCase());
                    return (
                        <div key={user.id} className="p-4 space-y-3">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <p className="font-bold text-white text-sm truncate">{user.name}</p>
                                        <span className={`text-[10px] font-black uppercase ${user.isRestricted ? 'text-red-400' : 'text-emerald-400'}`}>
                                            {user.isRestricted ? 'Locked' : 'Active'}
                                        </span>
                                        {hasPendingEdit && (
                                            <span className="text-[10px] font-black uppercase text-amber-400">Edit Pending</span>
                                        )}
                                    </div>
                                    <p className="text-[11px] text-slate-400 font-mono uppercase">{user.id} · {user.area || '-'}</p>
                                    <p className="text-[11px] text-slate-400 font-mono">{user.contact || '-'}</p>
                                </div>
                                <div className="bg-slate-900/90 border border-slate-700/80 px-2.5 py-1 rounded-lg text-[10px] font-mono shrink-0">
                                    <span className="text-slate-500 uppercase mr-1">Pass:</span>
                                    <span className="text-amber-300 font-bold select-all">{user.password || '—'}</span>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 bg-slate-950/60 border border-slate-800 rounded-xl p-2.5 font-mono tabular-nums">
                                <div>
                                    <span className="block text-[9px] font-sans font-black uppercase text-slate-500">Balance</span>
                                    <span className="text-xs font-black text-emerald-400">PKR {user.wallet.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="text-center">
                                    <span className="block text-[9px] font-sans font-black uppercase text-slate-500">Comm %</span>
                                    <span className="text-xs font-black text-sky-400">{user.commissionRate ?? 0}%</span>
                                </div>
                                <div className="text-right">
                                    <span className="block text-[9px] font-sans font-black uppercase text-slate-500">Earned</span>
                                    <span className="text-xs font-bold text-white">PKR {uStats.userComm.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2">
                                <button
                                    type="button"
                                    onClick={() => { setSelectedUser(user); setIsUserModalOpen(true); }}
                                    className="min-h-[40px] rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-400 text-[10px] font-black uppercase tracking-wider"
                                >
                                    Edit
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setViewingUserLedgerFor(user)}
                                    className="min-h-[40px] rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 text-[10px] font-black uppercase tracking-wider"
                                >
                                    Ledger
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        try {
                                            await toggleAccountRestriction(user.id, 'user');
                                            showToast("Status updated.", "success");
                                        } catch (err: any) {
                                            showToast(err?.message || "Failed to update status.", "error");
                                        }
                                    }}
                                    className={`min-h-[40px] rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-black uppercase tracking-wider ${user.isRestricted ? 'text-green-400' : 'text-amber-400'}`}
                                >
                                    {user.isRestricted ? 'Unblock' : 'Restrict'}
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Desktop Users Table */}
            <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left min-w-[860px]">
                    <thead className="bg-slate-800/80 border-b border-slate-700">
                        <tr>
                            <th className="p-4 text-[10px] font-black uppercase tracking-widest text-slate-500">Account Info</th>
                            <th className="p-4 text-[10px] font-black uppercase tracking-widest text-slate-500">Location</th>
                            <th className="p-4 text-[10px] font-black uppercase tracking-widest text-slate-500">User Comm % / Earned</th>
                            <th className="p-4 text-[10px] font-black uppercase tracking-widest text-slate-500 text-right">Balance (PKR)</th>
                            <th className="p-4 text-[10px] font-black uppercase tracking-widest text-slate-500 text-center">Status</th>
                            <th className="p-4 text-[10px] font-black uppercase tracking-widest text-slate-500 text-right">Actions</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                        {!isLoaded ? (
                            <tr><td colSpan={6} className="p-12 text-center text-slate-500 font-bold animate-pulse text-xs uppercase tracking-widest">Synchronizing Encrypted Data...</td></tr>
                        ) : paginatedDealerUsers.length === 0 ? (
                            <tr><td colSpan={6} className="p-12 text-center text-slate-500 font-bold text-xs uppercase tracking-widest">No users found in your network.</td></tr>
                        ) : paginatedDealerUsers.map(user => {
                            const uStats = userStatsById.get(String(user.id || '').toLowerCase()) || { played: 0, userComm: 0, dealerComm: 0, won: 0, betsCount: 0 };
                            const hasPendingEdit = pendingRequestUserIds.has(String(user.id || '').toLowerCase());
                            return (
                            <tr key={user.id} className="hover:bg-slate-700/20 transition-all">
                                <td className="p-4">
                                    <div className="flex items-center gap-2">
                                        <span className="font-bold text-white text-sm">{user.name}</span>
                                        {hasPendingEdit && <span className="text-[10px] font-black uppercase text-amber-400">· Edit Pending</span>}
                                    </div>
                                    <div className="text-[10px] text-slate-500 font-mono tracking-tighter uppercase">{user.id}</div>
                                    <div className="mt-1 inline-flex items-center gap-1.5 bg-slate-900/90 border border-slate-700/80 px-2 py-0.5 rounded-md text-[10px] font-mono">
                                        <span className="text-slate-500 uppercase text-[9px] font-sans font-bold">Pass:</span>
                                        <span className="text-amber-300 font-bold select-all">{user.password || '—'}</span>
                                    </div>
                                </td>
                                <td className="p-4">
                                    <div className="text-xs text-slate-300 font-semibold">{user.area || '-'}</div>
                                    <div className="text-[10px] text-slate-500 font-mono">{user.contact || '-'}</div>
                                </td>
                                <td className="p-4 font-mono tabular-nums">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-black text-sky-400">{user.commissionRate ?? 0}%</span>
                                        <span className="text-[10px] text-slate-400">Rate</span>
                                    </div>
                                    <div className="text-[11px] text-emerald-400 font-bold mt-0.5">
                                        Comm: PKR {uStats.userComm.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                    </div>
                                    <div className="text-[9px] text-slate-400 mt-0.5">
                                        2D ×{user.prizeRates?.twoDigit ?? 900} · 1D ×{user.prizeRates?.oneDigitOpen ?? 90}
                                    </div>
                                </td>
                                <td className="p-4 text-right">
                                    <div className="font-mono text-emerald-400 font-bold text-sm tabular-nums">{user.wallet.toLocaleString(undefined, {minimumFractionDigits: 2})}</div>
                                    <div className="text-[9px] text-slate-500 uppercase tracking-tighter">Current Funds</div>
                                </td>
                                <td className="p-4 text-center">
                                    {user.isRestricted ? 
                                        <span className="text-red-400 text-[10px] font-black uppercase tracking-wider">Locked</span> : 
                                        <span className="text-emerald-400 text-[10px] font-black uppercase tracking-wider">Active</span>
                                    }
                                </td>
                                <td className="p-4 text-right">
                                    <MoreOptionsDropdown 
                                        user={user} 
                                        onEdit={() => { setSelectedUser(user); setIsUserModalOpen(true); }} 
                                        onLedger={() => setViewingUserLedgerFor(user)} 
                                        onToggleStatus={async () => {
                                            try {
                                                await toggleAccountRestriction(user.id, 'user');
                                                showToast("Status updated.", "success");
                                            } catch (err: any) {
                                                showToast(err?.message || "Failed to update status.", "error");
                                            }
                                        }} 
                                    />
                                </td>
                            </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <Pagination
                currentPage={safeUsersPage}
                totalItems={totalUserCount}
                pageSize={USERS_PAGE_SIZE}
                onPageChange={setUsersPage}
                variant="dealer"
                itemLabel="users"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-3">
                <button type="button" onClick={() => setIsTopUpModalOpen(true)} className="min-h-[44px] flex-1 sm:flex-none bg-slate-800 hover:bg-emerald-900/30 text-emerald-400 border border-emerald-500/30 p-3 px-6 rounded-xl font-black transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
                    {Icons.plus} Deposit
                </button>
                <button type="button" onClick={() => setIsWithdrawalModalOpen(true)} className="min-h-[44px] flex-1 sm:flex-none bg-slate-800 hover:bg-amber-900/30 text-amber-400 border border-amber-500/30 p-3 px-6 rounded-xl font-black transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
                    {Icons.minus} Withdraw
                </button>
          </div>

          {/* Admin Approval Requests Queue (Dealer View) */}
          <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden shadow-2xl">
              <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                      <h4 className="text-sm sm:text-base font-black text-white uppercase tracking-wider flex items-center gap-2">
                          Admin Approval Requests
                          <span className="bg-slate-900 px-2 py-0.5 rounded text-xs text-amber-400 font-mono tabular-nums">{filteredRequests.length}</span>
                      </h4>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                          New user creations and profile edits apply only after Admin approval.
                      </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                      {(['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const).map(st => (
                          <button
                              key={st}
                              type="button"
                              onClick={() => setRequestFilter(st)}
                              className={`min-h-[36px] px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors ${
                                  requestFilter === st ? 'bg-emerald-600 text-white' : 'bg-slate-900/80 text-slate-400 hover:text-white border border-slate-700'
                              }`}
                          >
                              {st}
                          </button>
                      ))}
                      <SortControl
                          options={[
                              { key: 'date', label: 'Date' },
                              { key: 'name', label: 'User' },
                              { key: 'status', label: 'Status' },
                              { key: 'type', label: 'Type' },
                          ]}
                          value={requestSort}
                          onChange={setRequestSort}
                          variant="dealer"
                      />
                  </div>
              </div>

              <div className="divide-y divide-slate-800">
                  {filteredRequests.length === 0 ? (
                      <div className="p-8 text-center text-slate-500 text-xs font-bold uppercase tracking-widest">
                          No user approval requests in this filter.
                      </div>
                  ) : filteredRequests.map(req => {
                      const isCreate = req.requestType === 'CREATE_USER';
                      const statusColor =
                          req.status === 'PENDING' ? 'text-amber-400' :
                          req.status === 'APPROVED' ? 'text-emerald-400' :
                          req.status === 'REJECTED' ? 'text-red-400' :
                          'text-slate-400';
                      return (
                          <div key={req.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-700/15">
                              <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                      <span className={`text-[10px] font-black uppercase tracking-wider ${isCreate ? 'text-cyan-400' : 'text-sky-400'}`}>
                                          {isCreate ? 'New User' : 'Profile Edit'}
                                      </span>
                                      <span className="text-sm font-bold text-white">{req.payload?.name || req.targetUserId}</span>
                                      <span className="text-[11px] font-mono text-slate-400 uppercase">({req.targetUserId})</span>
                                      <span className={`text-[10px] font-black uppercase tracking-wider ${statusColor}`}>
                                          · {req.status}
                                      </span>
                                  </div>
                                  <p className="text-[11px] font-mono text-slate-400">
                                      Submitted: {new Date(req.createdAt).toLocaleString()}
                                      {isCreate && Number(req.payload?.initialDeposit || 0) > 0 && (
                                          <span className="text-emerald-400 ml-2">
                                              · Initial Deposit: PKR {Number(req.payload.initialDeposit).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                          </span>
                                      )}
                                      {!isCreate && (
                                          <span className="text-slate-300 ml-2">
                                              · Comm {req.payload?.commissionRate ?? 0}% · {req.payload?.area || '-'}
                                          </span>
                                      )}
                                  </p>
                                  {req.adminNote && (
                                      <p className="text-xs text-amber-200/90 bg-slate-900/70 border border-slate-700 rounded-lg px-2.5 py-1.5 inline-block">
                                          Admin Note: {req.adminNote}
                                      </p>
                                  )}
                              </div>

                              {req.status === 'PENDING' && onCancelUserRequest && (
                                  <button
                                      type="button"
                                      disabled={cancellingReqId === req.id}
                                      onClick={async () => {
                                          setCancellingReqId(req.id);
                                          try {
                                              await onCancelUserRequest(req.id);
                                              showToast("Pending request cancelled.", "success");
                                          } catch (err: any) {
                                              showToast(err?.message || "Failed to cancel request.", "error");
                                          } finally {
                                              setCancellingReqId(null);
                                          }
                                      }}
                                      className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-red-950/40 border border-slate-700 hover:border-red-500/40 text-red-400 text-[10px] font-black uppercase tracking-widest shrink-0 disabled:opacity-50"
                                  >
                                      {cancellingReqId === req.id ? 'Cancelling...' : 'Cancel Request'}
                                  </button>
                              )}
                          </div>
                      );
                  })}
              </div>
          </div>
        </div>
      )}

      {activeTab === 'monitor' && <div className="animate-fade-in"><DealerMonitorView dealer={safeDealer as Dealer} users={safeUsers} games={games} bets={bets} fetchWithAuth={fetchWithAuth} onRefreshData={onRefreshData} /></div>}
      {activeTab === 'terminal' && <div className="animate-fade-in"><BettingTerminalView users={safeUsers} games={games} placeBetAsDealer={placeBetAsDealer} showToast={showToast} /></div>}
      {activeTab === 'wallet' && <div className="animate-fade-in"><WalletView dealer={safeDealer as Dealer} fetchWithAuth={fetchWithAuth} onRefreshData={onRefreshData} /></div>}
      {activeTab === 'dealerUserLedger' && (
        <div className="animate-fade-in">
          <DealerUserLedgerView
            dealer={safeDealer as Dealer}
            users={safeUsers}
            fetchWithAuth={fetchWithAuth}
            onViewUserLedger={(user) => setViewingUserLedgerFor(user)}
            onRefreshData={onRefreshData}
          />
        </div>
      )}
      {activeTab === 'history' && <div className="animate-fade-in"><BetHistoryView bets={bets} games={games} users={safeUsers} fetchWithAuth={fetchWithAuth} onRefreshData={onRefreshData} /></div>}

      <Modal isOpen={isUserModalOpen} onClose={() => setIsUserModalOpen(false)} title={selectedUser ? "Request Profile Edit" : "Request New User"} themeColor="emerald">
          <UserForm user={selectedUser} users={safeUsers} onSave={onSaveUser} onCancel={() => setIsUserModalOpen(false)} dealerPrizeRates={safeDealer.prizeRates as PrizeRates} dealerCommissionRate={Number(safeDealer.commissionRate) || 0} dealerId={safeDealer.id} showToast={showToast} />
      </Modal>

      <Modal isOpen={isTopUpModalOpen} onClose={() => setIsTopUpModalOpen(false)} title="Fund User Account" themeColor="emerald">
          <UserTransactionForm type="Top-Up" dealerWallet={Number(safeDealer.wallet) || 0} users={dealerUsers} onTransaction={async (userId, amount) => { await topUpUserWallet(userId, amount); showToast("Funding completed!", "success"); setIsTopUpModalOpen(false); }} onCancel={() => setIsTopUpModalOpen(false)} showToast={showToast} />
      </Modal>

      <Modal isOpen={isWithdrawalModalOpen} onClose={() => setIsWithdrawalModalOpen(false)} title="Cash Out User Funds" themeColor="amber">
          <UserTransactionForm type="Withdrawal" dealerWallet={Number(safeDealer.wallet) || 0} users={dealerUsers} onTransaction={async (userId, amount) => { await withdrawFromUserWallet(userId, amount); showToast("Payout completed!", "success"); setIsWithdrawalModalOpen(false); }} onCancel={() => setIsWithdrawalModalOpen(false)} showToast={showToast} />
      </Modal>

      {viewingUserLedgerFor && (
        <Modal isOpen={!!viewingUserLedgerFor} onClose={() => setViewingUserLedgerFor(null)} title={`Ledger: ${viewingUserLedgerFor.name}`} size="xl" themeColor="cyan">
            <LedgerTable
                entries={viewingUserLedgerFor.ledger}
                resetKey={viewingUserLedgerFor.id}
                fetchArchive={fetchViewedUserLedger}
                onRefreshParent={onRefreshData}
            />
        </Modal>
      )}
    </div>
  );
};

const WalletView: React.FC<{ dealer: Dealer; fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>; onRefreshData?: () => Promise<void> }> = ({ dealer, fetchWithAuth, onRefreshData }) => {
    const fetchDealerLedger = useCallback(async (q: string) => {
        const url = q ? `/api/dealer/ledger?${q}` : '/api/dealer/ledger';
        const res = await fetchWithAuth(url);
        const data = await res.json();
        return (data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) }));
    }, [fetchWithAuth]);

    if (!dealer) return null;
    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-800/50 p-6 rounded-2xl border border-slate-700 flex flex-col items-center justify-center text-center">
                    <p className="text-slate-500 uppercase text-[10px] font-black tracking-widest mb-1">Available Pool</p>
                    <p className="text-3xl font-black text-emerald-400 font-mono">PKR {dealer.wallet.toLocaleString(undefined, {minimumFractionDigits: 2})}</p>
                </div>
                <div className="bg-slate-800/50 p-6 rounded-2xl border border-slate-700 flex flex-col items-center justify-center text-center">
                    <p className="text-slate-500 uppercase text-[10px] font-black tracking-widest mb-1">Current Cycle Entries</p>
                    <p className="text-3xl font-black text-white font-mono">{dealer.ledger?.length || 0}</p>
                </div>
            </div>
            <LedgerTable
                entries={dealer.ledger}
                resetKey={dealer.id}
                fetchArchive={fetchDealerLedger}
                onRefreshParent={onRefreshData}
            />
        </div>
    );
};

const OpenGameOption: React.FC<{ game: Game }> = ({ game }) => {
    const { status, text } = useCountdown(game.drawTime);
    if (status !== 'OPEN' || game.isMarketOpen === false) return null;
    return <option value={game.id}>{game.name} (Draw: {formatTime12h(game.drawTime)} - Closes in: {text})</option>;
};

const BettingTerminalView: React.FC<{ users: User[]; games: Game[]; placeBetAsDealer: (details: any) => Promise<void>; showToast: (msg: string, type: 'success' | 'error') => void }> = ({ users, games, placeBetAsDealer, showToast }) => {
    const [selectedUserId, setSelectedUserId] = useState('');
    const [selectedGameId, setSelectedGameId] = useState('');
    const [selectedSubType, setSelectedSubType] = useState<SubGameType>(SubGameType.TwoDigit);
    const [bulkInput, setBulkInput] = useState('');
    const [skipDuplicates, setSkipDuplicates] = useState(true);
    const [isLoading, setIsLoading] = useState(false);

    const selectedGame = useMemo(() => games.find(g => g.id === selectedGameId), [games, selectedGameId]);

    useEffect(() => {
        if (!selectedGameId) return;
        const selected = games.find(g => g.id === selectedGameId);
        if (!selected || selected.isMarketOpen === false) {
            setSelectedGameId('');
            return;
        }
        if (selected.name === 'AKC') {
            setSelectedSubType(SubGameType.OneDigitClose);
        } else if (selected.name === 'AK' && selectedSubType === SubGameType.OneDigitClose) {
            setSelectedSubType(SubGameType.TwoDigit);
        }
    }, [games, selectedGameId, selectedSubType]);

    const effectiveSubType = selectedGame?.name === 'AKC'
        ? SubGameType.OneDigitClose
        : (selectedGame?.name === 'AK' && selectedSubType === SubGameType.OneDigitClose)
            ? SubGameType.TwoDigit
            : selectedSubType;

    const bulkResult = useMemo(
        () => parseAdvancedBulkInput(bulkInput, {
            gameName: selectedGame?.name,
            deduplicate: skipDuplicates,
            fallbackSubType: effectiveSubType,
        }),
        [bulkInput, selectedGame?.name, skipDuplicates, effectiveSubType]
    );

    const exampleText = selectedGame?.name === 'AKC'
        ? 'x5 x6 Rs20\nx1, x9 R50'
        : selectedGame?.name === 'AK'
            ? '12 23 45 Rs20\n1x 2x R50\nK 123 Rs30 Combo'
            : '12 23 45 Rs20\n1x 2x R50\nx5, x6 rs.30\nK 123 Rs30 Combo';

    const canSubmit = Boolean(
        selectedUserId &&
        selectedGameId &&
        !bulkResult.hasErrors &&
        bulkResult.groups.length > 0 &&
        bulkResult.totalStake > 0 &&
        !isLoading
    );

    const handleProcessBets = async () => {
        if (!canSubmit) {
            if (bulkResult.hasErrors) {
                showToast(`Fix ${bulkResult.errorLineCount} invalid line(s) before submitting.`, "error");
            }
            return;
        }
        setIsLoading(true);
        try {
            await placeBetAsDealer({
                userId: selectedUserId,
                gameId: selectedGameId,
                betGroups: bulkResult.groups
            });
            setBulkInput('');
            showToast(`Confirmed ${bulkResult.totalEntries} bet(s) totaling PKR ${bulkResult.totalStake.toLocaleString()}!`, "success");
        } catch (error: any) {
            showToast(error.message || "Terminal processing error.", "error");
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="bg-slate-800/50 p-5 sm:p-6 rounded-2xl border border-slate-700 shadow-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xl font-bold text-white flex items-center gap-2">Bulk Entry Terminal {Icons.clipboardList}</h3>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setBulkInput(exampleText)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-black uppercase tracking-wider cursor-pointer"
                    >
                        Insert Example
                    </button>
                    {bulkInput && (
                        <button
                            type="button"
                            onClick={() => setBulkInput('')}
                            className="px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-300 text-[10px] font-black uppercase tracking-wider cursor-pointer"
                        >
                            Clear
                        </button>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <select value={selectedUserId} onChange={e => setSelectedUserId(e.target.value)} className="bg-slate-900 text-white p-3 rounded-xl border border-slate-700 text-xs font-bold uppercase tracking-wider">
                    <option value="">-- Choose Account --</option>
                    {Array.isArray(users) && users.filter(u => !u.isRestricted).map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}
                </select>
                <select value={selectedGameId} onChange={e => setSelectedGameId(e.target.value)} className="bg-slate-900 text-white p-3 rounded-xl border border-slate-700 text-xs font-bold uppercase tracking-wider">
                    <option value="">-- Choose Market --</option>
                    {Array.isArray(games) && games.map(g => <OpenGameOption key={g.id} game={g} />)}
                </select>
                <select
                    value={effectiveSubType}
                    onChange={e => setSelectedSubType(e.target.value as SubGameType)}
                    disabled={selectedGame?.name === 'AKC'}
                    title="Default type for plain single digits (1x, x5, and K/Combo are auto-detected)"
                    className="bg-slate-900 text-white p-3 rounded-xl border border-slate-700 text-xs font-bold uppercase tracking-wider disabled:opacity-60"
                >
                    {selectedGame?.name === 'AKC' ? (
                        <option value={SubGameType.OneDigitClose}>Default: 1 Digit Close (0-9)</option>
                    ) : selectedGame?.name === 'AK' ? (
                        <>
                            <option value={SubGameType.TwoDigit}>Auto / Default: 2 Digit</option>
                            <option value={SubGameType.OneDigitOpen}>Default: 1 Digit Open (0-9)</option>
                        </>
                    ) : (
                        <>
                            <option value={SubGameType.TwoDigit}>Auto / Default: 2 Digit</option>
                            <option value={SubGameType.OneDigitOpen}>Default: 1 Digit Open (0-9)</option>
                            <option value={SubGameType.OneDigitClose}>Default: 1 Digit Close (0-9)</option>
                        </>
                    )}
                </select>
            </div>

            <div className="space-y-2">
                <textarea
                    rows={6}
                    value={bulkInput}
                    onChange={e => setBulkInput(e.target.value)}
                    placeholder={exampleText}
                    className="w-full bg-slate-900 text-white p-4 rounded-xl border border-slate-700 font-mono text-xs sm:text-sm focus:ring-1 focus:ring-emerald-500 leading-relaxed"
                />
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-slate-400">
                    <span><strong className="text-amber-300">12 23 45 Rs20</strong> (2D)</span>
                    <span aria-hidden="true">·</span>
                    <span><strong className="text-sky-300">1x 2x R50</strong> (Open)</span>
                    <span aria-hidden="true">·</span>
                    <span><strong className="text-emerald-300">x5 x6 rs30</strong> (Close)</span>
                    <span aria-hidden="true">·</span>
                    <span><strong className="text-fuchsia-300">K 123 Rs30 Combo</strong> (3–7 digits)</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500">Any separator & R/Rs accepted</span>
                </div>
            </div>

            <BulkBetPreview
                result={bulkResult}
                deduplicate={skipDuplicates}
                onToggleDeduplicate={setSkipDuplicates}
                variant="dealer"
                maxHeightClass="max-h-80"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="text-xs font-mono tabular-nums text-slate-300">
                    Total Booking: <strong className="text-emerald-400 text-sm">PKR {bulkResult.totalStake.toLocaleString()}</strong>
                    {bulkResult.totalEntries > 0 && <span className="text-slate-400 ml-2">({bulkResult.totalEntries} entries)</span>}
                </div>
                <button
                    onClick={handleProcessBets}
                    disabled={!canSubmit}
                    className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-500 text-white font-black py-3 px-10 rounded-xl disabled:opacity-50 transition-all uppercase tracking-widest text-xs shadow-lg shadow-emerald-900/40 cursor-pointer"
                >
                    {isLoading ? 'PROCESSING...' : bulkResult.hasErrors ? 'FIX INVALID LINES' : 'CONFIRM BULK ENTRIES'}
                </button>
            </div>
        </div>
    );
};

const UserTransactionForm: React.FC<{
    users: User[];
    dealerWallet: number;
    onTransaction: (userId: string, amount: number) => Promise<void>;
    onCancel: () => void;
    type: 'Top-Up' | 'Withdrawal';
    showToast: (msg: string, type: 'success' | 'error') => void;
}> = ({ users, dealerWallet, onTransaction, onCancel, type, showToast }) => {
    const [selectedUserId, setSelectedUserId] = useState('');
    const [amount, setAmount] = useState<number | ''>('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const isTopUp = type === 'Top-Up';

    const selectedUser = useMemo(
        () => (Array.isArray(users) ? users.find(u => u.id === selectedUserId) : undefined),
        [users, selectedUserId]
    );

    const parsedAmt = amount === '' ? 0 : Number(amount);
    const hasPositiveAmount = Number.isFinite(parsedAmt) && parsedAmt > 0;
    const safeDealerBal = Math.max(0, Number(dealerWallet) || 0);
    const safeUserBal = selectedUser ? Math.max(0, Number(selectedUser.wallet) || 0) : 0;

    const validationFeedback = useMemo(() => {
        if (isTopUp) {
            if (safeDealerBal <= 0) {
                return {
                    tone: 'error' as const,
                    blocksSubmit: true,
                    message: `Insufficient dealer balance: your available wallet is PKR 0.00. Contact Admin to fund your account first.`,
                };
            }
            if (hasPositiveAmount && parsedAmt > safeDealerBal) {
                return {
                    tone: 'error' as const,
                    blocksSubmit: true,
                    message: `Insufficient dealer balance: PKR ${parsedAmt.toLocaleString(undefined, { minimumFractionDigits: 2 })} exceeds your available PKR ${safeDealerBal.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
                };
            }
            if (hasPositiveAmount) {
                const remaining = Math.round((safeDealerBal - parsedAmt) * 100) / 100;
                return {
                    tone: 'ok' as const,
                    blocksSubmit: false,
                    message: `Balance available — Dealer wallet after transfer: PKR ${remaining.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
                };
            }
            return {
                tone: 'info' as const,
                blocksSubmit: false,
                message: `Your available dealer balance: PKR ${safeDealerBal.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
            };
        }

        if (!selectedUser) {
            return {
                tone: 'info' as const,
                blocksSubmit: false,
                message: 'Select a user account to check their available balance for withdrawal.',
            };
        }
        if (safeUserBal <= 0) {
            return {
                tone: 'error' as const,
                blocksSubmit: true,
                message: `No balance available to withdraw: ${selectedUser.name}'s wallet is PKR 0.00.`,
            };
        }
        if (hasPositiveAmount && parsedAmt > safeUserBal) {
            return {
                tone: 'error' as const,
                blocksSubmit: true,
                message: `Amount exceeds user balance: PKR ${parsedAmt.toLocaleString(undefined, { minimumFractionDigits: 2 })} exceeds ${selectedUser.name}'s available PKR ${safeUserBal.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
            };
        }
        if (hasPositiveAmount) {
            const remaining = Math.round((safeUserBal - parsedAmt) * 100) / 100;
            return {
                tone: 'ok' as const,
                blocksSubmit: false,
                message: `Balance available (${selectedUser.name}) — Remaining user balance after cash-out: PKR ${remaining.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
            };
        }
        return {
            tone: 'info' as const,
            blocksSubmit: false,
            message: `${selectedUser.name}'s available balance: PKR ${safeUserBal.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
        };
    }, [isTopUp, safeDealerBal, selectedUser, safeUserBal, hasPositiveAmount, parsedAmt]);

    const inputClass = `w-full bg-slate-800 p-3 rounded-xl border border-slate-700 focus:ring-2 ${isTopUp ? 'focus:ring-emerald-500' : 'focus:ring-amber-500'} text-white text-sm font-bold min-h-[44px]`;
    const btnClass = `flex-1 min-h-[44px] font-black py-2.5 rounded-lg text-white text-sm shadow-lg ${isTopUp ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-amber-600 hover:bg-amber-500'} disabled:opacity-45 disabled:cursor-not-allowed transition-all uppercase tracking-widest`;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitError(null);
        const amt = Number(amount);
        if (!selectedUserId || !Number.isFinite(amt) || amt <= 0) {
            const msg = 'Enter a valid amount greater than zero.';
            setSubmitError(msg);
            showToast(msg, 'error');
            return;
        }
        if (validationFeedback.blocksSubmit) {
            setSubmitError(validationFeedback.message);
            showToast(validationFeedback.message, 'error');
            return;
        }
        setIsSubmitting(true);
        try {
            await onTransaction(selectedUserId, amt);
        } catch (err: any) {
            const msg = err?.message || `${type} failed.`;
            setSubmitError(msg);
            showToast(msg, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const maxFillValue = isTopUp ? safeDealerBal : safeUserBal;

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 bg-slate-950/70 border border-slate-800 rounded-xl p-3 font-mono tabular-nums">
                <div>
                    <span className="block text-[9px] font-sans font-black uppercase tracking-widest text-slate-400">Your Dealer Wallet</span>
                    <span className={`text-sm font-black ${safeDealerBal > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        PKR {safeDealerBal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </span>
                </div>
                <div className="text-right">
                    <span className="block text-[9px] font-sans font-black uppercase tracking-widest text-slate-400">
                        {selectedUser ? `${selectedUser.name}'s Bal` : 'User Balance'}
                    </span>
                    <span className="text-sm font-black text-white">
                        {selectedUser ? `PKR ${safeUserBal.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—'}
                    </span>
                </div>
            </div>

            <select
                value={selectedUserId}
                onChange={(e) => { setSelectedUserId(e.target.value); setSubmitError(null); }}
                className={inputClass}
                required
            >
                <option value="">-- Choose User --</option>
                {Array.isArray(users) && users.map(u => (
                    <option key={u.id} value={u.id}>
                        {u.name} ({u.id}) — Balance: PKR {u.wallet.toLocaleString(undefined, {minimumFractionDigits: 2})}
                    </option>
                ))}
            </select>

            <div className="flex items-center gap-2">
                <input
                    type="number"
                    value={amount}
                    onChange={(e) => {
                        setSubmitError(null);
                        setAmount(e.target.value === '' ? '' : (Number.isFinite(parseFloat(e.target.value)) ? parseFloat(e.target.value) : ''));
                    }}
                    placeholder="Amount (PKR)"
                    className={inputClass}
                    min="0.01"
                    required
                    step="0.01"
                />
                <button
                    type="button"
                    disabled={maxFillValue <= 0 || (!isTopUp && !selectedUser)}
                    onClick={() => { setSubmitError(null); setAmount(maxFillValue); }}
                    className="min-h-[44px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-[10px] font-black uppercase tracking-widest shrink-0"
                >
                    Max
                </button>
            </div>

            <div
                role={validationFeedback.tone === 'error' ? 'alert' : 'status'}
                className={`rounded-xl border p-3 text-xs font-bold leading-snug ${
                    validationFeedback.tone === 'error'
                        ? 'bg-red-950/70 border-red-500/40 text-red-200'
                        : validationFeedback.tone === 'ok'
                            ? 'bg-emerald-950/60 border-emerald-500/35 text-emerald-200'
                            : 'bg-slate-950/60 border-slate-700 text-slate-300'
                }`}
            >
                {submitError || validationFeedback.message}
            </div>

            <div className="flex gap-3 pt-1">
                <button type="button" disabled={isSubmitting} onClick={onCancel} className="flex-1 min-h-[44px] bg-slate-700 hover:bg-slate-600 text-white font-bold py-2.5 rounded-lg text-sm transition-all uppercase tracking-widest">Cancel</button>
                <button type="submit" disabled={isSubmitting || validationFeedback.blocksSubmit} className={btnClass}>{isSubmitting ? 'Processing...' : type}</button>
            </div>
        </form>
    );
};

const DealerMonitorView: React.FC<{
    dealer: Dealer;
    users: User[];
    games: Game[];
    bets: Bet[];
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>;
    onRefreshData?: () => Promise<void>;
}> = ({ dealer, users, games, bets, fetchWithAuth, onRefreshData }) => {
    const [dateRange, setDateRange] = useState<DateRangeFilter>(EMPTY_DATE_RANGE);
    const [gameFilter, setGameFilter] = useState('ALL');
    const [searchTerm, setSearchTerm] = useState('');
    const [archiveBets, setArchiveBets] = useState<Bet[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);
    const [refreshNonce, setRefreshNonce] = useState(0);
    const [userPerfSort, setUserPerfSort] = useState<SortState<'won' | 'played' | 'name' | 'balance' | 'commRate' | 'userComm'>>({ key: 'won', direction: 'desc' });
    const [marketSort, setMarketSort] = useState<SortState<'name' | 'played' | 'won' | 'dealerComm' | 'bets'>>({ key: 'name', direction: 'asc' });
    const [betSort, setBetSort] = useState<SortState<'date' | 'stake' | 'payout' | 'user' | 'game'>>({ key: 'date', direction: 'desc' });
    const [exposure, setExposure] = useState<{
        summary: { criticalCount: number; warningCount: number; totalOpenStake: number; openMarketsCount: number; highestExposureGame: string | null };
        alerts: any[];
        topExposures: any[];
        personalCapAlerts: any[];
    } | null>(null);
    const [loadingExposure, setLoadingExposure] = useState(false);

    const isDateFiltered = hasDateRange(dateRange);
    const dateRangeLabel = formatDateRangeLabel(dateRange);
    const dateRangeKey = isDateFiltered ? buildDateRangeQuery(dateRange) : '';
    const selectedGameId = gameFilter !== 'ALL' ? ((games || []).find(g => g.name === gameFilter)?.id || '') : '';
    const betsSig = `${(bets || []).length}:${(bets && bets[0]?.id) || ''}`;

    useEffect(() => {
        let cancelled = false;
        const loadExposure = async () => {
            setLoadingExposure(true);
            try {
                const url = selectedGameId ? `/api/dealer/exposure?gameId=${encodeURIComponent(selectedGameId)}` : '/api/dealer/exposure';
                const res = await fetchWithAuth(url);
                if (!res.ok) return;
                const data = await res.json();
                if (!cancelled) setExposure(data);
            } catch {
                // ignore transient network errors
            } finally {
                if (!cancelled) setLoadingExposure(false);
            }
        };
        loadExposure();
        return () => { cancelled = true; };
    }, [betsSig, selectedGameId, refreshNonce, fetchWithAuth]);

    useEffect(() => {
        let cancelled = false;
        if (!isDateFiltered) {
            setArchiveBets(null);
            setIsLoadingArchive(false);
            return;
        }
        const load = async () => {
            setIsLoadingArchive(true);
            try {
                const res = await fetchWithAuth(`/api/dealer/bets?${dateRangeKey}`);
                const data = await res.json();
                if (!cancelled) {
                    setArchiveBets((data.bets || []).map((b: any) => ({ ...b, timestamp: new Date(b.timestamp) })));
                }
            } catch (e) {
                if (!cancelled) setArchiveBets([]);
            } finally {
                if (!cancelled) setIsLoadingArchive(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [dateRangeKey, isDateFiltered, refreshNonce, fetchWithAuth]);

    const sourceBets = isDateFiltered ? (archiveBets || []) : (Array.isArray(bets) ? bets : []);
    const gamesById = useMemo(() => new Map<string, Game>((games || []).map(g => [g.id, g])), [games]);
    const usersById = useMemo(() => new Map<string, User>((users || []).map(u => [String(u.id).toLowerCase(), u])), [users]);
    const q = searchTerm.trim().toLowerCase();

    const filteredBets = useMemo(() => {
        return sourceBets.filter(b => {
            const g = gamesById.get(b.gameId);
            if (gameFilter !== 'ALL' && g?.name !== gameFilter) return false;
            if (!q) return true;
            const u = usersById.get(String(b.userId || '').toLowerCase());
            return (
                (u?.name || '').toLowerCase().includes(q) ||
                (b.userId || '').toLowerCase().includes(q) ||
                (g?.name || '').toLowerCase().includes(q) ||
                (b.numbers || []).some(n => n.toLowerCase().includes(q))
            );
        });
    }, [sourceBets, gamesById, usersById, gameFilter, q]);

    const scopedBets = useMemo(() => {
        return sortItems(filteredBets, betSort, {
            date: (b) => b.timestamp ? new Date(b.timestamp).getTime() : 0,
            stake: (b) => Number(b.totalAmount) || 0,
            payout: (b) => Number(b.payout) || 0,
            user: (b) => usersById.get(String(b.userId || '').toLowerCase())?.name || b.userId || '',
            game: (b) => gamesById.get(b.gameId)?.name || '',
        });
    }, [filteredBets, betSort, usersById, gamesById]);

    const kpis = useMemo(() => {
        let collection = 0;
        let dealerComm = 0;
        let userComm = 0;
        let prizesWon = 0;
        let winningTickets = 0;
        scopedBets.forEach(b => {
            const g = gamesById.get(b.gameId);
            const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && !isDateFiltered && g?.drawStatus === 'NO_RESULT_REFUNDED'));
            if (isRef) return;
            collection += Number(b.totalAmount) || 0;
            dealerComm += Number(b.dealerCommission) || 0;
            userComm += Number(b.userCommission) || 0;
            const win = Number(b.payout) || 0;
            if (win > 0) {
                prizesWon += win;
                winningTickets += 1;
            }
        });
        const netComm = dealerComm - userComm;
        return {
            collection: Math.round(collection * 100) / 100,
            dealerComm: Math.round(dealerComm * 100) / 100,
            userComm: Math.round(userComm * 100) / 100,
            prizesWon: Math.round(prizesWon * 100) / 100,
            netComm: Math.round(netComm * 100) / 100,
            winningTickets
        };
    }, [scopedBets, gamesById, isDateFiltered]);

    const userMonitorRows = useMemo(() => {
        const rows = (users || [])
            .map(u => {
                const uKey = String(u.id).toLowerCase();
                const uBets = scopedBets.filter(b => String(b.userId || '').toLowerCase() === uKey);
                let played = 0;
                let userComm = 0;
                let dealerComm = 0;
                let won = 0;
                uBets.forEach(b => {
                    const g = gamesById.get(b.gameId);
                    const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && !isDateFiltered && g?.drawStatus === 'NO_RESULT_REFUNDED'));
                    if (isRef) return;
                    played += Number(b.totalAmount) || 0;
                    userComm += Number(b.userCommission) || 0;
                    dealerComm += Number(b.dealerCommission) || 0;
                    won += Number(b.payout) || 0;
                });
                return {
                    user: u,
                    betsCount: uBets.length,
                    played: Math.round(played * 100) / 100,
                    userComm: Math.round(userComm * 100) / 100,
                    dealerComm: Math.round(dealerComm * 100) / 100,
                    won: Math.round(won * 100) / 100
                };
            })
            .filter(row => {
                if (!q) return true;
                return row.user.name.toLowerCase().includes(q) || row.user.id.toLowerCase().includes(q) || row.betsCount > 0;
            });

        return sortItems(rows, userPerfSort, {
            won: (r) => r.won,
            played: (r) => r.played,
            name: (r) => r.user.name || '',
            balance: (r) => Number(r.user.wallet) || 0,
            commRate: (r) => Number(r.user.commissionRate) || 0,
            userComm: (r) => r.userComm,
        });
    }, [users, scopedBets, gamesById, isDateFiltered, q, userPerfSort]);

    const marketRows = useMemo(() => {
        const rows = (games || [])
            .filter(g => gameFilter === 'ALL' || g.name === gameFilter)
            .map(g => {
                const gBets = scopedBets.filter(b => b.gameId === g.id);
                let played = 0;
                let dealerComm = 0;
                let userComm = 0;
                let won = 0;
                gBets.forEach(b => {
                    const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && !isDateFiltered && g.drawStatus === 'NO_RESULT_REFUNDED'));
                    if (isRef) return;
                    played += Number(b.totalAmount) || 0;
                    dealerComm += Number(b.dealerCommission) || 0;
                    userComm += Number(b.userCommission) || 0;
                    won += Number(b.payout) || 0;
                });
                const statusLabel = g.drawStatus === 'NO_RESULT_REFUNDED'
                    ? 'REFUNDED'
                    : g.payoutsApproved
                        ? 'SETTLED'
                        : g.winningNumber?.endsWith('_')
                            ? 'OPEN DRAWN'
                            : g.isMarketOpen
                                ? 'OPEN'
                                : 'CLOSED';
                return {
                    game: g,
                    statusLabel,
                    betsCount: gBets.length,
                    played: Math.round(played * 100) / 100,
                    dealerComm: Math.round(dealerComm * 100) / 100,
                    userComm: Math.round(userComm * 100) / 100,
                    won: Math.round(won * 100) / 100
                };
            });

        return sortItems(rows, marketSort, {
            name: (r) => r.game.name || '',
            played: (r) => r.played,
            won: (r) => r.won,
            dealerComm: (r) => r.dealerComm,
            bets: (r) => r.betsCount,
        });
    }, [games, gameFilter, scopedBets, isDateFiltered, marketSort]);

    return (
        <div className="space-y-6">
            <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                    <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border ${
                        isDateFiltered
                            ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {isDateFiltered ? `Archive: ${dateRangeLabel}` : 'Live Dealer Monitor'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                        Clients, commission %, market draws, and winners
                    </span>
                    {isLoadingArchive && (
                        <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading range records...</span>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <input
                        type="text"
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        placeholder="Search user, game, #..."
                        className="min-h-[40px] flex-1 sm:w-44 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                    <select
                        value={gameFilter}
                        onChange={e => setGameFilter(e.target.value)}
                        className="min-h-[40px] bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none"
                        aria-label="Filter dealer monitor by market"
                    >
                        <option value="ALL">All Markets</option>
                        {(games || []).map(g => (
                            <option key={g.id} value={g.name}>{g.name}</option>
                        ))}
                    </select>
                    <DateRangePicker
                        value={dateRange}
                        onChange={setDateRange}
                        inputClassName="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        labelPrefix="Dealer monitor"
                        compact
                    />
                    <button
                        type="button"
                        onClick={() => { setRefreshNonce(n => n + 1); if (onRefreshData) void onRefreshData(); }}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-black uppercase tracking-widest"
                    >
                        Refresh
                    </button>
                    {(isDateFiltered || gameFilter !== 'ALL' || searchTerm) && (
                        <button
                            type="button"
                            onClick={() => { setDateRange(EMPTY_DATE_RANGE); setGameFilter('ALL'); setSearchTerm(''); }}
                            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-[10px] font-black uppercase tracking-widest"
                        >
                            Reset
                        </button>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Dealer Wallet</p>
                    <p className="text-lg sm:text-xl font-black text-emerald-400 font-mono tabular-nums">PKR {(dealer.wallet || 0).toLocaleString()}</p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5">{users.length} user(s)</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Clients Played</p>
                    <p className="text-lg sm:text-xl font-black text-white font-mono tabular-nums">PKR {kpis.collection.toLocaleString()}</p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">{scopedBets.length} ticket(s)</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Dealer Comm ({dealer.commissionRate ?? 0}%)</p>
                    <p className="text-lg sm:text-xl font-black text-amber-400 font-mono tabular-nums">PKR {kpis.dealerComm.toLocaleString()}</p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5">Earned from Admin</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">User Comm Given</p>
                    <p className="text-lg sm:text-xl font-black text-sky-400 font-mono tabular-nums">PKR {kpis.userComm.toLocaleString()}</p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5">Per user rate %</p>
                </div>
                <div className="bg-slate-800/50 border border-emerald-500/30 rounded-2xl p-4">
                    <p className="text-[9px] font-black text-emerald-400 uppercase tracking-widest mb-1">Clients Won</p>
                    <p className="text-lg sm:text-xl font-black text-emerald-400 font-mono tabular-nums">PKR {kpis.prizesWon.toLocaleString()}</p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">{kpis.winningTickets} win(s)</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Net Dealer Comm</p>
                    <p className={`text-lg sm:text-xl font-black font-mono tabular-nums ${kpis.netComm >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        PKR {kpis.netComm.toLocaleString()}
                    </p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5">Dealer - User Comm</p>
                </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden">
                    <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-wrap justify-between items-center gap-2">
                        <h3 className="text-xs sm:text-sm font-black text-emerald-400 uppercase tracking-widest">User Commission % &amp; Performance</h3>
                        <SortControl
                            options={[
                                { key: 'won', label: 'Won' },
                                { key: 'played', label: 'Played' },
                                { key: 'name', label: 'Name' },
                                { key: 'balance', label: 'Balance' },
                                { key: 'commRate', label: 'Comm %' },
                                { key: 'userComm', label: 'Earned' },
                            ]}
                            value={userPerfSort}
                            onChange={setUserPerfSort}
                            variant="dealer"
                        />
                    </div>
                    <div className="md:hidden divide-y divide-slate-800 max-h-[380px] overflow-y-auto font-mono text-xs tabular-nums">
                        {userMonitorRows.length === 0 ? (
                            <div className="p-8 text-center text-slate-500 uppercase tracking-widest">No matching users</div>
                        ) : userMonitorRows.map(({ user, betsCount, played, userComm, won }) => (
                            <div key={user.id} className="p-3.5 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <p className="text-white font-bold uppercase">{user.name}</p>
                                        <p className="text-[10px] text-slate-400">{user.id} · {betsCount} bet(s) · {user.commissionRate ?? 0}%</p>
                                    </div>
                                    <span className="text-xs font-black text-white">Bal: PKR {(user.wallet || 0).toLocaleString()}</span>
                                </div>
                                <div className="grid grid-cols-3 gap-2 bg-slate-950/60 border border-slate-800 rounded-lg p-2">
                                    <div>
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Played</span>
                                        <span className="text-slate-200 font-bold">PKR {played.toLocaleString()}</span>
                                    </div>
                                    <div className="text-center">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">User Got</span>
                                        <span className="text-amber-400 font-bold">PKR {userComm.toLocaleString()}</span>
                                    </div>
                                    <div className="text-right">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Won</span>
                                        <span className="text-emerald-400 font-black">PKR {won.toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="hidden md:block overflow-x-auto max-h-[360px] overflow-y-auto">
                        <table className="w-full text-left min-w-[600px]">
                            <thead className="bg-slate-800/80 sticky top-0">
                                <tr>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">User</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Comm %</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">User Got</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Played</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Won</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Balance</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800 font-mono text-xs tabular-nums">
                                {userMonitorRows.map(({ user, betsCount, played, userComm, won }) => (
                                    <tr key={user.id} className="hover:bg-slate-700/20">
                                        <td className="p-3.5">
                                            <p className="text-white font-bold uppercase">{user.name}</p>
                                            <p className="text-[10px] text-slate-500">{user.id} · {betsCount} bet(s)</p>
                                        </td>
                                        <td className="p-3.5 text-right font-black text-sky-400">{user.commissionRate ?? 0}%</td>
                                        <td className="p-3.5 text-right text-amber-400 font-bold">PKR {userComm.toLocaleString()}</td>
                                        <td className="p-3.5 text-right text-slate-200">PKR {played.toLocaleString()}</td>
                                        <td className="p-3.5 text-right text-emerald-400 font-black">PKR {won.toLocaleString()}</td>
                                        <td className="p-3.5 text-right text-white">PKR {(user.wallet || 0).toLocaleString()}</td>
                                    </tr>
                                ))}
                                {userMonitorRows.length === 0 && (
                                    <tr><td colSpan={6} className="p-10 text-center text-slate-500 uppercase tracking-widest">No matching users</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden">
                    <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-wrap justify-between items-center gap-2">
                        <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">Markets Live Status &amp; Volume</h3>
                        <SortControl
                            options={[
                                { key: 'name', label: 'Name' },
                                { key: 'played', label: 'Played' },
                                { key: 'won', label: 'Won' },
                                { key: 'dealerComm', label: 'D. Comm' },
                                { key: 'bets', label: 'Bets' },
                            ]}
                            value={marketSort}
                            onChange={setMarketSort}
                            variant="dealer"
                        />
                    </div>
                    <div className="md:hidden divide-y divide-slate-800 max-h-[380px] overflow-y-auto font-mono text-xs tabular-nums">
                        {marketRows.map(({ game, statusLabel, betsCount, played, dealerComm, won }) => (
                            <div key={game.id} className="p-3.5 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <p className="text-white font-bold uppercase">{game.name}</p>
                                        <p className="text-[10px] text-slate-400">{formatTime12h(game.drawTime)} · {betsCount} bets</p>
                                    </div>
                                    <div className="text-right">
                                        <span className={`block text-[10px] font-black uppercase ${
                                            statusLabel === 'SETTLED' ? 'text-emerald-400' :
                                            statusLabel === 'OPEN' ? 'text-amber-400' :
                                            statusLabel === 'REFUNDED' ? 'text-sky-400' :
                                            statusLabel === 'OPEN DRAWN' ? 'text-purple-400' :
                                            'text-slate-400'
                                        }`}>{statusLabel}</span>
                                        <span className="text-xs font-black text-amber-400">{game.winningNumber || (statusLabel === 'REFUNDED' ? 'REFUND' : 'PENDING')}</span>
                                    </div>
                                </div>
                                <div className="grid grid-cols-3 gap-2 bg-slate-950/60 border border-slate-800 rounded-lg p-2">
                                    <div>
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Played</span>
                                        <span className="text-white font-bold">PKR {played.toLocaleString()}</span>
                                    </div>
                                    <div className="text-center">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">D. Comm</span>
                                        <span className="text-amber-400 font-bold">PKR {dealerComm.toLocaleString()}</span>
                                    </div>
                                    <div className="text-right">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Won</span>
                                        <span className="text-emerald-400 font-black">PKR {won.toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="hidden md:block overflow-x-auto max-h-[360px] overflow-y-auto">
                        <table className="w-full text-left min-w-[560px]">
                            <thead className="bg-slate-800/80 sticky top-0">
                                <tr>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Market</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Status</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Result</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Played</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">D. Comm</th>
                                    <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Won</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800 font-mono text-xs tabular-nums">
                                {marketRows.map(({ game, statusLabel, betsCount, played, dealerComm, won }) => (
                                    <tr key={game.id} className="hover:bg-slate-700/20">
                                        <td className="p-3.5">
                                            <p className="text-white font-bold uppercase">{game.name}</p>
                                            <p className="text-[10px] text-slate-500">{formatTime12h(game.drawTime)} · {betsCount} bets</p>
                                        </td>
                                        <td className="p-3.5">
                                            <span className={`text-[10px] font-black uppercase ${
                                                statusLabel === 'SETTLED' ? 'text-emerald-400' :
                                                statusLabel === 'OPEN' ? 'text-amber-400' :
                                                statusLabel === 'REFUNDED' ? 'text-sky-400' :
                                                statusLabel === 'OPEN DRAWN' ? 'text-purple-400' :
                                                'text-slate-400'
                                            }`}>{statusLabel}</span>
                                        </td>
                                        <td className="p-3.5 font-black text-amber-400">{game.winningNumber || (statusLabel === 'REFUNDED' ? 'REFUND' : 'PENDING')}</td>
                                        <td className="p-3.5 text-right text-white">PKR {played.toLocaleString()}</td>
                                        <td className="p-3.5 text-right text-amber-400">PKR {dealerComm.toLocaleString()}</td>
                                        <td className="p-3.5 text-right text-emerald-400 font-bold">PKR {won.toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {!isDateFiltered && (
                <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden">
                    <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">
                                Live Number Exposure &amp; Limit Alerts
                            </h3>
                            <p className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                                Open-draw numbers approaching global caps, 90% winner pool limits, or user per-draw limits
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
                            <span className="text-red-400 font-black uppercase">
                                {exposure?.summary?.criticalCount ?? 0} Critical
                            </span>
                            <span className="text-amber-400 font-black uppercase">
                                {exposure?.summary?.warningCount ?? 0} Warning
                            </span>
                            {loadingExposure && <span className="text-slate-400 animate-pulse">Refreshing...</span>}
                        </div>
                    </div>

                    <div className="p-4 space-y-4">
                        {(!exposure || (exposure.alerts.length === 0 && exposure.topExposures.length === 0 && exposure.personalCapAlerts.length === 0)) ? (
                            <p className="text-xs text-slate-500 font-bold uppercase tracking-widest text-center py-4">
                                No open-market number exposures recorded in the active cycle yet.
                            </p>
                        ) : (
                            <>
                                {exposure.alerts.length > 0 && (
                                    <div className="space-y-2">
                                        <p className="text-[10px] font-black text-amber-400 uppercase tracking-widest">Threshold Alerts ({exposure.alerts.length})</p>
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                            {exposure.alerts.slice(0, 9).map((a: any, idx: number) => (
                                                <div key={`${a.gameId}-${a.subGameType}-${a.number}-${idx}`} className={`rounded-xl border p-3 font-mono tabular-nums ${
                                                    a.severity === 'CRITICAL'
                                                        ? 'bg-red-950/35 border-red-500/35'
                                                        : 'bg-amber-950/30 border-amber-500/30'
                                                }`}>
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-white font-black text-sm">{a.gameName} #{a.number}</span>
                                                        <span className={`text-[10px] font-black uppercase ${a.severity === 'CRITICAL' ? 'text-red-400' : 'text-amber-400'}`}>
                                                            {a.severity}
                                                        </span>
                                                    </div>
                                                    <p className="text-[10px] text-slate-400 mt-0.5">{a.subGameType} · {a.uniqueUsers} player(s)</p>
                                                    <p className="text-xs text-slate-200 mt-1.5">
                                                        Stake: <strong>PKR {Number(a.currentStake || 0).toLocaleString()}</strong>
                                                        {a.globalLimit > 0 ? ` / ${Number(a.globalLimit).toLocaleString()} (${a.utilizationPct}%)` : ''}
                                                    </p>
                                                    <p className="text-[10px] text-slate-300 mt-0.5">{a.reason}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {exposure.personalCapAlerts.length > 0 && (
                                    <div className="space-y-2">
                                        <p className="text-[10px] font-black text-sky-400 uppercase tracking-widest">User Per-Draw Cap Usage &ge; 80% ({exposure.personalCapAlerts.length})</p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                            {exposure.personalCapAlerts.slice(0, 6).map((p: any, idx: number) => (
                                                <div key={`${p.userId}-${p.gameId}-${idx}`} className="rounded-xl border border-slate-700 bg-slate-900/70 p-3 font-mono text-xs tabular-nums">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-white font-bold truncate">{p.userName} ({p.gameName})</span>
                                                        <span className={`text-[10px] font-black ${p.severity === 'CRITICAL' ? 'text-red-400' : 'text-amber-400'}`}>{p.utilizationPct}%</span>
                                                    </div>
                                                    <p className="text-[11px] text-slate-300 mt-1">
                                                        PKR {Number(p.usedAmount || 0).toLocaleString()} / {Number(p.limitAmount || 0).toLocaleString()}
                                                    </p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {exposure.topExposures.length > 0 && (
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left min-w-[600px] font-mono text-xs tabular-nums">
                                            <thead className="bg-slate-900/80 border-b border-slate-700">
                                                <tr>
                                                    <th className="p-2.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Market / #</th>
                                                    <th className="p-2.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Mode</th>
                                                    <th className="p-2.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Client Stake</th>
                                                    <th className="p-2.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Est. Payout</th>
                                                    <th className="p-2.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Status</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-800">
                                                {exposure.topExposures.slice(0, 10).map((row: any, idx: number) => (
                                                    <tr key={`${row.gameId}-${row.subGameType}-${row.number}-${idx}`} className="hover:bg-slate-700/20">
                                                        <td className="p-2.5 font-bold text-white">{row.gameName} <span className="text-emerald-400">#{row.number}</span></td>
                                                        <td className="p-2.5 text-slate-300">{row.subGameType}</td>
                                                        <td className="p-2.5 text-right text-slate-200">PKR {Number(row.currentStake || 0).toLocaleString()}</td>
                                                        <td className="p-2.5 text-right text-amber-400 font-bold">PKR {Number(row.potentialPayout || 0).toLocaleString()}</td>
                                                        <td className={`p-2.5 text-right text-[10px] font-black uppercase ${
                                                            row.severity === 'CRITICAL' ? 'text-red-400' : row.severity === 'WARNING' ? 'text-amber-400' : 'text-emerald-400'
                                                        }`}>{row.severity}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>
            )}

            <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-wrap justify-between items-center gap-2">
                    <div>
                        <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">All Client Bets &amp; Outcomes (Full Numbers)</h3>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">Showing {Math.min(scopedBets.length, 200)} of {scopedBets.length}</span>
                    </div>
                    <SortControl
                        options={[
                            { key: 'date', label: 'Date' },
                            { key: 'stake', label: 'Amount' },
                            { key: 'payout', label: 'Payout' },
                            { key: 'user', label: 'User' },
                            { key: 'game', label: 'Market' },
                        ]}
                        value={betSort}
                        onChange={setBetSort}
                        variant="dealer"
                    />
                </div>
                <div className="md:hidden divide-y divide-slate-800 max-h-[460px] overflow-y-auto font-mono text-xs tabular-nums">
                    {scopedBets.length === 0 ? (
                        <div className="p-10 text-center text-slate-500 uppercase tracking-widest">No bets matching monitor filters</div>
                    ) : scopedBets.slice(0, 200).map(bet => {
                        const u = usersById.get(String(bet.userId || '').toLowerCase());
                        const g = gamesById.get(bet.gameId);
                        const isRef = Boolean(bet.isRefunded || bet.settlementStatus === 'NO_RESULT_REFUNDED' || (!bet.settlementStatus && !isDateFiltered && g?.drawStatus === 'NO_RESULT_REFUNDED'));
                        const payout = isRef ? 0 : (Number(bet.payout) || 0);
                        const isPending = !isRef && !bet.settlementStatus && (!g?.winningNumber || g.winningNumber.endsWith('_'));
                        return (
                            <div key={bet.id} className="p-3.5 space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <p className="text-white font-bold uppercase">{u?.name || bet.userId}</p>
                                        <p className="text-[10px] text-sky-400 font-bold">{g?.name || 'Game'} [{bet.subGameType}]</p>
                                    </div>
                                    <span className="text-[10px] text-slate-400">{new Date(bet.timestamp).toLocaleTimeString()}</span>
                                </div>
                                <p className="text-[11px] text-slate-200 break-words leading-relaxed bg-slate-950/60 border border-slate-800 rounded-lg p-2">
                                    {Array.isArray(bet.numbers) ? bet.numbers.join(', ') : ''}
                                </p>
                                <div className="grid grid-cols-3 gap-2 text-[11px]">
                                    <div>
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Stake</span>
                                        <span className="text-white font-bold">PKR {(bet.totalAmount || 0).toLocaleString()}</span>
                                    </div>
                                    <div className="text-center">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">U. Comm</span>
                                        <span className="text-sky-400">{!isRef && Number(bet.userCommission) > 0 ? `+${Number(bet.userCommission).toFixed(2)}` : '-'}</span>
                                    </div>
                                    <div className="text-right font-bold">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Outcome</span>
                                        {isRef ? <span className="text-sky-400">Refunded</span> : payout > 0 ? <span className="text-emerald-400">+{payout.toLocaleString()}</span> : isPending ? <span className="text-amber-400">Live</span> : <span className="text-slate-500">Closed</span>}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
                <div className="hidden md:block overflow-x-auto max-h-[420px] overflow-y-auto">
                    <table className="w-full text-left min-w-[740px]">
                        <thead className="bg-slate-800/80 sticky top-0">
                            <tr>
                                <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Time</th>
                                <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">User</th>
                                <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest">Game / Type &amp; Full Numbers</th>
                                <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Stake</th>
                                <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">User Comm</th>
                                <th className="p-3.5 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Prize / Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 font-mono text-xs tabular-nums">
                            {scopedBets.slice(0, 200).map(bet => {
                                const u = usersById.get(String(bet.userId || '').toLowerCase());
                                const g = gamesById.get(bet.gameId);
                                const isRef = Boolean(bet.isRefunded || bet.settlementStatus === 'NO_RESULT_REFUNDED' || (!bet.settlementStatus && !isDateFiltered && g?.drawStatus === 'NO_RESULT_REFUNDED'));
                                const payout = isRef ? 0 : (Number(bet.payout) || 0);
                                const isPending = !isRef && !bet.settlementStatus && (!g?.winningNumber || g.winningNumber.endsWith('_'));
                                return (
                                    <tr key={bet.id} className="hover:bg-slate-700/20">
                                        <td className="p-3.5 text-slate-400 whitespace-nowrap align-top">{new Date(bet.timestamp).toLocaleTimeString()}</td>
                                        <td className="p-3.5 align-top">
                                            <p className="text-white font-bold uppercase">{u?.name || bet.userId}</p>
                                            <p className="text-[10px] text-slate-500">{u ? `${u.commissionRate ?? 0}% comm` : bet.userId}</p>
                                        </td>
                                        <td className="p-3.5 align-top">
                                            <div className="flex items-center gap-2">
                                                <span className="text-sky-400 font-bold uppercase">{g?.name || 'Game'}</span>
                                                <span className="text-[10px] text-slate-400">[{bet.subGameType}]</span>
                                            </div>
                                            <div className="text-[11px] text-slate-200 break-words whitespace-normal max-w-md leading-relaxed mt-0.5">
                                                {Array.isArray(bet.numbers) ? bet.numbers.join(', ') : ''}
                                            </div>
                                        </td>
                                        <td className="p-3.5 text-right text-white font-bold align-top">PKR {(bet.totalAmount || 0).toLocaleString()}</td>
                                        <td className="p-3.5 text-right text-sky-400 align-top">
                                            {!isRef && Number(bet.userCommission) > 0 ? `+PKR ${Number(bet.userCommission).toFixed(2)}` : '-'}
                                        </td>
                                        <td className="p-3.5 text-right font-bold align-top">
                                            {isRef ? (
                                                <span className="text-sky-400">Refunded</span>
                                            ) : payout > 0 ? (
                                                <span className="text-emerald-400">WON +PKR {payout.toLocaleString()}</span>
                                            ) : isPending ? (
                                                <span className="text-amber-400">Live</span>
                                            ) : (
                                                <span className="text-slate-500">Closed</span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                            {scopedBets.length === 0 && (
                                <tr><td colSpan={6} className="p-10 text-center text-slate-500 uppercase tracking-widest">No bets matching monitor filters</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

const DealerUserLedgerView: React.FC<{
    dealer: Dealer;
    users: User[];
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>;
    onViewUserLedger: (user: User) => void;
    onRefreshData?: () => Promise<void>;
}> = ({ dealer, users, fetchWithAuth, onViewUserLedger, onRefreshData }) => {
    const [dateRange, setDateRange] = useState<DateRangeFilter>(EMPTY_DATE_RANGE);
    const [userFilter, setUserFilter] = useState('ALL');
    const [txTypeFilter, setTxTypeFilter] = useState<'ALL_USER' | 'DEPOSIT' | 'WITHDRAWAL' | 'USER_COMM' | 'COLLECTION_COMM' | 'ALL'>('ALL_USER');
    const [searchTerm, setSearchTerm] = useState('');
    const [archiveLedger, setArchiveLedger] = useState<LedgerEntry[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);
    const [refreshNonce, setRefreshNonce] = useState(0);
    const [sort, setSort] = useState<SortState<'date' | 'user' | 'amount' | 'debit' | 'credit' | 'balance'>>({ key: 'date', direction: 'desc' });

    const isDateFiltered = hasDateRange(dateRange);
    const dateRangeLabel = formatDateRangeLabel(dateRange);
    const dateRangeKey = isDateFiltered ? buildDateRangeQuery(dateRange) : '';

    useEffect(() => {
        let cancelled = false;
        if (!isDateFiltered && refreshNonce === 0) {
            setArchiveLedger(null);
            setIsLoadingArchive(false);
            return;
        }
        const load = async () => {
            setIsLoadingArchive(true);
            try {
                const url = isDateFiltered ? `/api/dealer/ledger?${dateRangeKey}` : '/api/dealer/ledger';
                const res = await fetchWithAuth(url);
                const data = await res.json();
                if (!cancelled) {
                    setArchiveLedger((data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) })));
                }
            } catch (e) {
                if (!cancelled) setArchiveLedger([]);
            } finally {
                if (!cancelled) setIsLoadingArchive(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [dateRangeKey, isDateFiltered, refreshNonce, fetchWithAuth]);

    const sortedUsersForMatch = useMemo(() => {
        return [...(users || [])].sort((a, b) => (b.id?.length || 0) - (a.id?.length || 0) || (b.name?.length || 0) - (a.name?.length || 0));
    }, [users]);

    const classifyDealerLedgerEntry = (entry: LedgerEntry) => {
        const desc = String(entry.description || '');
        const lower = desc.toLowerCase();

        const matchedUser = sortedUsersForMatch.find(u => {
            const idLower = String(u.id || '').toLowerCase();
            const nameLower = String(u.name || '').toLowerCase();
            return (
                (idLower && (lower.includes(`(${idLower})`) || lower.endsWith(`: ${idLower}`) || lower.includes(`: ${idLower} `))) ||
                (nameLower && (lower.includes(`· ${nameLower}`) || lower.includes(`: ${nameLower}`)))
            );
        }) || null;

        type Category = 'DEPOSIT' | 'WITHDRAWAL' | 'USER_COMM' | 'USER_COMM_REVERSAL' | 'COLLECTION_COMM' | 'COMM_REVERSAL' | 'OTHER';
        let category: Category = 'OTHER';
        let categoryLabel = 'Dealer Account';

        if (lower.startsWith('user deposit:') || lower.startsWith('user allocation:')) {
            category = 'DEPOSIT';
            categoryLabel = lower.startsWith('user allocation:') ? 'Initial Allocation' : 'Deposit to User';
        } else if (lower.startsWith('user payout:')) {
            category = 'WITHDRAWAL';
            categoryLabel = 'Withdrawal from User';
        } else if (lower.startsWith('no-result user commission reversal')) {
            category = 'USER_COMM_REVERSAL';
            categoryLabel = 'User Comm Reversal';
        } else if (lower.startsWith('user commission')) {
            category = 'USER_COMM';
            categoryLabel = 'User Commission Paid';
        } else if (lower.startsWith('no-result commission reversal')) {
            category = 'COMM_REVERSAL';
            categoryLabel = 'Coll. Comm Reversal';
        } else if (lower.startsWith('collection commission')) {
            category = 'COLLECTION_COMM';
            categoryLabel = 'Collection Commission';
        } else if (lower.includes('admin')) {
            categoryLabel = 'Admin ↔ Dealer';
        }

        const isUserTx = category !== 'OTHER' || !!matchedUser;
        return { category, categoryLabel, matchedUser, isUserTx };
    };

    const rawSource = useMemo(() => {
        if (isDateFiltered) return archiveLedger || [];
        if (archiveLedger !== null) return archiveLedger;
        return Array.isArray(dealer?.ledger) ? dealer.ledger : [];
    }, [isDateFiltered, archiveLedger, dealer?.ledger]);

    const filteredRows = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        const filtered = rawSource
            .map(entry => ({ entry, ...classifyDealerLedgerEntry(entry) }))
            .filter(item => {
                if (txTypeFilter === 'ALL_USER' && !item.isUserTx) return false;
                if (txTypeFilter === 'DEPOSIT' && item.category !== 'DEPOSIT') return false;
                if (txTypeFilter === 'WITHDRAWAL' && item.category !== 'WITHDRAWAL') return false;
                if (txTypeFilter === 'USER_COMM' && item.category !== 'USER_COMM' && item.category !== 'USER_COMM_REVERSAL') return false;
                if (txTypeFilter === 'COLLECTION_COMM' && item.category !== 'COLLECTION_COMM' && item.category !== 'COMM_REVERSAL') return false;

                if (userFilter !== 'ALL') {
                    const targetIdLower = userFilter.toLowerCase();
                    const targetUser = (users || []).find(u => u.id.toLowerCase() === targetIdLower);
                    const descLower = String(item.entry.description || '').toLowerCase();
                    const matches = item.matchedUser
                        ? item.matchedUser.id.toLowerCase() === targetIdLower
                        : (descLower.includes(targetIdLower) || (targetUser?.name && descLower.includes(targetUser.name.toLowerCase())));
                    if (!matches) return false;
                }

                if (q) {
                    const text = `${item.entry.description} ${item.categoryLabel} ${item.matchedUser?.name || ''} ${item.matchedUser?.id || ''}`.toLowerCase();
                    if (!text.includes(q)) return false;
                }
                return true;
            });

        return sortItems(filtered, sort, {
            date: (item) => item.entry.timestamp ? new Date(item.entry.timestamp).getTime() : 0,
            user: (item) => item.matchedUser?.name || item.entry.description || '',
            amount: (item) => Math.max(Number(item.entry.debit) || 0, Number(item.entry.credit) || 0),
            debit: (item) => Number(item.entry.debit) || 0,
            credit: (item) => Number(item.entry.credit) || 0,
            balance: (item) => Number(item.entry.balance) || 0,
        });
    }, [rawSource, txTypeFilter, userFilter, users, searchTerm, sort]);

    const totals = useMemo(() => {
        let deposits = 0;
        let withdrawals = 0;
        let userComm = 0;
        let userCommRev = 0;
        let collComm = 0;
        let collCommRev = 0;
        rawSource.forEach(entry => {
            const { category, matchedUser } = classifyDealerLedgerEntry(entry);
            if (userFilter !== 'ALL') {
                const targetIdLower = userFilter.toLowerCase();
                const targetUser = (users || []).find(u => u.id.toLowerCase() === targetIdLower);
                const descLower = String(entry.description || '').toLowerCase();
                const matches = matchedUser
                    ? matchedUser.id.toLowerCase() === targetIdLower
                    : (descLower.includes(targetIdLower) || (targetUser?.name && descLower.includes(targetUser.name.toLowerCase())));
                if (!matches) return;
            }
            if (category === 'DEPOSIT') deposits += Number(entry.debit) || 0;
            else if (category === 'WITHDRAWAL') withdrawals += Number(entry.credit) || 0;
            else if (category === 'USER_COMM') userComm += Number(entry.debit) || 0;
            else if (category === 'USER_COMM_REVERSAL') userCommRev += Number(entry.credit) || 0;
            else if (category === 'COLLECTION_COMM') collComm += Number(entry.credit) || 0;
            else if (category === 'COMM_REVERSAL') collCommRev += Number(entry.debit) || 0;
        });
        const netUserComm = Math.round((userComm - userCommRev) * 100) / 100;
        const netCollComm = Math.round((collComm - collCommRev) * 100) / 100;
        const netFlow = Math.round((withdrawals - deposits) * 100) / 100;
        return {
            deposits: Math.round(deposits * 100) / 100,
            withdrawals: Math.round(withdrawals * 100) / 100,
            netUserComm,
            netCollComm,
            netFlow
        };
    }, [rawSource, userFilter, users]);

    const selectedUserObj = userFilter !== 'ALL' ? (users || []).find(u => u.id === userFilter) : null;

    return (
        <div className="space-y-6">
            <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                        <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border ${
                            isDateFiltered
                                ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                                : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        }`}>
                            {isDateFiltered ? `Archive: ${dateRangeLabel}` : 'Current Daily Cycle'}
                        </span>
                        <span className="text-xs font-mono text-slate-400">Dealer Wallet ↔ Managed Users Ledger</span>
                        {isLoadingArchive && (
                            <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading range entries...</span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            placeholder="Search user or note..."
                            className="min-h-[40px] flex-1 sm:w-44 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                        <select
                            value={userFilter}
                            onChange={e => setUserFilter(e.target.value)}
                            className="min-h-[40px] bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none focus:border-emerald-500"
                            aria-label="Filter dealer-user ledger by user"
                        >
                            <option value="ALL">All Users</option>
                            {(users || []).map(u => (
                                <option key={u.id} value={u.id}>{u.name} ({u.id})</option>
                            ))}
                        </select>
                        <DateRangePicker
                            value={dateRange}
                            onChange={(next) => { setDateRange(next); if (!hasDateRange(next)) setRefreshNonce(0); }}
                            inputClassName="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                            labelPrefix="Dealer-User ledger"
                            compact
                        />
                        <button
                            type="button"
                            disabled={isLoadingArchive}
                            onClick={() => { setRefreshNonce(n => n + 1); if (onRefreshData) void onRefreshData(); }}
                            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-500/30 text-emerald-300 text-[10px] font-black uppercase tracking-widest"
                        >
                            {isLoadingArchive ? 'Refreshing...' : 'Refresh'}
                        </button>
                        {(isDateFiltered || userFilter !== 'ALL' || searchTerm || txTypeFilter !== 'ALL_USER') && (
                            <button
                                type="button"
                                onClick={() => { setDateRange(EMPTY_DATE_RANGE); setUserFilter('ALL'); setSearchTerm(''); setTxTypeFilter('ALL_USER'); setRefreshNonce(0); }}
                                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-[10px] font-black uppercase tracking-widest"
                            >
                                Reset
                            </button>
                        )}
                    </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-700/70">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {[
                            { id: 'ALL_USER', label: 'All Dealer ↔ User' },
                            { id: 'DEPOSIT', label: 'Deposits Sent' },
                            { id: 'WITHDRAWAL', label: 'Withdrawals Received' },
                            { id: 'USER_COMM', label: 'User Commissions' },
                            { id: 'COLLECTION_COMM', label: 'Collection Commissions' },
                            { id: 'ALL', label: 'Full Dealer Ledger' }
                        ].map(t => (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => setTxTypeFilter(t.id as any)}
                                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                                    txTypeFilter === t.id ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/20' : 'bg-slate-900/70 text-slate-400 hover:text-white border border-slate-700'
                                }`}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>
                    <SortControl
                        options={[
                            { key: 'date', label: 'Date' },
                            { key: 'amount', label: 'Amount' },
                            { key: 'balance', label: 'Balance' },
                            { key: 'debit', label: 'Debit' },
                            { key: 'credit', label: 'Credit' },
                            { key: 'user', label: 'User' },
                        ]}
                        value={sort}
                        onChange={setSort}
                        variant="dealer"
                    />
                </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 sm:p-5">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Deposits (Dealer → User)</p>
                    <p className="text-lg sm:text-2xl font-black text-red-400 font-mono tabular-nums">PKR {totals.deposits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 sm:p-5">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Withdrawals (User → Dealer)</p>
                    <p className="text-lg sm:text-2xl font-black text-emerald-400 font-mono tabular-nums">PKR {totals.withdrawals.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 sm:p-5">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">User Comm Paid</p>
                    <p className="text-lg sm:text-2xl font-black text-sky-400 font-mono tabular-nums">PKR {totals.netUserComm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                    <p className="text-[10px] font-mono text-amber-400 mt-0.5 tabular-nums">Coll. Comm Earned: +PKR {totals.netCollComm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 sm:p-5">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Net User Cash Flow</p>
                    <p className={`text-lg sm:text-2xl font-black font-mono tabular-nums ${totals.netFlow >= 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {totals.netFlow >= 0 ? '+' : '-'}PKR {Math.abs(totals.netFlow).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5">Withdrawals − Deposits</p>
                </div>
            </div>

            <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden shadow-2xl">
                <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-wrap justify-between items-center gap-3">
                    <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">
                        Dealer to Users Transaction Ledger ({filteredRows.length})
                    </h3>
                    {selectedUserObj && (
                        <button
                            type="button"
                            onClick={() => onViewUserLedger(selectedUserObj)}
                            className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 text-[10px] font-black uppercase tracking-widest hover:bg-cyan-500/25"
                        >
                            View {selectedUserObj.name}&apos;s Own Ledger
                        </button>
                    )}
                </div>

                {/* Redesigned Aligned Mobile Ledger Cards */}
                <div className="md:hidden divide-y divide-slate-800 font-mono text-xs tabular-nums">
                    {isLoadingArchive ? (
                        <div className="p-10 text-center text-cyan-400 uppercase tracking-widest animate-pulse">Loading entries for {dateRangeLabel}...</div>
                    ) : filteredRows.length === 0 ? (
                        <div className="p-10 text-center text-slate-500 uppercase tracking-widest">No Dealer-to-User transactions recorded for this selection</div>
                    ) : filteredRows.map(({ entry, category, categoryLabel, matchedUser }) => (
                        <div key={entry.id} className="p-3.5 space-y-2.5 bg-slate-900/35">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <span className={`block text-[10px] font-black uppercase tracking-wider ${
                                        category === 'DEPOSIT' ? 'text-red-400' :
                                        category === 'WITHDRAWAL' ? 'text-emerald-400' :
                                        category === 'USER_COMM' || category === 'COMM_REVERSAL' ? 'text-sky-400' :
                                        category === 'COLLECTION_COMM' || category === 'USER_COMM_REVERSAL' ? 'text-amber-400' :
                                        'text-slate-300'
                                    }`}>{categoryLabel}</span>
                                    {matchedUser && (
                                        <button
                                            type="button"
                                            onClick={() => onViewUserLedger(matchedUser)}
                                            className="text-left font-sans text-xs text-white font-bold uppercase hover:text-cyan-400 mt-0.5"
                                        >
                                            {matchedUser.name} <span className="text-[10px] font-mono text-slate-400">({matchedUser.id})</span>
                                        </button>
                                    )}
                                </div>
                                <span className="text-[10px] text-slate-400 shrink-0 text-right">{new Date(entry.timestamp).toLocaleString()}</span>
                            </div>
                            <p className="font-sans text-xs text-slate-200 break-words leading-snug">{entry.description}</p>
                            <div className="grid grid-cols-3 gap-2 bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                                <div>
                                    <span className="block text-[9px] font-sans font-black uppercase text-slate-500">Debit</span>
                                    <span className={`text-xs font-bold ${entry.debit > 0 ? 'text-red-400' : 'text-slate-600'}`}>
                                        {entry.debit > 0 ? `-${entry.debit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                    </span>
                                </div>
                                <div className="text-center">
                                    <span className="block text-[9px] font-sans font-black uppercase text-slate-500">Credit</span>
                                    <span className={`text-xs font-bold ${entry.credit > 0 ? 'text-emerald-400' : 'text-slate-600'}`}>
                                        {entry.credit > 0 ? `+${entry.credit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                    </span>
                                </div>
                                <div className="text-right">
                                    <span className="block text-[9px] font-sans font-black uppercase text-slate-500">Dealer Bal</span>
                                    <span className="text-xs font-black text-white">
                                        {entry.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left min-w-[780px] font-mono text-xs tabular-nums">
                        <thead className="bg-slate-800/80 border-b border-slate-700">
                            <tr>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest">Timestamp</th>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest">User</th>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest">Type</th>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest">Description</th>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Debit (Out)</th>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Credit (In)</th>
                                <th className="p-4 text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Dealer Balance</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                            {isLoadingArchive ? (
                                <tr><td colSpan={7} className="p-12 text-center text-cyan-400 uppercase tracking-widest animate-pulse">Loading entries for {dateRangeLabel}...</td></tr>
                            ) : filteredRows.length === 0 ? (
                                <tr><td colSpan={7} className="p-12 text-center text-slate-500 uppercase tracking-widest">No Dealer-to-User transactions recorded for this selection</td></tr>
                            ) : filteredRows.map(({ entry, category, categoryLabel, matchedUser }) => (
                                <tr key={entry.id} className="hover:bg-slate-700/20 transition-colors">
                                    <td className="p-4 text-slate-400 whitespace-nowrap">{new Date(entry.timestamp).toLocaleString()}</td>
                                    <td className="p-4">
                                        {matchedUser ? (
                                            <button
                                                type="button"
                                                onClick={() => onViewUserLedger(matchedUser)}
                                                className="text-left group"
                                            >
                                                <p className="text-white font-bold uppercase group-hover:text-cyan-400 transition-colors">{matchedUser.name}</p>
                                                <p className="text-[10px] text-slate-500">{matchedUser.id}</p>
                                            </button>
                                        ) : (
                                            <span className="text-slate-500 uppercase">Dealer Account</span>
                                        )}
                                    </td>
                                    <td className="p-4">
                                        <span className={`text-[10px] font-black uppercase ${
                                            category === 'DEPOSIT' ? 'text-red-400' :
                                            category === 'WITHDRAWAL' ? 'text-emerald-400' :
                                            category === 'USER_COMM' || category === 'COMM_REVERSAL' ? 'text-sky-400' :
                                            category === 'COLLECTION_COMM' || category === 'USER_COMM_REVERSAL' ? 'text-amber-400' :
                                            'text-slate-300'
                                        }`}>{categoryLabel}</span>
                                    </td>
                                    <td className="p-4 text-slate-200">{entry.description}</td>
                                    <td className="p-4 text-right text-red-400">{entry.debit > 0 ? `-${entry.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '-'}</td>
                                    <td className="p-4 text-right text-emerald-400">{entry.credit > 0 ? `+${entry.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '-'}</td>
                                    <td className="p-4 text-right font-black text-white">PKR {entry.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

const BetHistoryView: React.FC<{ bets: Bet[], games: Game[], users: User[], fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>, onRefreshData?: () => Promise<void> }> = ({ bets, games, users, fetchWithAuth, onRefreshData }) => {
    const [dateRange, setDateRange] = useState<DateRangeFilter>(EMPTY_DATE_RANGE);
    const [searchTerm, setSearchTerm] = useState('');
    const [sort, setSort] = useState<SortState<'date' | 'stake' | 'payout' | 'user' | 'game'>>({ key: 'date', direction: 'desc' });
    const [page, setPage] = useState(1);
    const [refreshNonce, setRefreshNonce] = useState(0);
    const [queryResult, setQueryResult] = useState<{
        items: any[];
        total: number;
        page: number;
        totalPages: number;
        loading: boolean;
    }>({ items: [], total: 0, page: 1, totalPages: 1, loading: false });

    const HISTORY_PAGE_SIZE = 20;
    const isDateFiltered = hasDateRange(dateRange);
    const dateRangeLabel = formatDateRangeLabel(dateRange);
    const dateRangeKey = isDateFiltered ? buildDateRangeQuery(dateRange) : '';
    const betsSig = `${(bets || []).length}:${(bets && bets[0]?.id) || ''}`;
    const usesServerPaging = sort.key !== 'payout';

    useEffect(() => {
        setPage(1);
    }, [dateRangeKey, searchTerm, sort.key, sort.direction]);

    useEffect(() => {
        if (!usesServerPaging) return;
        let cancelled = false;
        const sortKeyMap: Record<string, string> = {
            date: 'date',
            stake: 'stake',
            user: 'user',
            game: 'game',
        };
        const timer = setTimeout(async () => {
            setQueryResult(prev => ({ ...prev, loading: true }));
            try {
                const params = new URLSearchParams(isDateFiltered ? dateRangeKey : '');
                if (searchTerm.trim()) params.set('search', searchTerm.trim());
                params.set('sortKey', sortKeyMap[sort.key] || 'date');
                params.set('sortDir', sort.direction);
                params.set('page', String(page));
                params.set('pageSize', String(HISTORY_PAGE_SIZE));
                const res = await fetchWithAuth(`/api/dealer/bets/query?${params.toString()}`);
                if (!res.ok) throw new Error('Query failed');
                const data = await res.json();
                if (!cancelled) {
                    setQueryResult({
                        items: (data.items || []).map((b: any) => ({ ...b, timestamp: new Date(b.timestamp) })),
                        total: Number(data.total) || 0,
                        page: Number(data.page) || 1,
                        totalPages: Number(data.totalPages) || 1,
                        loading: false,
                    });
                }
            } catch {
                if (!cancelled) setQueryResult(prev => ({ ...prev, loading: false }));
            }
        }, searchTerm ? 200 : 0);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [dateRangeKey, isDateFiltered, searchTerm, sort.key, sort.direction, page, betsSig, refreshNonce, usesServerPaging, fetchWithAuth]);

    const fallbackFilteredBets = useMemo(() => {
        if (usesServerPaging) return [];
        const source = Array.isArray(bets) ? bets : [];
        const q = searchTerm.trim().toLowerCase();
        const filtered = source.filter(bet => {
            if (!q) return true;
            const user = users.find(u => u.id === bet.userId);
            const game = games.find(g => g.id === bet.gameId);
            return (
                (user?.name || '').toLowerCase().includes(q) ||
                (game?.name || '').toLowerCase().includes(q) ||
                (user?.id || '').toLowerCase().includes(q) ||
                (bet.numbers || []).some(n => n.toLowerCase().includes(q))
            );
        });
        return sortItems(filtered, sort, {
            date: (b) => b.timestamp ? new Date(b.timestamp).getTime() : 0,
            stake: (b) => Number(b.totalAmount) || 0,
            payout: (b) => Number(b.payout) || 0,
            user: (b) => users.find(u => u.id === b.userId)?.name || b.userId || '',
            game: (b) => games.find(g => g.id === b.gameId)?.name || '',
        });
    }, [usesServerPaging, bets, games, users, searchTerm, sort]);

    const totalItems = usesServerPaging ? queryResult.total : fallbackFilteredBets.length;
    const totalPages = usesServerPaging ? queryResult.totalPages : Math.max(1, Math.ceil(fallbackFilteredBets.length / HISTORY_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const displayedBets = useMemo(() => {
        if (usesServerPaging) return queryResult.items;
        const start = (safePage - 1) * HISTORY_PAGE_SIZE;
        return fallbackFilteredBets.slice(start, start + HISTORY_PAGE_SIZE);
    }, [usesServerPaging, queryResult.items, fallbackFilteredBets, safePage]);

    return (
        <div className="space-y-4">
            <div className="bg-slate-800/50 p-4 rounded-2xl border border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border self-start lg:self-auto ${
                    isDateFiltered
                        ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                }`}>
                    {isDateFiltered ? `Archive: ${dateRangeLabel}` : 'Current Daily Cycle'}
                </span>
                <div className="flex flex-wrap items-center gap-2.5 flex-grow lg:justify-end">
                    <DateRangePicker
                        value={dateRange}
                        onChange={setDateRange}
                        inputClassName="bg-slate-900 text-white px-2.5 py-2 rounded-xl text-[10px] sm:text-xs border border-slate-700 font-bold"
                        labelPrefix="History"
                        compact
                    />
                    <input type="text" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Search user, game, #..." className="min-h-[40px] bg-slate-900 text-white p-2 rounded-xl text-[10px] sm:text-xs border border-slate-700 font-bold flex-1 sm:flex-none sm:w-44" />
                    <SortControl
                        options={[
                            { key: 'date', label: 'Date' },
                            { key: 'stake', label: 'Amount' },
                            { key: 'payout', label: 'Payout' },
                            { key: 'user', label: 'User' },
                            { key: 'game', label: 'Game' },
                        ]}
                        value={sort}
                        onChange={setSort}
                        variant="dealer"
                    />
                    <button type="button" onClick={() => { setRefreshNonce(n => n + 1); if (onRefreshData) void onRefreshData(); }} className="min-h-[40px] bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 px-3.5 py-2 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all">Refresh</button>
                    <button type="button" onClick={() => {setDateRange(EMPTY_DATE_RANGE); setSearchTerm('');}} className="min-h-[40px] bg-slate-700 text-white px-3.5 py-2 rounded-xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-600 transition-all">Current Cycle</button>
                </div>
            </div>

            <div className="bg-slate-800/40 rounded-2xl overflow-hidden border border-slate-700 shadow-2xl">
                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-slate-800 font-mono text-xs tabular-nums">
                    {queryResult.loading && displayedBets.length === 0 ? (
                        <div className="p-10 text-center text-cyan-400 font-bold text-xs uppercase tracking-widest animate-pulse">Loading bets...</div>
                    ) : displayedBets.length === 0 ? (
                        <div className="p-10 text-center text-slate-500 text-xs font-bold uppercase tracking-widest">{isDateFiltered ? `No bets recorded for ${dateRangeLabel}` : 'No bets in current daily cycle yet'}</div>
                    ) : displayedBets.map(bet => {
                        const player = users.find(u => u.id === bet.userId);
                        const game = games.find(g => g.id === bet.gameId);
                        const playerName = player?.name || bet.userName || bet.userId || 'Unknown';
                        const gameName = game?.name || bet.gameName || 'Game';
                        const isRef = Boolean(bet.isRefunded || bet.settlementStatus === 'NO_RESULT_REFUNDED' || (!bet.settlementStatus && !isDateFiltered && game?.drawStatus === 'NO_RESULT_REFUNDED'));
                        const payout = isRef ? 0 : (Number(bet.payout) || 0);
                        const isPending = !isRef && !bet.settlementStatus && (!game?.winningNumber || game.winningNumber.endsWith('_'));
                        return (
                            <div key={bet.id} className="p-3.5 space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <p className="font-sans text-xs font-bold text-white">{playerName}</p>
                                        <p className="text-[10px] text-sky-400 font-bold uppercase">{gameName} · {bet.subGameType}</p>
                                    </div>
                                    <span className="text-[10px] text-slate-400 text-right">{new Date(bet.timestamp).toLocaleString()}</span>
                                </div>
                                <p className="text-[11px] text-slate-200 break-words leading-relaxed bg-slate-950/60 border border-slate-800 rounded-lg p-2">
                                    {Array.isArray(bet.numbers) ? bet.numbers.join(', ') : ''}
                                </p>
                                <div className="grid grid-cols-3 gap-2 text-[11px]">
                                    <div>
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Stake</span>
                                        <span className="text-white font-bold">PKR {Number(bet.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                    </div>
                                    <div className="text-center">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">U. Comm</span>
                                        <span className="text-sky-400">{!isRef && Number(bet.userCommission) > 0 ? `+${Number(bet.userCommission).toFixed(2)}` : '-'}</span>
                                    </div>
                                    <div className="text-right font-bold">
                                        <span className="block text-[9px] font-sans text-slate-500 uppercase">Result</span>
                                        {isRef ? <span className="text-sky-400">Refunded</span> : payout > 0 ? <span className="text-emerald-400">WON +{payout.toLocaleString()}</span> : isPending ? <span className="text-amber-400">Live</span> : <span className="text-slate-500">Closed</span>}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left min-w-[740px]">
                        <thead className="bg-slate-800/80 border-b border-slate-700">
                            <tr>
                                <th className="p-4 text-[10px] text-slate-500 font-black uppercase tracking-widest">Time</th>
                                <th className="p-4 text-[10px] text-slate-500 font-black uppercase tracking-widest">Player</th>
                                <th className="p-4 text-[10px] text-slate-500 font-black uppercase tracking-widest">Game / Type &amp; Full Numbers</th>
                                <th className="p-4 text-[10px] text-slate-500 font-black uppercase tracking-widest text-right">Stake / Comm</th>
                                <th className="p-4 text-[10px] text-slate-500 font-black uppercase tracking-widest text-right">Prize / Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                            {queryResult.loading && displayedBets.length === 0 ? (
                                <tr><td colSpan={5} className="p-10 text-center text-cyan-400 font-bold text-xs uppercase tracking-widest animate-pulse">Loading bets...</td></tr>
                            ) : displayedBets.length === 0 ? (
                                <tr><td colSpan={5} className="p-10 text-center text-slate-500 text-xs font-bold uppercase tracking-widest">{isDateFiltered ? `No bets recorded for ${dateRangeLabel}` : 'No bets in current daily cycle yet'}</td></tr>
                            ) : displayedBets.map(bet => {
                                const player = users.find(u => u.id === bet.userId);
                                const game = games.find(g => g.id === bet.gameId);
                                const playerName = player?.name || bet.userName || bet.userId || 'Unknown';
                                const gameName = game?.name || bet.gameName || 'Game';
                                const isRef = Boolean(bet.isRefunded || bet.settlementStatus === 'NO_RESULT_REFUNDED' || (!bet.settlementStatus && !isDateFiltered && game?.drawStatus === 'NO_RESULT_REFUNDED'));
                                const payout = isRef ? 0 : (Number(bet.payout) || 0);
                                const isPending = !isRef && !bet.settlementStatus && (!game?.winningNumber || game.winningNumber.endsWith('_'));
                                return (
                                <tr key={bet.id} className="hover:bg-slate-700/20">
                                    <td className="p-4 text-[10px] text-slate-400 whitespace-nowrap font-mono align-top">{new Date(bet.timestamp).toLocaleString()}</td>
                                    <td className="p-4 align-top">
                                        <div className="text-xs font-bold text-white">{playerName}</div>
                                        <div className="text-[10px] text-sky-400 font-mono">{player ? `${player.commissionRate ?? 0}% comm` : bet.userId}</div>
                                    </td>
                                    <td className="p-4 align-top">
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs font-bold text-sky-400 uppercase">{gameName}</span>
                                            <span className="text-[10px] font-black text-slate-300 uppercase tracking-tighter">[{bet.subGameType}]</span>
                                        </div>
                                        <div className="text-[11px] text-slate-200 font-mono break-words whitespace-normal max-w-md leading-relaxed mt-1">
                                            {Array.isArray(bet.numbers) ? bet.numbers.join(', ') : ''}
                                        </div>
                                    </td>
                                    <td className="p-4 text-right font-mono align-top tabular-nums">
                                        <div className="text-white text-xs font-bold">PKR {Number(bet.totalAmount || 0).toLocaleString(undefined, {minimumFractionDigits: 2})}</div>
                                        {!isRef && Number(bet.userCommission) > 0 && (
                                            <div className="text-[10px] text-sky-400">U.Comm +{Number(bet.userCommission).toFixed(2)}</div>
                                        )}
                                    </td>
                                    <td className="p-4 text-right font-mono text-xs font-bold align-top tabular-nums">
                                        {isRef ? (
                                            <span className="text-sky-400">Refunded</span>
                                        ) : payout > 0 ? (
                                            <span className="text-emerald-400">WON +PKR {payout.toLocaleString()}</span>
                                        ) : isPending ? (
                                            <span className="text-amber-400">Live</span>
                                        ) : (
                                            <span className="text-slate-500">Closed</span>
                                        )}
                                    </td>
                                </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <Pagination
                    currentPage={safePage}
                    totalItems={totalItems}
                    pageSize={HISTORY_PAGE_SIZE}
                    onPageChange={setPage}
                    variant="dealer"
                    itemLabel="bets"
                />
            </div>
        </div>
    );
};

export default DealerPanel;
