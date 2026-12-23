
import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { User, Game, SubGameType, LedgerEntry, Bet, PrizeRates } from '../types';
import { Icons, getDynamicLogo } from '../constants';
import { useCountdown } from '../hooks/useCountdown';
import { useAuth } from '../hooks/useAuth';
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

const formatTime12h = (time24: string | undefined) => {
    if (!time24 || typeof time24 !== 'string' || !time24.includes(':')) return '--:--';
    const [hours, minutes] = time24.split(':').map(Number);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hours12 = hours % 12 || 12;
    return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${ampm}`;
};

const ACCENT_LINE_MAP: Record<string, string> = {
    'text-amber-500': 'via-amber-500/30',
    'text-cyan-400': 'via-cyan-400/30',
    'text-sky-400': 'via-sky-400/30',
    'text-emerald-400': 'via-emerald-400/30',
    'text-red-400': 'via-red-400/30',
};

const StatCard: React.FC<{ title: string; value: string | number; subtext?: string; icon: React.ReactNode; color: string; className?: string }> = ({ title, value, subtext, icon, color, className = '' }) => (
    <div className={`relative overflow-hidden bg-slate-900/60 border border-white/5 rounded-2xl p-3 sm:p-3.5 group transition-all duration-500 hover:border-white/10 hover:bg-slate-900/80 shadow-xl ${className}`}>
        <div className={`absolute top-0 right-0 p-2.5 opacity-10 group-hover:opacity-20 transition-opacity ${color}`}>
            {icon}
        </div>
        <p className="text-[9px] font-black text-slate-500 uppercase tracking-[0.16em] mb-0.5 truncate">{title}</p>
        <p className={`text-base sm:text-lg font-black russo tracking-tighter ${color} drop-shadow-sm truncate`}>{value}</p>
        {subtext && <p className="text-[9px] font-mono text-slate-400 mt-0.5 truncate">{subtext}</p>}
        <div className={`absolute bottom-0 left-0 h-1 w-0 group-hover:w-full transition-all duration-700 bg-gradient-to-r from-transparent ${ACCENT_LINE_MAP[color] || 'via-amber-500/30'} to-transparent`}></div>
    </div>
);

const ActivityTab: React.FC<{ active: boolean; onClick: () => void; label: string; icon: React.ReactNode }> = ({ active, onClick, label, icon }) => (
    <button
        type="button"
        onClick={onClick}
        className={`flex items-center gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-xl text-[10px] sm:text-xs font-black uppercase tracking-widest transition-all duration-300 ${
            active ? 'bg-amber-500 text-slate-950 shadow-[0_0_25px_rgba(245,158,11,0.2)]' : 'text-slate-500 hover:text-slate-300 hover:bg-white/5'
        }`}
    >
        <span className={active ? 'animate-pulse' : ''}>{icon}</span>
        <span>{label}</span>
    </button>
);

const GameCard: React.FC<{ game: Game; onPlay: (game: Game) => void; isRestricted: boolean; }> = ({ game, onPlay, isRestricted }) => {
    const { status, text: countdownText } = useCountdown(game.drawTime);
    const isRefunded = game.drawStatus === 'NO_RESULT_REFUNDED';
    const hasFinalWinner = !isRefunded && !!game.winningNumber && !game.winningNumber.endsWith('_');
    const isPartialAK = !isRefunded && !!game.winningNumber && game.winningNumber.endsWith('_');
    
    // STRICT UI CHECK: Game is only playable if market status is OPEN, backend hasn't closed it, user not restricted, and no final winner/refund declared.
    const isMarketOpen = status === 'OPEN' && game.isMarketOpen !== false;
    const canPlay = !isRestricted && !hasFinalWinner && !isPartialAK && !isRefunded && isMarketOpen;
    
    const logo = getDynamicLogo(game.name);
    const timerLabel = isRefunded
        ? 'Refunded'
        : hasFinalWinner
            ? 'Settled'
            : status === 'OPEN'
                ? (game.isMarketOpen === false ? 'Paused' : `Timer ${countdownText}`)
                : status === 'SOON'
                    ? countdownText
                    : 'Closed';

    return (
        <div className={`group relative flex flex-col bg-slate-900/40 rounded-2xl sm:rounded-3xl border border-white/5 transition-all duration-300 overflow-hidden ${!canPlay && !hasFinalWinner && !isRefunded ? 'opacity-75 grayscale-[0.25]' : 'hover:border-amber-500/30 hover:bg-slate-900/60 hover:-translate-y-0.5'}`}>
            <div className="p-5 sm:p-6 relative z-10 h-full flex flex-col">
                <div className="flex justify-between items-center mb-4 gap-3">
                    <div className="relative shrink-0">
                        <img src={logo} alt={game.name} referrerPolicy="no-referrer" className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-white/10 object-cover shadow-xl" />
                    </div>
                    <div className="text-right min-w-0">
                        <h3 className="text-xl sm:text-2xl font-black text-white russo tracking-tighter leading-none mb-1.5 truncate uppercase">{game.name}</h3>
                        <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider">Draw @ {formatTime12h(game.drawTime)}</p>
                        <p className={`text-[10px] sm:text-[11px] font-mono tabular-nums font-bold mt-1 ${
                            status === 'OPEN' && game.isMarketOpen !== false && !hasFinalWinner && !isRefunded
                                ? 'text-amber-400'
                                : status === 'SOON'
                                    ? 'text-sky-400'
                                    : 'text-slate-500'
                        }`}>
                            {timerLabel}
                        </p>
                    </div>
                </div>

                <div className="space-y-3.5 flex-grow flex flex-col justify-end">
                    <div className="bg-slate-950/60 rounded-2xl p-3.5 sm:p-4 border border-white/5 text-center min-h-[84px] flex flex-col justify-center">
                        {isRefunded ? (
                            <>
                                <span className="text-[9px] font-black text-sky-400 uppercase tracking-[0.2em] mb-1">No Result · Refund</span>
                                <span className="text-base sm:text-lg font-black text-sky-300 russo uppercase">100% Refunded</span>
                            </>
                        ) : hasFinalWinner ? (
                            <>
                                <span className="text-[9px] font-black text-emerald-500 uppercase tracking-[0.25em] mb-1">Final Outcome</span>
                                <span className="text-3xl sm:text-4xl font-black text-white russo gold-shimmer tabular-nums">{game.winningNumber}</span>
                            </>
                        ) : isPartialAK ? (
                            <>
                                <span className="text-[9px] font-black text-purple-400 uppercase tracking-[0.2em] mb-1">Open Digit Drawn</span>
                                <span className="text-3xl sm:text-4xl font-black text-amber-400 russo tabular-nums">{game.winningNumber}</span>
                                <span className="text-[9px] font-mono tabular-nums text-purple-300/80 uppercase mt-1">
                                    Awaiting AKC Close{status === 'OPEN' ? ` · ${countdownText}` : ''}
                                </span>
                            </>
                        ) : game.isMarketOpen === false ? (
                            <>
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-[0.25em] mb-1">Market Paused</span>
                                <span className="text-base sm:text-lg font-black text-slate-400 russo uppercase tracking-tighter">Market Closed</span>
                            </>
                        ) : status === 'OPEN' || status === 'SOON' ? (
                            <>
                                <span className="text-[9px] font-black text-amber-500/70 uppercase tracking-[0.25em] mb-1">
                                    {status === 'OPEN' ? 'Closes In' : 'Opens At'}
                                </span>
                                <span className={`font-black font-mono tabular-nums tracking-tighter ${status === 'OPEN' ? 'text-2xl sm:text-3xl text-amber-400' : 'text-base sm:text-lg text-sky-400'}`}>{countdownText}</span>
                            </>
                        ) : (
                            <>
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-[0.25em] mb-1">Status</span>
                                <span className="text-base sm:text-lg font-black text-slate-400 russo uppercase tracking-tighter">Market Closed</span>
                            </>
                        )}
                    </div>

                    <button 
                        type="button"
                        onClick={() => onPlay(game)} 
                        disabled={!canPlay}
                        className={`w-full min-h-[44px] py-3.5 sm:py-4 rounded-2xl font-black text-xs sm:text-sm uppercase tracking-[0.2em] transition-all duration-200 transform active:scale-95 ${
                            isRefunded
                            ? 'bg-sky-500/10 text-sky-400 border border-sky-500/30 cursor-default'
                            : hasFinalWinner 
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 cursor-default'
                            : canPlay 
                            ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/10 hover:bg-amber-400' 
                            : 'bg-slate-800 text-slate-600 cursor-not-allowed border border-white/5'
                        }`}
                    >
                        {isRefunded ? 'Stake Refunded' : hasFinalWinner ? 'Result Declared' : isMarketOpen ? 'Play Game' : 'Closed'}
                    </button>
                </div>
            </div>
        </div>
    );
};

interface ParsedBetGroup {
    subGameType: SubGameType;
    numbers: string[];
    amountPerNumber: number;
}

const extractTokensForMode = (rawSlice: string, mode: SubGameType): { valid: string[]; invalid: string[] } => {
    const valid: string[] = [];
    const invalid: string[] = [];

    if (mode === SubGameType.OneDigitOpen || mode === SubGameType.OneDigitClose) {
        const digits = rawSlice.replace(/\D/g, '').split('');
        return { valid: digits, invalid: [] };
    }

    if (mode === SubGameType.Combo) {
        const digits = rawSlice
            .replace(/\D/g, '')
            .split('')
            .filter((v, i, a) => a.indexOf(v) === i)
            .slice(0, 6);
        const combos: string[] = [];
        for (let i = 0; i < digits.length; i++) {
            for (let j = 0; j < digits.length; j++) {
                if (i !== j) combos.push(digits[i] + digits[j]);
            }
        }
        return { valid: combos, invalid: [] };
    }

    // TwoDigit or Bulk: split by common separators while tolerating trailing/leading symbols
    const chunks = rawSlice
        .split(/[^0-9]+/)
        .map(c => c.trim())
        .filter(Boolean);

    chunks.forEach(chunk => {
        if (chunk.length === 2) {
            valid.push(chunk);
        } else if (chunk.length > 2 && chunk.length % 2 === 0) {
            const pairs = chunk.match(/.{2}/g) || [];
            valid.push(...pairs);
        } else {
            invalid.push(chunk);
        }
    });

    return { valid, invalid };
};

const parseBetInputWithRs = (
    rawInput: string,
    mode: SubGameType,
    fallbackAmount: number | ''
): {
    groups: ParsedBetGroup[];
    allNumbers: string[];
    inlineAmountUsed: boolean;
    inlineAmountValue: number | null;
    invalidTokens: string[];
    unpricedTokens: string[];
    totalStake: number;
} => {
    const targetSubType = (mode === SubGameType.Combo || mode === SubGameType.Bulk) ? SubGameType.TwoDigit : mode;
    const text = rawInput || '';
    const rsRegex = /rs([^\d\r\n]*?)(\d+(?:\.\d+)?)/gi;

    const matches: { index: number; endIndex: number; amount: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = rsRegex.exec(text)) !== null) {
        if (m.index > 0 && /[a-zA-Z]/.test(text[m.index - 1])) {
            continue;
        }
        const amt = Math.round((parseFloat(m[2]) || 0) * 100) / 100;
        matches.push({ index: m.index, endIndex: rsRegex.lastIndex, amount: amt });
    }

    const groups: ParsedBetGroup[] = [];
    const allNumbers: string[] = [];
    const invalidTokens: string[] = [];
    const unpricedTokens: string[] = [];

    if (matches.length > 0) {
        let cursor = 0;
        matches.forEach(hit => {
            const slice = text.slice(cursor, hit.index);
            cursor = hit.endIndex;
            const { valid, invalid } = extractTokensForMode(slice, mode);
            if (invalid.length > 0) invalidTokens.push(...invalid);
            if (valid.length > 0 && hit.amount > 0) {
                groups.push({
                    subGameType: targetSubType,
                    numbers: valid,
                    amountPerNumber: hit.amount
                });
                allNumbers.push(...valid);
            } else if (valid.length > 0) {
                unpricedTokens.push(...valid);
            }
        });

        const trailing = text.slice(cursor);
        if (trailing.trim()) {
            const { valid: trailValid, invalid: trailInvalid } = extractTokensForMode(trailing, mode);
            if (trailInvalid.length > 0) invalidTokens.push(...trailInvalid);
            if (trailValid.length > 0) {
                if (mode !== SubGameType.Bulk && typeof fallbackAmount === 'number' && fallbackAmount > 0) {
                    groups.push({ subGameType: targetSubType, numbers: trailValid, amountPerNumber: fallbackAmount });
                    allNumbers.push(...trailValid);
                } else {
                    unpricedTokens.push(...trailValid);
                }
            }
        }

        const totalStake = Math.round(groups.reduce((s, g) => s + g.numbers.length * g.amountPerNumber, 0) * 100) / 100;
        const uniqueAmounts = Array.from(new Set(groups.map(g => g.amountPerNumber)));
        return {
            groups,
            allNumbers,
            inlineAmountUsed: true,
            inlineAmountValue: uniqueAmounts.length === 1 ? uniqueAmounts[0] : null,
            invalidTokens,
            unpricedTokens,
            totalStake
        };
    }

    // No completed "Rs <amount>" found; strip incomplete trailing "r" or "rs..." when extracting preview numbers
    const incompleteRsMatch = /(?:^|[^a-zA-Z])(r(?:s[^\d\r\n]*)?)$/i.exec(text);
    const numberSlice = incompleteRsMatch
        ? text.slice(0, incompleteRsMatch.index + (incompleteRsMatch[0].length - incompleteRsMatch[1].length))
        : text;

    const { valid, invalid } = extractTokensForMode(numberSlice, mode);
    if (invalid.length > 0) invalidTokens.push(...invalid);

    const numericFallback = Number(fallbackAmount);
    const hasFallback = mode !== SubGameType.Bulk && Number.isFinite(numericFallback) && numericFallback > 0;

    if (valid.length > 0 && hasFallback) {
        groups.push({ subGameType: targetSubType, numbers: valid, amountPerNumber: numericFallback });
        allNumbers.push(...valid);
    } else if (valid.length > 0 && mode === SubGameType.Bulk) {
        unpricedTokens.push(...valid);
    } else if (valid.length > 0) {
        allNumbers.push(...valid);
    }

    const totalStake = hasFallback ? Math.round(valid.length * numericFallback * 100) / 100 : 0;
    return {
        groups,
        allNumbers,
        inlineAmountUsed: false,
        inlineAmountValue: null,
        invalidTokens,
        unpricedTokens,
        totalStake
    };
};

const BettingGameView: React.FC<{
    game: Game;
    user: User;
    bets: Bet[];
    onClose: () => void;
    onPlaceBet: (details: any) => Promise<void>;
    apiError: string | null;
    clearApiError: () => void;
}> = ({ game, user, bets, onClose, onPlaceBet, apiError, clearApiError }) => {
    const [subGameType, setSubGameType] = useState<SubGameType>(SubGameType.TwoDigit);
    const [numbers, setNumbers] = useState<string>('');
    const [amount, setAmount] = useState<number | ''>('');
    const [selectedDecade, setSelectedDecade] = useState<string>('');
    const [skipDuplicates, setSkipDuplicates] = useState(true);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
    const [confirmedReceipt, setConfirmedReceipt] = useState<{
        gameName: string;
        groups: ParsedBetGroup[];
        totalNumbers: number;
        totalStake: number;
    } | null>(null);

    const { status, text: countdownText } = useCountdown(game?.drawTime || '');
    const isClosed = status === 'CLOSED' || status === 'LOADING' || game?.isMarketOpen === false;
    const logo = getDynamicLogo(game.name);

    useEffect(() => {
        if (!game) return;
        if (game.name === 'AKC') {
            setSubGameType(SubGameType.OneDigitClose);
        } else {
            setSubGameType(SubGameType.TwoDigit);
        }
        setNumbers('');
        setAmount('');
        setSelectedDecade('');
        setIsProcessing(false);
        setIsConfirmModalOpen(false);
        setConfirmedReceipt(null);
        window.scrollTo({ top: 0, behavior: 'auto' });
    }, [game?.id, game?.name]);

    const isBulk = subGameType === SubGameType.Bulk;

    const parsedBet = useMemo(
        () => (isBulk ? {
            groups: [] as ParsedBetGroup[],
            allNumbers: [] as string[],
            inlineAmountUsed: false,
            inlineAmountValue: null as number | null,
            invalidTokens: [] as string[],
            unpricedTokens: [] as string[],
            totalStake: 0
        } : parseBetInputWithRs(numbers, subGameType, amount)),
        [isBulk, numbers, subGameType, amount]
    );

    const bulkResult = useMemo(
        () => (isBulk ? parseAdvancedBulkInput(numbers, { gameName: game.name, deduplicate: skipDuplicates }) : null),
        [isBulk, numbers, game.name, skipDuplicates]
    );

    const comboDigitCount = useMemo(() => {
        if (subGameType !== SubGameType.Combo) return 0;
        const rsIdx = numbers.search(/(?:^|[^a-zA-Z])r/i);
        const prefix = rsIdx >= 0 ? numbers.slice(0, rsIdx) : numbers;
        return new Set(prefix.replace(/\D/g, '').split('')).size;
    }, [numbers, subGameType]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (confirmedReceipt) {
                    setConfirmedReceipt(null);
                } else if (isConfirmModalOpen && !isProcessing) {
                    setIsConfirmModalOpen(false);
                } else {
                    onClose();
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose, isConfirmModalOpen, isProcessing, confirmedReceipt]);

    const availableModes = game.name === 'AKC'
        ? [SubGameType.OneDigitClose]
        : game.name === 'AK'
            ? [SubGameType.TwoDigit, SubGameType.OneDigitOpen, SubGameType.Bulk, SubGameType.Combo]
            : [SubGameType.TwoDigit, SubGameType.OneDigitOpen, SubGameType.OneDigitClose, SubGameType.Bulk, SubGameType.Combo];

    const handleNumberInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const val = e.target.value;
        clearApiError();
        if (subGameType === SubGameType.Bulk) {
            setNumbers(val);
            return;
        }

        // Preserve inline "r" / "rs <symbol> <amount>" suffix in single/combo inputs too
        const rsStartMatch = /(?:^|[^a-zA-Z])(r(?:s[\s\S]*)?)$/i.exec(val);
        if (rsStartMatch) {
            setNumbers(val);
            return;
        }

        if (subGameType === SubGameType.TwoDigit) {
            const digitsOnly = val.replace(/\D/g, '');
            const pairs = digitsOnly.match(/.{1,2}/g) || [];
            setNumbers(pairs.join(', '));
        } else if (subGameType === SubGameType.OneDigitOpen || subGameType === SubGameType.OneDigitClose) {
            const digitsOnly = val.replace(/\D/g, '');
            const singles = digitsOnly.split('');
            setNumbers(singles.join(', '));
        } else if (subGameType === SubGameType.Combo) {
            const uniqueDigits: string[] = [];
            for (const ch of val.replace(/\D/g, '')) {
                if (!uniqueDigits.includes(ch) && uniqueDigits.length < 6) {
                    uniqueDigits.push(ch);
                }
            }
            setNumbers(uniqueDigits.join(''));
        } else {
            setNumbers(val);
        }
    };

    const activeGroups = isBulk ? (bulkResult?.groups || []) : parsedBet.groups;
    const activeTotalStake = isBulk ? (bulkResult?.totalStake || 0) : parsedBet.totalStake;
    const activeTotalEntries = isBulk ? (bulkResult?.totalEntries || 0) : parsedBet.allNumbers.length;

    const canSubmitTicket =
        !isClosed &&
        !isProcessing &&
        (isBulk
            ? Boolean(bulkResult && !bulkResult.hasErrors && bulkResult.groups.length > 0 && bulkResult.totalStake > 0)
            : (parsedBet.groups.length > 0 && parsedBet.totalStake > 0 && parsedBet.invalidTokens.length === 0));

    const prizeRates = user?.prizeRates || { twoDigit: 900, oneDigitOpen: 90, oneDigitClose: 90 };
    const activePrizeMultiplier =
        subGameType === SubGameType.OneDigitOpen
            ? prizeRates.oneDigitOpen
            : subGameType === SubGameType.OneDigitClose
                ? prizeRates.oneDigitClose
                : prizeRates.twoDigit;
    const effectiveWinMultiplier = activePrizeMultiplier / 10;

    const estimatedMaxPayout = useMemo(() => {
        if (activeGroups.length === 0) return 0;
        const stakesByTypeAndNum: Record<string, Map<string, number>> = {
            [SubGameType.TwoDigit]: new Map(),
            [SubGameType.OneDigitOpen]: new Map(),
            [SubGameType.OneDigitClose]: new Map(),
        };
        for (const grp of activeGroups) {
            const bucket = stakesByTypeAndNum[grp.subGameType] || stakesByTypeAndNum[SubGameType.TwoDigit];
            for (const num of grp.numbers) {
                bucket.set(num, (bucket.get(num) || 0) + grp.amountPerNumber);
            }
        }
        const maxOf = (m: Map<string, number>) => {
            let max = 0;
            m.forEach(v => { if (v > max) max = v; });
            return max;
        };
        const twoDWin = maxOf(stakesByTypeAndNum[SubGameType.TwoDigit]) * (prizeRates.twoDigit / 10);
        const openWin = maxOf(stakesByTypeAndNum[SubGameType.OneDigitOpen]) * (prizeRates.oneDigitOpen / 10);
        const closeWin = maxOf(stakesByTypeAndNum[SubGameType.OneDigitClose]) * (prizeRates.oneDigitClose / 10);
        return Math.round((twoDWin + openWin + closeWin) * 100) / 100;
    }, [activeGroups, prizeRates.twoDigit, prizeRates.oneDigitOpen, prizeRates.oneDigitClose]);

    const lastMatchingBet = useMemo(() => {
        const list = Array.isArray(bets) ? bets : [];
        const candidates = list
            .filter(b =>
                !b.isRefunded &&
                b.settlementStatus !== 'NO_RESULT_REFUNDED' &&
                b.gameId === game.id &&
                Array.isArray(b.numbers) &&
                b.numbers.length > 0 &&
                availableModes.includes(b.subGameType)
            )
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        return candidates[0] || null;
    }, [bets, game.id, availableModes]);

    const applyQuickNumbers = (picked: string[]) => {
        if (isClosed) return;
        clearApiError();
        if (subGameType === SubGameType.Bulk) {
            const stakeVal = typeof amount === 'number' && amount > 0 ? amount : 50;
            const line = `${picked.join(', ')} Rs ${stakeVal}`;
            setNumbers(prev => (prev.trim() ? `${prev.trim()}\n${line}` : line));
        } else if (subGameType === SubGameType.Combo) {
            setNumbers(picked.join('').slice(0, 6));
        } else {
            setNumbers(picked.join(', '));
        }
    };

    const handleReversePairs = () => {
        if (isClosed) return;
        clearApiError();
        const rsIdx = numbers.search(/(?:^|[^a-zA-Z])r/i);
        const rawPrefix = rsIdx >= 0 ? numbers.slice(0, rsIdx) : numbers;
        const suffix = rsIdx >= 0 ? numbers.slice(rsIdx) : '';
        const { valid } = extractTokensForMode(rawPrefix, SubGameType.TwoDigit);
        if (valid.length === 0) return;
        const expanded: string[] = [];
        const seen = new Set<string>();
        valid.forEach(pair => {
            if (!seen.has(pair)) {
                seen.add(pair);
                expanded.push(pair);
            }
            const rev = pair[1] + pair[0];
            if (!seen.has(rev)) {
                seen.add(rev);
                expanded.push(rev);
            }
        });
        if (subGameType === SubGameType.Bulk) {
            const stakeVal = typeof amount === 'number' && amount > 0 ? amount : 50;
            setNumbers(`${expanded.join(', ')} Rs ${stakeVal}`);
        } else {
            setNumbers(suffix ? `${expanded.join(', ')} ${suffix}` : expanded.join(', '));
        }
    };

    const handleRepeatLastBet = () => {
        if (!lastMatchingBet || isClosed) return;
        clearApiError();
        const targetMode = availableModes.includes(lastMatchingBet.subGameType)
            ? lastMatchingBet.subGameType
            : availableModes[0];
        setSubGameType(targetMode);
        setSelectedDecade('');
        const numsText = lastMatchingBet.numbers.join(', ');
        if (targetMode === SubGameType.Bulk) {
            setNumbers(`${numsText} Rs ${lastMatchingBet.amountPerNumber}`);
            setAmount('');
        } else {
            setNumbers(numsText);
            setAmount(lastMatchingBet.amountPerNumber);
        }
    };

    const handleOpenConfirmPopup = () => {
        if (!canSubmitTicket) return;
        clearApiError();
        setIsConfirmModalOpen(true);
    };

    const handleConfirmSubmit = async () => {
        if (!canSubmitTicket) return;
        setIsProcessing(true);
        clearApiError();

        try {
            await onPlaceBet({
                gameId: game.id,
                betGroups: activeGroups
            });
            const totalNumbers = activeGroups.reduce((s, g) => s + g.numbers.length, 0);
            setIsConfirmModalOpen(false);
            setConfirmedReceipt({
                gameName: game.name,
                groups: activeGroups,
                totalNumbers,
                totalStake: activeTotalStake
            });
            setNumbers('');
            setAmount('');
        } catch (err) {
            // Error displayed via apiError inside modal
        } finally {
            setIsProcessing(false);
        }
    };

    const modeInfo = {
        [SubGameType.TwoDigit]: { label: '2-Digit', desc: 'Enter pairs (00-99) — optional Rs + amount', color: 'amber' },
        [SubGameType.OneDigitOpen]: { label: 'Open', desc: 'Enter first digit (0-9) — optional Rs + amount', color: 'sky' },
        [SubGameType.OneDigitClose]: { label: 'Close', desc: 'Enter second digit (0-9) — optional Rs + amount', color: 'emerald' },
        [SubGameType.Bulk]: { label: 'Bulk', desc: 'Smart parser: 2-Digit, Open (1x), Close (x5), Combo (K / Combo) with R or Rs', color: 'indigo' },
        [SubGameType.Combo]: { label: 'Combo', desc: 'Up to 6 unique digits (max 6) — optional Rs + amount', color: 'pink' }
    };

    const bulkExampleText = game.name === 'AK'
        ? '12 23 45 Rs20\n1x 2x R50\nK 123 Rs30 Combo'
        : '12 23 45 Rs20\n1x 2x R50\nx5, x6 rs.30\nK 123 Rs30 Combo';

    const estimatedCommission = Math.round(activeTotalStake * ((Number(user?.commissionRate) || 0) / 100) * 100) / 100;
    const balanceAfterBet = Math.round(((Number(user?.wallet) || 0) - activeTotalStake + estimatedCommission) * 100) / 100;

    return (
        <div className="max-w-3xl mx-auto px-3 sm:px-6 pt-3 sm:pt-5 pb-24 md:pb-5 animate-fade-in">
            <div className="bg-slate-900 border border-white/10 rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl">
                {/* Compact Header with Prominent Back Button & Live Game Timer */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4 border-b border-white/10 bg-slate-950/60">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Back to games"
                            className="min-h-[44px] px-3 sm:px-3.5 py-2 flex items-center gap-1.5 bg-white/10 hover:bg-amber-500 hover:text-slate-950 border border-white/15 rounded-xl text-xs font-black uppercase tracking-wider text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                            </svg>
                            <span>Back</span>
                        </button>
                        <img src={logo} alt={game.name} referrerPolicy="no-referrer" className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl border border-white/10 object-cover shrink-0" />
                        <div className="min-w-0">
                            <h2 className="text-lg sm:text-2xl font-black text-white russo tracking-tighter uppercase leading-none truncate">{game.name}</h2>
                            <p className="text-[11px] font-mono text-slate-400 mt-1 truncate">Draw @ {formatTime12h(game.drawTime)}</p>
                        </div>
                    </div>

                    <div className="text-right ml-auto">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                            {isClosed ? 'Status' : status === 'OPEN' ? 'Time Left' : 'Opens'}
                        </p>
                        <p className={`text-base sm:text-xl font-black font-mono tabular-nums leading-tight ${
                            isClosed ? 'text-red-400' : status === 'OPEN' ? 'text-amber-400' : 'text-sky-400'
                        }`}>
                            {isClosed ? 'Closed' : countdownText}
                        </p>
                    </div>
                </div>

                {/* Unboxed Account & Rate Context */}
                <div className="px-4 py-2.5 sm:px-6 border-b border-white/5 bg-slate-950/30 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-400">
                        <span>Wallet: <strong className="text-amber-400">PKR {(user?.wallet || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong></span>
                        <span aria-hidden="true">·</span>
                        <span>Rate: <strong className="text-emerald-400">×{activePrizeMultiplier}</strong></span>
                        <span aria-hidden="true">·</span>
                        <span>Comm: <strong className="text-sky-400">{user?.commissionRate ?? 0}%</strong></span>
                    </div>
                </div>

                {/* Tight Game Controls Body */}
                <div className="p-4 sm:p-6 space-y-4">
                    {isClosed && (
                        <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-center">
                            <p className="text-xs font-black uppercase tracking-widest">Market Closed</p>
                            <p className="text-[11px] opacity-80 mt-0.5">This market is no longer accepting entries.</p>
                        </div>
                    )}

                    {(game.name === 'AK' || game.name === 'AKC') && (
                        <p className="text-[11px] text-purple-200/90 leading-relaxed bg-purple-500/10 border border-purple-500/20 rounded-xl px-3.5 py-2.5">
                            {game.name === 'AK'
                                ? 'AK accepts 1-Digit Open and 2-Digit entries (Bulk & Combo included). Place 1-Digit Close bets in AKC—both combine into the final 2-digit AK result.'
                                : 'AKC (C = Close) draws the 2nd digit after AK and combines with AK Open digit to settle both AKC Close and AK combined 2-Digit prizes.'}
                        </p>
                    )}

                    <div className={`flex gap-1.5 p-1 bg-slate-950/70 rounded-2xl border border-white/5 overflow-x-auto no-scrollbar ${isClosed ? 'opacity-50 pointer-events-none' : ''}`}>
                        {availableModes.map(type => (
                            <button
                                key={type}
                                type="button"
                                onClick={() => { setSubGameType(type); setNumbers(''); setSelectedDecade(''); clearApiError(); }}
                                className={`flex-1 min-w-[68px] min-h-[44px] py-2 px-3 rounded-xl text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                                    subGameType === type ? 'bg-amber-500 text-slate-950 shadow-lg' : 'bg-transparent text-slate-400 hover:text-slate-200'
                                }`}
                            >
                                {modeInfo[type].label}
                            </button>
                        ))}
                    </div>

                    {/* Quick-Pick Combos & Repeat Last Bet */}
                    <div className={`flex flex-wrap items-center gap-2 ${isClosed ? 'opacity-50 pointer-events-none' : ''}`}>
                        <button
                            type="button"
                            disabled={!lastMatchingBet || isClosed}
                            onClick={handleRepeatLastBet}
                            className="min-h-[44px] px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:bg-slate-950/60 disabled:text-slate-600 border border-sky-500/30 disabled:border-white/5 text-sky-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap"
                        >
                            Repeat Last Bet
                        </button>

                        {(subGameType === SubGameType.TwoDigit || subGameType === SubGameType.Bulk) && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => applyQuickNumbers(['00', '11', '22', '33', '44', '55', '66', '77', '88', '99'])}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap"
                                >
                                    Doubles
                                </button>
                                <button
                                    type="button"
                                    onClick={handleReversePairs}
                                    disabled={!numbers.trim()}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 disabled:opacity-40 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap"
                                >
                                    + Reverse
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const pool = new Set<string>();
                                        while (pool.size < 5) {
                                            pool.add(String(Math.floor(Math.random() * 100)).padStart(2, '0'));
                                        }
                                        applyQuickNumbers(Array.from(pool).sort());
                                    }}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap"
                                >
                                    Lucky 5
                                </button>
                                <select
                                    aria-label="Tens family quick pick"
                                    value={selectedDecade}
                                    onChange={(e) => {
                                        const dec = e.target.value;
                                        setSelectedDecade(dec);
                                        if (dec !== '') {
                                            const fam = Array.from({ length: 10 }, (_, idx) => `${dec}${idx}`);
                                            applyQuickNumbers(fam);
                                        }
                                    }}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-950/80 border border-white/10 text-slate-200 text-[11px] font-black uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                                >
                                    <option value="">Tens Family</option>
                                    {Array.from({ length: 10 }, (_, d) => (
                                        <option key={d} value={String(d)}>{d}0–{d}9</option>
                                    ))}
                                </select>
                            </>
                        )}

                        {(subGameType === SubGameType.OneDigitOpen || subGameType === SubGameType.OneDigitClose) && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => applyQuickNumbers(['0', '2', '4', '6', '8'])}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                                >
                                    Even
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyQuickNumbers(['1', '3', '5', '7', '9'])}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                                >
                                    Odd
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyQuickNumbers(['0', '1', '2', '3', '4'])}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                                >
                                    Low 0–4
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyQuickNumbers(['5', '6', '7', '8', '9'])}
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                                >
                                    High 5–9
                                </button>
                            </>
                        )}

                        {subGameType === SubGameType.Combo && (
                            <button
                                type="button"
                                onClick={() => {
                                    const pool = new Set<string>();
                                    while (pool.size < 4) {
                                        pool.add(String(Math.floor(Math.random() * 10)));
                                    }
                                    applyQuickNumbers(Array.from(pool).sort());
                                }}
                                className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-slate-200 hover:text-amber-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer"
                            >
                                Lucky 4
                            </button>
                        )}

                        {(numbers.trim() !== '' || amount !== '') && (
                            <button
                                type="button"
                                onClick={() => { setNumbers(''); setAmount(''); setSelectedDecade(''); clearApiError(); }}
                                className="min-h-[44px] px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-300 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ml-auto"
                            >
                                Clear
                            </button>
                        )}
                    </div>

                    <div className={`space-y-1.5 ${isClosed ? 'opacity-50 pointer-events-none' : ''}`}>
                        <div className="flex items-center justify-between gap-2">
                            <label className="text-[10px] sm:text-xs font-bold text-slate-300 uppercase tracking-wider">{modeInfo[subGameType].desc}</label>
                            {subGameType === SubGameType.Combo && (
                                <span className="text-[11px] font-mono tabular-nums font-bold text-amber-400 shrink-0">{comboDigitCount}/6 digits</span>
                            )}
                        </div>
                        {isBulk ? (
                            <div className="space-y-2.5">
                                <div className="relative">
                                    <textarea
                                        rows={5}
                                        value={numbers}
                                        onChange={handleNumberInputChange}
                                        className="w-full bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 focus:ring-2 focus:ring-amber-500/50 focus:outline-none text-white font-mono placeholder-slate-500 text-sm sm:text-base leading-relaxed"
                                        placeholder={bulkExampleText}
                                        disabled={isClosed}
                                    />
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                        <span><strong className="text-amber-300">12 23 45 Rs20</strong> (2D)</span>
                                        <span aria-hidden="true">·</span>
                                        <span><strong className="text-sky-300">1x 2x R50</strong> (Open)</span>
                                        {game.name !== 'AK' && (
                                            <>
                                                <span aria-hidden="true">·</span>
                                                <span><strong className="text-emerald-300">x5 x6 rs30</strong> (Close)</span>
                                            </>
                                        )}
                                        <span aria-hidden="true">·</span>
                                        <span><strong className="text-fuchsia-300">K 123 Rs30 Combo</strong> (3–7 digits)</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => { clearApiError(); setNumbers(bulkExampleText); }}
                                        className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-[10px] font-black uppercase tracking-wider cursor-pointer shrink-0"
                                    >
                                        Insert Example
                                    </button>
                                </div>
                                <p className="text-[10px] text-slate-500 font-mono">
                                    Accepts any separators (space, comma, hyphen, slash, etc.) and both <strong className="text-slate-300">R</strong> / <strong className="text-slate-300">Rs</strong>.
                                </p>
                            </div>
                        ) : (
                            <input
                                type="text"
                                value={numbers}
                                onChange={handleNumberInputChange}
                                className="w-full min-h-[48px] bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 focus:ring-2 focus:ring-amber-500/50 focus:outline-none text-white font-mono placeholder-slate-500 text-base"
                                placeholder={
                                    subGameType === SubGameType.Combo
                                        ? 'Digits e.g. 123456 or 1234 rs 100'
                                        : subGameType === SubGameType.OneDigitOpen || subGameType === SubGameType.OneDigitClose
                                            ? 'Digits 0-9 e.g. 4, 7 or 4, 7 rs 100'
                                            : 'Numbers e.g. 12, 34 or 12, 34 rs 100'
                                }
                                disabled={isClosed}
                            />
                        )}
                    </div>

                    {/* Separate stake input only when not in Bulk mode */}
                    {!isBulk && (
                        <div className={`space-y-1.5 ${isClosed ? 'opacity-50 pointer-events-none' : ''}`}>
                            <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] sm:text-xs font-bold text-slate-300 uppercase tracking-wider">
                                    Stake Per Selection (PKR)
                                </label>
                                {parsedBet.inlineAmountUsed && (
                                    <span className="text-[11px] font-mono font-bold text-emerald-400">
                                        Auto from Rs: {parsedBet.inlineAmountValue ? `PKR ${parsedBet.inlineAmountValue.toLocaleString()}` : 'Per group'}
                                    </span>
                                )}
                            </div>
                            {parsedBet.inlineAmountUsed ? (
                                <div className="w-full min-h-[48px] bg-emerald-500/10 border border-emerald-500/30 rounded-2xl px-3.5 py-3 flex items-center justify-between text-xs sm:text-sm font-mono text-emerald-300">
                                    <span>Amount auto-detected from Rs entry</span>
                                    <strong className="text-emerald-400 tabular-nums">
                                        {parsedBet.inlineAmountValue ? `PKR ${parsedBet.inlineAmountValue.toLocaleString()} / #` : `PKR ${parsedBet.totalStake.toLocaleString()} total`}
                                    </strong>
                                </div>
                            ) : (
                                <input
                                    type="number"
                                    min="0.01"
                                    step="0.01"
                                    value={amount}
                                    onChange={e => { clearApiError(); setAmount(e.target.value === '' ? '' : parseFloat(e.target.value)); }}
                                    className="w-full min-h-[48px] bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 focus:ring-2 focus:ring-amber-500/50 focus:outline-none text-white font-mono tabular-nums placeholder-slate-600 text-base"
                                    placeholder="Or type Rs 100 right after your numbers..."
                                    disabled={isClosed}
                                />
                            )}
                        </div>
                    )}

                    {/* Parsed Breakdown & Real-Time Validation Feedback */}
                    {isBulk && bulkResult ? (
                        <BulkBetPreview
                            result={bulkResult}
                            deduplicate={skipDuplicates}
                            onToggleDeduplicate={setSkipDuplicates}
                            variant="user"
                        />
                    ) : (parsedBet.groups.length > 0 || parsedBet.allNumbers.length > 0 || parsedBet.unpricedTokens.length > 0 || parsedBet.invalidTokens.length > 0) && (
                        <div className="p-3 bg-slate-950/50 rounded-xl border border-white/5 space-y-2 max-h-36 overflow-y-auto no-scrollbar">
                            {parsedBet.groups.length > 0 ? (
                                <>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                                        Ready Entries ({parsedBet.allNumbers.length})
                                    </p>
                                    <div className="space-y-1">
                                        {parsedBet.groups.map((grp, idx) => (
                                            <div key={idx} className="flex flex-wrap items-baseline justify-between gap-2 text-xs font-mono tabular-nums">
                                                <span className="text-amber-400">{grp.numbers.join(', ')}</span>
                                                <span className="text-emerald-400 font-bold shrink-0">
                                                    PKR {grp.amountPerNumber.toLocaleString()} × {grp.numbers.length} = PKR {(grp.amountPerNumber * grp.numbers.length).toLocaleString()}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            ) : parsedBet.allNumbers.length > 0 && (
                                <>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                                        Selected Numbers ({parsedBet.allNumbers.length})
                                    </p>
                                    <div className="text-xs text-amber-400 font-mono tabular-nums flex flex-wrap gap-x-2">
                                        {parsedBet.allNumbers.join(', ')}
                                    </div>
                                </>
                            )}

                            {parsedBet.unpricedTokens.length > 0 && (
                                <p className="text-[11px] font-mono text-amber-300">
                                    Pending stake for: {parsedBet.unpricedTokens.join(', ')}
                                </p>
                            )}

                            {parsedBet.invalidTokens.length > 0 && (
                                <p className="text-[11px] font-mono text-red-400">
                                    Invalid 2-digit number(s): {parsedBet.invalidTokens.join(', ')} (use 00–99)
                                </p>
                            )}
                        </div>
                    )}

                    {apiError && !isConfirmModalOpen && (
                        <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs font-bold uppercase tracking-wider animate-shake">
                            {apiError}
                        </div>
                    )}
                </div>

                {/* Footer sits flush under form fields with Back & Submit */}
                <div className="bg-slate-950/85 px-4 py-4 sm:px-6 border-t border-white/10 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                        <div>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Total Auto Deduction</p>
                            <p className="text-xl sm:text-2xl font-black text-white russo tracking-tighter tabular-nums">PKR {activeTotalStake.toLocaleString()}</p>
                        </div>
                        {estimatedMaxPayout > 0 && (
                            <div>
                                <p className="text-[9px] font-bold text-emerald-400 uppercase tracking-wider mb-0.5">
                                    {isBulk ? 'Est. Max Win' : `Est. Max Payout (×${effectiveWinMultiplier})`}
                                </p>
                                <p className="text-base sm:text-lg font-black text-emerald-400 font-mono tracking-tight tabular-nums">PKR {estimatedMaxPayout.toLocaleString()}</p>
                            </div>
                        )}
                    </div>
                    <div className="hidden md:flex items-center gap-2.5 ml-auto">
                        <button
                            type="button"
                            onClick={onClose}
                            className="min-h-[48px] px-4 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white text-xs font-black uppercase tracking-wider transition-colors cursor-pointer"
                        >
                            Back
                        </button>
                        <button
                            type="button"
                            onClick={handleOpenConfirmPopup}
                            disabled={!canSubmitTicket}
                            className="min-h-[48px] bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-600 text-slate-950 font-black px-6 sm:px-8 py-3 rounded-xl transition-all uppercase tracking-wider text-xs sm:text-sm shadow-lg shadow-amber-500/10 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                            {isClosed ? 'Market Closed' : isBulk && bulkResult?.hasErrors ? 'Fix Errors' : 'Place Bet'}
                        </button>
                    </div>
                </div>
            </div>

            {/* Mobile Sticky Bottom Submit Bar */}
            <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-white/10 px-4 py-2.5 shadow-[0_-8px_28px_rgba(0,0,0,0.65)]">
                <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
                    <div className="min-w-0 font-mono tabular-nums">
                        <p className="text-[11px] font-bold text-slate-400 truncate">
                            {activeTotalEntries} # · <strong className="text-white">PKR {activeTotalStake.toLocaleString()}</strong>
                        </p>
                        <p className="text-xs font-black text-emerald-400 truncate">
                            {isBulk && bulkResult?.hasErrors
                                ? `${bulkResult.errorLineCount} invalid line(s)`
                                : estimatedMaxPayout > 0
                                    ? `Est. Win: PKR ${estimatedMaxPayout.toLocaleString()}`
                                    : 'Enter numbers & stake'}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={handleOpenConfirmPopup}
                        disabled={!canSubmitTicket}
                        className="min-h-[48px] px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-xs uppercase tracking-wider shadow-lg shadow-amber-500/15 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                        {isClosed ? 'Closed' : 'Place Bet'}
                    </button>
                </div>
            </div>

            {/* Confirmation Window Popup */}
            {isConfirmModalOpen && (
                <div
                    onClick={(e) => { if (e.target === e.currentTarget && !isProcessing) setIsConfirmModalOpen(false); }}
                    className="fixed inset-0 bg-black/80 backdrop-blur-md z-[120] flex items-center justify-center p-4"
                >
                    <div className="bg-slate-900 border border-amber-500/30 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl animate-fade-in">
                        <div className="px-5 py-4 border-b border-white/10 bg-slate-950/70 flex items-center justify-between gap-3">
                            <div>
                                <p className="text-[10px] font-black text-amber-500 uppercase tracking-[0.2em]">Confirm Ticket</p>
                                <h3 className="text-lg font-black text-white russo uppercase tracking-tight">{game.name} · {modeInfo[subGameType].label}</h3>
                            </div>
                            <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => setIsConfirmModalOpen(false)}
                                aria-label="Close confirmation"
                                className="w-10 h-10 flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition-colors"
                            >
                                {Icons.close}
                            </button>
                        </div>

                        <div className="p-5 space-y-4">
                            <div className="bg-slate-950/70 border border-white/5 rounded-2xl p-3.5 max-h-44 overflow-y-auto no-scrollbar space-y-2">
                                {activeGroups.map((grp, idx) => (
                                    <div key={idx} className="text-xs font-mono tabular-nums space-y-0.5 pb-2 last:pb-0 border-b last:border-b-0 border-white/5">
                                        <div className="flex justify-between text-slate-400">
                                            <span>{grp.subGameType} ({grp.numbers.length} #)</span>
                                            <span className="text-white font-bold">PKR {grp.amountPerNumber.toLocaleString()} each</span>
                                        </div>
                                        <p className="text-amber-400 break-words">{grp.numbers.join(', ')}</p>
                                    </div>
                                ))}
                            </div>

                            <div className="space-y-2 text-xs font-mono tabular-nums bg-slate-950/40 rounded-2xl p-3.5 border border-white/5">
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Total Numbers</span>
                                    <strong className="text-white">{activeTotalEntries}</strong>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Total Deduction</span>
                                    <strong className="text-amber-400 text-sm">PKR {activeTotalStake.toLocaleString()}</strong>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Potential Win (On Hit)</span>
                                    <strong className="text-emerald-400 text-sm">PKR {estimatedMaxPayout.toLocaleString()}</strong>
                                </div>
                                {estimatedCommission > 0 && (
                                    <div className="flex justify-between">
                                        <span className="text-slate-400">Instant Rebate ({user?.commissionRate}%)</span>
                                        <strong className="text-sky-400">+PKR {estimatedCommission.toLocaleString()}</strong>
                                    </div>
                                )}
                                <div className="flex justify-between pt-2 border-t border-white/10">
                                    <span className="text-slate-400">Balance After Bet</span>
                                    <strong className={balanceAfterBet >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                                        PKR {balanceAfterBet.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </strong>
                                </div>
                            </div>

                            {apiError && (
                                <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs font-bold uppercase tracking-wider">
                                    {apiError}
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-3 pt-1">
                                <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={() => setIsConfirmModalOpen(false)}
                                    className="min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-black text-xs uppercase tracking-wider transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={handleConfirmSubmit}
                                    className="min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs uppercase tracking-wider shadow-lg shadow-amber-500/20 transition-all cursor-pointer"
                                >
                                    {isProcessing ? 'Confirming...' : 'Confirm Bet'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Check Sign Confirmation Popup */}
            {confirmedReceipt && (
                <div
                    onClick={(e) => { if (e.target === e.currentTarget) setConfirmedReceipt(null); }}
                    className="fixed inset-0 bg-black/80 backdrop-blur-md z-[130] flex items-center justify-center p-4"
                >
                    <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl w-full max-w-sm p-6 text-center shadow-2xl animate-fade-in space-y-5">
                        <div className="mx-auto w-20 h-20 rounded-full bg-emerald-500/15 border-2 border-emerald-400 flex items-center justify-center shadow-[0_0_30px_rgba(16,185,129,0.25)]">
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-11 h-11 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                        </div>

                        <div className="space-y-1.5">
                            <p className="text-[10px] font-black text-emerald-400 uppercase tracking-[0.25em]">Ticket Confirmed</p>
                            <h3 className="text-2xl font-black text-white russo uppercase">{confirmedReceipt.gameName}</h3>
                            <p className="text-xs font-mono text-slate-300 tabular-nums">
                                {confirmedReceipt.totalNumbers} number(s) · <strong className="text-emerald-400">PKR {confirmedReceipt.totalStake.toLocaleString()}</strong> deducted
                            </p>
                        </div>

                        <div className="bg-slate-950/60 border border-white/5 rounded-2xl p-3 max-h-32 overflow-y-auto no-scrollbar text-left space-y-1 font-mono text-[11px] tabular-nums">
                            {confirmedReceipt.groups.map((grp, idx) => (
                                <div key={idx} className="flex justify-between items-start gap-2">
                                    <span className="text-amber-400 break-words whitespace-normal">{grp.numbers.join(', ')}</span>
                                    <span className="text-slate-300 shrink-0">PKR {grp.amountPerNumber.toLocaleString()}</span>
                                </div>
                            ))}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <button
                                type="button"
                                onClick={() => setConfirmedReceipt(null)}
                                className="min-h-[48px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase tracking-wider transition-colors cursor-pointer"
                            >
                                Play More
                            </button>
                            <button
                                type="button"
                                onClick={onClose}
                                className="min-h-[48px] rounded-xl bg-white/10 hover:bg-white/15 text-white font-black text-xs uppercase tracking-wider transition-colors cursor-pointer"
                            >
                                Back to Games
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const ActivityCenter: React.FC<{ bets: Bet[]; games: Game[]; user: User; onRefreshData?: () => Promise<void> }> = ({ bets, games, user, onRefreshData }) => {
    const { fetchWithAuth } = useAuth();
    const [activeTab, setActiveTab] = useState<'history' | 'ledger'>('history');
    const [dateRange, setDateRange] = useState<DateRangeFilter>(EMPTY_DATE_RANGE);
    const [search, setSearch] = useState('');
    const [archiveBets, setArchiveBets] = useState<Bet[] | null>(null);
    const [archiveLedger, setArchiveLedger] = useState<LedgerEntry[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);
    const [refreshNonce, setRefreshNonce] = useState(0);

    const isDateFiltered = hasDateRange(dateRange);
    const dateRangeLabel = formatDateRangeLabel(dateRange);
    const dateRangeKey = isDateFiltered ? buildDateRangeQuery(dateRange) : '';

    useEffect(() => {
        if (!isDateFiltered && refreshNonce === 0) {
            setArchiveBets(null);
            setArchiveLedger(null);
            setIsLoadingArchive(false);
            return;
        }
        let cancelled = false;
        const loadArchive = async () => {
            setIsLoadingArchive(true);
            try {
                if (activeTab === 'history') {
                    const url = isDateFiltered ? `/api/user/bets?${dateRangeKey}` : '/api/user/bets';
                    const res = await fetchWithAuth(url);
                    const data = await res.json();
                    if (!cancelled) {
                        setArchiveBets((data.bets || []).map((b: any) => ({ ...b, timestamp: new Date(b.timestamp) })));
                    }
                } else {
                    const url = isDateFiltered ? `/api/user/ledger?${dateRangeKey}` : '/api/user/ledger';
                    const res = await fetchWithAuth(url);
                    const data = await res.json();
                    if (!cancelled) {
                        setArchiveLedger((data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) })));
                    }
                }
            } catch (e) {
                if (!cancelled) {
                    if (activeTab === 'history') setArchiveBets([]);
                    else setArchiveLedger([]);
                }
            } finally {
                if (!cancelled) setIsLoadingArchive(false);
            }
        };
        loadArchive();
        return () => { cancelled = true; };
    }, [dateRangeKey, isDateFiltered, activeTab, refreshNonce, fetchWithAuth]);

    const calculateBetPayout = (bet: Bet, game: Game | undefined, _userPrizeRates: PrizeRates) => {
        if (bet.settlementStatus) {
            return bet.payout || 0;
        }
        if (!game || !game.winningNumber || game.winningNumber.includes('_')) return 0;
        return bet.payout || 0;
    };

    const filteredData = useMemo(() => {
        if (activeTab === 'history') {
            const source = isDateFiltered ? (archiveBets || []) : (archiveBets !== null ? archiveBets : (bets || []));
            return source
                .map((b, idx) => ({ item: b, idx }))
                .filter(({ item: b }) => {
                    const game = games.find(g => g.id === b.gameId);
                    return !search || (game?.name || '').toLowerCase().includes(search.toLowerCase()) || (b.subGameType || '').toLowerCase().includes(search.toLowerCase());
                })
                .sort((a, b) => {
                    const diff = new Date(b.item.timestamp).getTime() - new Date(a.item.timestamp).getTime();
                    return diff !== 0 ? diff : b.idx - a.idx;
                })
                .map(x => x.item);
        } else {
            const source = isDateFiltered ? (archiveLedger || []) : (archiveLedger !== null ? archiveLedger : (user.ledger || []));
            return source
                .map((e, idx) => ({ item: e, idx }))
                .sort((a, b) => {
                    const diff = new Date(b.item.timestamp).getTime() - new Date(a.item.timestamp).getTime();
                    return diff !== 0 ? diff : b.idx - a.idx;
                })
                .map(x => x.item);
        }
    }, [activeTab, isDateFiltered, archiveBets, archiveLedger, bets, games, user.ledger, search]);

    const inputClass = "bg-slate-950/50 border border-white/5 rounded-xl p-2.5 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-slate-300 focus:ring-1 focus:ring-amber-500/50 outline-none transition-all w-full sm:w-auto";

    return (
        <div className="mt-6 sm:mt-8 bg-slate-900/30 rounded-2xl sm:rounded-[2rem] border border-white/5 p-3.5 sm:p-6 backdrop-blur-xl">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 sm:gap-4 mb-4 sm:mb-6">
                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                    <div className="flex gap-1.5 p-1 bg-slate-950/40 rounded-2xl border border-white/5 overflow-x-auto no-scrollbar">
                        <ActivityTab active={activeTab === 'history'} onClick={() => setActiveTab('history')} label="History" icon={Icons.clipboardList} />
                        <ActivityTab active={activeTab === 'ledger'} onClick={() => setActiveTab('ledger')} label="Ledger" icon={Icons.bookOpen} />
                    </div>
                    <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                        isDateFiltered
                            ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {isDateFiltered ? `Archive: ${dateRangeLabel}` : 'Current Daily Cycle'}
                    </span>
                </div>
                <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 items-start sm:items-center w-full lg:w-auto">
                    <DateRangePicker
                        value={dateRange}
                        onChange={setDateRange}
                        inputClassName="bg-slate-950/60 border border-white/10 rounded-xl px-2.5 py-2 text-[10px] sm:text-xs font-bold text-slate-200 focus:ring-1 focus:ring-amber-500/50 outline-none"
                        labelPrefix="User activity"
                        compact
                    />
                    <div className="flex gap-2 w-full sm:w-auto">
                        {activeTab === 'history' && (
                            <div className="relative flex-grow sm:w-44">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600 scale-75">{Icons.search}</span>
                                <input type="text" placeholder="Search..." value={search} onChange={e => setSearch(e.target.value)} className={inputClass + " pl-10"} />
                            </div>
                        )}
                        <button
                            type="button"
                            disabled={isLoadingArchive}
                            onClick={() => {
                                setRefreshNonce(n => n + 1);
                                if (onRefreshData) void onRefreshData();
                            }}
                            className="shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 border border-amber-500/30 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-amber-300 transition-all"
                        >
                            {isLoadingArchive ? 'Refreshing...' : 'Refresh'}
                        </button>
                        <button type="button" onClick={() => { setDateRange(EMPTY_DATE_RANGE); setSearch(''); setRefreshNonce(0); }} className="shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl border border-white/5 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-white hover:bg-white/5 transition-all">Current Cycle</button>
                    </div>
                </div>
            </div>

            <div className="overflow-x-auto no-scrollbar -mx-3.5 sm:mx-0 px-3.5 sm:px-0">
                <table className="w-full text-left min-w-[600px]">
                    <thead className="border-b border-white/5">
                        <tr>
                            <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600">Timestamp</th>
                            {activeTab === 'history' ? (
                                <>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600">Game / Type</th>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600 text-right">Stake</th>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600 text-right">Winning</th>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600 text-right">Status</th>
                                </>
                            ) : (
                                <>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600">Description</th>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600 text-right">Debit</th>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600 text-right">Credit</th>
                                    <th className="p-3 sm:p-3.5 text-[8px] sm:text-[9px] font-black uppercase tracking-[0.25em] text-slate-600 text-right">Balance</th>
                                </>
                            )}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                        {isLoadingArchive ? (
                            <tr><td colSpan={6} className="py-8 sm:py-10 text-center text-amber-400 font-bold uppercase text-[9px] sm:text-[10px] tracking-widest animate-pulse">{isDateFiltered ? `Loading entries for ${dateRangeLabel}...` : 'Loading current daily cycle...'}</td></tr>
                        ) : filteredData.length === 0 ? (
                            <tr><td colSpan={6} className="py-8 sm:py-10 text-center text-slate-600 font-bold uppercase text-[9px] sm:text-[10px] tracking-widest">{isDateFiltered ? `No entries recorded for ${dateRangeLabel}` : 'No entries in current daily cycle yet'}</td></tr>
                        ) : filteredData.map((item: any) => {
                            if (activeTab === 'history') {
                                const game = games.find(g => g.id === item.gameId);
                                const isRefunded = Boolean(item.isRefunded || item.settlementStatus === 'NO_RESULT_REFUNDED' || (!item.settlementStatus && !isDateFiltered && game?.drawStatus === 'NO_RESULT_REFUNDED'));
                                const payout = isRefunded ? 0 : calculateBetPayout(item, game, user.prizeRates);
                                const isPending = !isRefunded && !item.settlementStatus && (!game?.winningNumber || game.winningNumber.endsWith('_'));
                                return (
                                    <tr key={item.id} className="hover:bg-white/[0.02] transition-colors group">
                                        <td className="p-4 sm:py-5 text-[9px] sm:text-[10px] font-mono text-slate-500 whitespace-nowrap">{item.timestamp.toLocaleString([], { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}</td>
                                        <td className="p-4 sm:py-5 align-top">
                                            <div className="flex flex-col gap-1 max-w-md">
                                                <div className="flex items-center gap-2">
                                                    <span className="russo text-[10px] text-amber-500 uppercase">{game?.name || '---'}</span>
                                                    <span className="text-[9px] text-slate-400 font-mono uppercase">[{item.subGameType}]</span>
                                                </div>
                                                <div className="text-[11px] text-slate-200 font-mono break-words whitespace-normal leading-relaxed">
                                                    {Array.isArray(item.numbers) ? item.numbers.join(', ') : ''}
                                                </div>
                                            </div>
                                        </td>
                                        <td className="p-4 sm:py-5 text-right font-mono text-xs font-bold text-slate-300">
                                            <div>PKR {item.totalAmount.toFixed(0)}</div>
                                            {!isRefunded && Number(item.userCommission) > 0 && (
                                                <div className="text-[9px] font-normal text-sky-400">Comm +{Number(item.userCommission).toFixed(2)}</div>
                                            )}
                                        </td>
                                        <td className={`p-4 sm:py-5 text-right font-mono text-xs font-black ${isRefunded ? 'text-sky-400' : 'text-emerald-400'}`}>
                                            {isRefunded ? `Refund +${item.totalAmount.toFixed(0)}` : payout > 0 ? `+${payout.toFixed(2)}` : '-'}
                                        </td>
                                        <td className="p-4 sm:py-5 text-right">
                                            <span className={`text-[8px] sm:text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded-full border ${
                                                isRefunded
                                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                                    : isPending
                                                        ? 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                                                        : payout > 0
                                                            ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                                                            : 'bg-red-500/10 text-red-500 border-red-500/20'
                                            }`}>{isRefunded ? 'Refunded' : isPending ? 'Live' : payout > 0 ? 'Winner' : 'Closed'}</span>
                                        </td>
                                    </tr>
                                );
                            } else {
                                const e = item as LedgerEntry;
                                return (
                                    <tr key={e.id} className="hover:bg-white/[0.02] transition-colors">
                                        <td className="p-4 sm:py-5 text-[9px] sm:text-[10px] font-mono text-slate-500">{e.timestamp.toLocaleString()}</td>
                                        <td className="p-4 sm:py-5 text-[11px] font-bold text-white uppercase tracking-wider">{e.description}</td>
                                        <td className="p-4 sm:py-5 text-right font-mono text-xs text-red-400">{e.debit > 0 ? e.debit.toFixed(2) : '-'}</td>
                                        <td className="p-4 sm:py-5 text-right font-mono text-xs text-emerald-400">{e.credit > 0 ? e.credit.toFixed(2) : '-'}</td>
                                        <td className="p-4 sm:py-5 text-right font-mono text-xs font-black text-white">PKR {e.balance.toFixed(2)}</td>
                                    </tr>
                                );
                            }
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

const UserPanel: React.FC<any> = ({ user, games, bets, placeBet, onRefreshData }) => {
    const [selectedGame, setSelectedGame] = useState<Game | null>(null);
    const [apiError, setApiError] = useState<string | null>(null);

    useLayoutEffect(() => {
        const scrollTop = () => {
            window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
            document.documentElement.scrollTop = 0;
            document.body.scrollTop = 0;
        };
        scrollTop();
        const rafId = window.requestAnimationFrame(scrollTop);
        return () => window.cancelAnimationFrame(rafId);
    }, [user?.id]);

    const handlePlaceBet = async (details: any) => {
        try {
            await placeBet(details);
            setApiError(null);
        } catch (err: any) {
            setApiError(err.message || "Entry submission failed.");
            throw err;
        }
    };

    const liveSelectedGame = useMemo(() => {
        if (!selectedGame) return null;
        return (games || []).find((g: Game) => g.id === selectedGame.id) || selectedGame;
    }, [games, selectedGame]);

    const stats = useMemo(() => {
        const cycleBets: Bet[] = bets || [];
        const activeBets = cycleBets.filter(b => {
            const game = (games || []).find((g: Game) => g.id === b.gameId);
            const refunded = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && game?.drawStatus === 'NO_RESULT_REFUNDED'));
            return !refunded;
        });

        const todayVolume = Math.round(cycleBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
        const activeStake = Math.round(activeBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
        const refundedStake = Math.round((todayVolume - activeStake) * 100) / 100;
        const todayCommission = Math.round(activeBets.reduce((s, b) => s + (Number(b.userCommission) || 0), 0) * 100) / 100;
        const todayPrize = Math.round(activeBets.reduce((s, b) => s + (Number(b.payout) || 0), 0) * 100) / 100;
        const winningTickets = activeBets.filter(b => (Number(b.payout) || 0) > 0).length;
        const todayProfit = Math.round((todayPrize - activeStake) * 100) / 100;
        const todayNet = Math.round((todayPrize + todayCommission - activeStake) * 100) / 100;

        return {
            todayVolume,
            activeStake,
            refundedStake,
            activeTickets: cycleBets.length,
            todayCommission,
            todayPrize,
            winningTickets,
            todayProfit,
            todayNet,
            netWorth: (user && user.wallet) || 0
        };
    }, [bets, games, user]);

    const formatSignedPkr = (val: number) => `${val > 0 ? '+' : val < 0 ? '-' : ''}PKR ${Math.abs(val).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    const prizeRates = user?.prizeRates || { twoDigit: 900, oneDigitOpen: 90, oneDigitClose: 90 };

    if (liveSelectedGame) {
        return (
            <BettingGameView
                game={liveSelectedGame}
                user={user}
                bets={bets}
                onClose={() => { setSelectedGame(null); setApiError(null); }}
                onPlaceBet={handlePlaceBet}
                apiError={apiError}
                clearApiError={() => setApiError(null)}
            />
        );
    }

    return (
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-5 animate-fade-in">
            <div className="flex flex-col lg:flex-row gap-3 sm:gap-4 lg:items-end justify-between mb-4 sm:mb-5">
                <div className="space-y-1">
                    <p className="text-[11px] font-bold text-amber-500 uppercase tracking-[0.2em]">Account Verified · {(user && user.name) || 'Player'}</p>
                    <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white russo tracking-tighter leading-tight uppercase">GAME <span className="text-amber-500">TERMINAL</span></h1>
                </div>

                <div className="bg-slate-900/60 border border-white/5 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <span className="text-[10px] font-black text-amber-500 uppercase tracking-[0.18em]">Prize Detail</span>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
                        <span className="text-slate-400">2-Digit: <strong className="text-white">×{prizeRates.twoDigit}</strong></span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-400">1D Open: <strong className="text-sky-400">×{prizeRates.oneDigitOpen}</strong></span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-400">1D Close: <strong className="text-amber-400">×{prizeRates.oneDigitClose}</strong></span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-400">Comm: <strong className="text-emerald-400">{user?.commissionRate ?? 0}%</strong></span>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3 mb-5 sm:mb-6">
                <StatCard
                    title="Wallet Liquidity"
                    value={`PKR ${stats.netWorth.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                    subtext="Available balance"
                    icon={Icons.wallet}
                    color="text-amber-500"
                />
                <StatCard
                    title="Today's Stake"
                    value={`PKR ${stats.todayVolume.toLocaleString()}`}
                    subtext={stats.refundedStake > 0 ? `${stats.activeTickets} entries · PKR ${stats.refundedStake.toLocaleString()} ref.` : `${stats.activeTickets} entries`}
                    icon={Icons.chartBar}
                    color="text-cyan-400"
                />
                <StatCard
                    title="Today's Commission"
                    value={`+PKR ${stats.todayCommission.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                    subtext={`${user?.commissionRate ?? 0}% dealer rebate`}
                    icon={Icons.sparkles}
                    color="text-sky-400"
                />
                <StatCard
                    title="Today's Prize"
                    value={`PKR ${stats.todayPrize.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                    subtext={stats.winningTickets > 0 ? `${stats.winningTickets} winning ticket(s)` : 'No settled win yet'}
                    icon={Icons.star}
                    color="text-emerald-400"
                />
                <StatCard
                    title="Today's Profit"
                    value={formatSignedPkr(stats.todayProfit)}
                    subtext="Prize - Active Stake"
                    icon={Icons.clipboardList}
                    color={stats.todayProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}
                />
                <StatCard
                    title="Today's Net"
                    value={formatSignedPkr(stats.todayNet)}
                    subtext="Prize + Comm - Stake"
                    icon={Icons.checkCircle}
                    color={stats.todayNet >= 0 ? 'text-emerald-400' : 'text-red-400'}
                />
            </div>

            <div className="mb-5 sm:mb-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5 sm:mb-4">
                    <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.3em]">Available Markets</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                    {(games || []).map((g: Game) => <GameCard key={g.id} game={g} onPlay={(game) => { setApiError(null); setSelectedGame(game); }} isRestricted={(user && user.isRestricted) || false} />)}
                </div>
            </div>

            <ActivityCenter bets={bets} games={games} user={user} onRefreshData={onRefreshData} />
        </div>
    );
};

export default UserPanel;
