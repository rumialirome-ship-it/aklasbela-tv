
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { User, Game, SubGameType, LedgerEntry, Bet, PrizeRates } from '../types';
import { Icons, getDynamicLogo } from '../constants';
import { useCountdown } from '../hooks/useCountdown';
import { useAuth } from '../hooks/useAuth';

const toLocalDateString = (d: Date = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

const getTodayDateString = () => toLocalDateString(new Date());

const buildDateQuery = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0);
    const end = new Date(y, m - 1, d, 23, 59, 59, 999);
    const params = new URLSearchParams({
        date: dateStr,
        startIso: start.toISOString(),
        endIso: end.toISOString()
    });
    return params.toString();
};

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

const BettingGameView: React.FC<{
    game: Game;
    user: User;
    onClose: () => void;
    onPlaceBet: (details: any) => Promise<void>;
    apiError: string | null;
    clearApiError: () => void;
}> = ({ game, user, onClose, onPlaceBet, apiError, clearApiError }) => {
    const [subGameType, setSubGameType] = useState<SubGameType>(SubGameType.TwoDigit);
    const [numbers, setNumbers] = useState<string>('');
    const [amount, setAmount] = useState<number | ''>('');
    const [isProcessing, setIsProcessing] = useState(false);

    const { status, text: countdownText } = useCountdown(game?.drawTime || '');
    const isClosed = status === 'CLOSED' || status === 'LOADING' || game?.isMarketOpen === false;
    const logo = getDynamicLogo(game.name);

    useEffect(() => {
        if (!game) return;
        if (game.name === 'AK') {
            setSubGameType(SubGameType.OneDigitOpen);
        } else if (game.name === 'AKC') {
            setSubGameType(SubGameType.OneDigitClose);
        } else {
            setSubGameType(SubGameType.TwoDigit);
        }
        setNumbers('');
        setAmount('');
        setIsProcessing(false);
        window.scrollTo({ top: 0, behavior: 'auto' });
    }, [game?.id, game?.name]);

    const calculatedNumbers = useMemo(() => {
        const rawList = numbers.split(/[-,.\s\n\r]+/).filter(n => n.trim().length > 0).map(n => n.trim());
        if (subGameType === SubGameType.Combo) {
            const digits = rawList.join('').replace(/\D/g, '').split('').filter((v, i, a) => a.indexOf(v) === i).slice(0, 6);
            const combos: string[] = [];
            for (let i = 0; i < digits.length; i++) {
                for (let j = 0; j < digits.length; j++) {
                    if (i !== j) combos.push(digits[i] + digits[j]);
                }
            }
            return combos;
        }
        return rawList;
    }, [numbers, subGameType]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    const availableModes = game.name === 'AKC'
        ? [SubGameType.OneDigitClose]
        : game.name === 'AK'
            ? [SubGameType.TwoDigit, SubGameType.OneDigitOpen, SubGameType.Bulk, SubGameType.Combo]
            : [SubGameType.TwoDigit, SubGameType.OneDigitOpen, SubGameType.OneDigitClose, SubGameType.Bulk, SubGameType.Combo];

    const handleNumberInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const val = e.target.value;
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

    const numericAmount = Number(amount);
    const hasValidAmount = Number.isFinite(numericAmount) && numericAmount > 0;
    const totalStake = calculatedNumbers.length * (hasValidAmount ? numericAmount : 0);

    const prizeRates = user?.prizeRates || { twoDigit: 900, oneDigitOpen: 90, oneDigitClose: 90 };
    const activePrizeMultiplier =
        subGameType === SubGameType.OneDigitOpen
            ? prizeRates.oneDigitOpen
            : subGameType === SubGameType.OneDigitClose
                ? prizeRates.oneDigitClose
                : prizeRates.twoDigit;

    const handleConfirm = async () => {
        if (!hasValidAmount || calculatedNumbers.length === 0 || isClosed) return;
        setIsProcessing(true);
        clearApiError();

        try {
            await onPlaceBet({
                gameId: game.id,
                betGroups: [{
                    subGameType: (subGameType === SubGameType.Combo || subGameType === SubGameType.Bulk) ? SubGameType.TwoDigit : subGameType,
                    numbers: calculatedNumbers,
                    amountPerNumber: numericAmount
                }]
            });
            setNumbers('');
            setAmount('');
        } catch (err) {
            // Error displayed via apiError
        } finally {
            setIsProcessing(false);
        }
    };

    const modeInfo = {
        [SubGameType.TwoDigit]: { label: '2-Digit', desc: 'Enter pairs (00-99)', color: 'amber' },
        [SubGameType.OneDigitOpen]: { label: 'Open', desc: 'Enter first digit (0-9)', color: 'sky' },
        [SubGameType.OneDigitClose]: { label: 'Close', desc: 'Enter second digit (0-9)', color: 'emerald' },
        [SubGameType.Bulk]: { label: 'Bulk', desc: 'Paste multiple pairs at once', color: 'indigo' },
        [SubGameType.Combo]: { label: 'Combo', desc: 'Combines up to 6 unique digits into pairs (max 6 digits)', color: 'pink' }
    };

    return (
        <div className="max-w-3xl mx-auto px-3 sm:px-6 py-3 sm:py-5 animate-fade-in">
            <div className="bg-slate-900 border border-white/10 rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl">
                {/* Compact Header with Live Game Timer & Back Action */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4 border-b border-white/10 bg-slate-950/60">
                    <div className="flex items-center gap-3 min-w-0">
                        <img src={logo} alt={game.name} referrerPolicy="no-referrer" className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl border border-white/10 object-cover shrink-0" />
                        <div className="min-w-0">
                            <h2 className="text-lg sm:text-2xl font-black text-white russo tracking-tighter uppercase leading-none truncate">{game.name}</h2>
                            <p className="text-[11px] font-mono text-slate-400 mt-1 truncate">Draw @ {formatTime12h(game.drawTime)}</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3 ml-auto">
                        <div className="text-right">
                            <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                                {isClosed ? 'Status' : status === 'OPEN' ? 'Time Left' : 'Opens'}
                            </p>
                            <p className={`text-base sm:text-xl font-black font-mono tabular-nums leading-tight ${
                                isClosed ? 'text-red-400' : status === 'OPEN' ? 'text-amber-400' : 'text-sky-400'
                            }`}>
                                {isClosed ? 'Closed' : countdownText}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Back to games"
                            className="min-h-[44px] px-3.5 py-2 flex items-center gap-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-xs font-bold text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                            <span>← Games</span>
                        </button>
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

                {/* Tight Game Controls Body (No Blank Filler) */}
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
                                onClick={() => { setSubGameType(type); setNumbers(''); }}
                                className={`flex-1 min-w-[68px] min-h-[44px] py-2 px-3 rounded-xl text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                                    subGameType === type ? 'bg-amber-500 text-slate-950 shadow-lg' : 'bg-transparent text-slate-400 hover:text-slate-200'
                                }`}
                            >
                                {modeInfo[type].label}
                            </button>
                        ))}
                    </div>

                    <div className={`space-y-1.5 ${isClosed ? 'opacity-50 pointer-events-none' : ''}`}>
                        <div className="flex items-center justify-between gap-2">
                            <label className="text-[10px] sm:text-xs font-bold text-slate-300 uppercase tracking-wider">{modeInfo[subGameType].desc}</label>
                            {subGameType === SubGameType.Combo && (
                                <span className="text-[11px] font-mono tabular-nums font-bold text-amber-400 shrink-0">{numbers.length}/6 digits</span>
                            )}
                        </div>
                        {subGameType === SubGameType.Bulk ? (
                            <textarea
                                rows={3}
                                value={numbers}
                                onChange={handleNumberInputChange}
                                className="w-full bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 focus:ring-2 focus:ring-amber-500/50 focus:outline-none text-white font-mono placeholder-slate-600 text-sm sm:text-base"
                                placeholder="Paste numbers (e.g. 14, 25, 88...)"
                                disabled={isClosed}
                            />
                        ) : (
                            <input
                                type="text"
                                value={numbers}
                                onChange={handleNumberInputChange}
                                maxLength={subGameType === SubGameType.Combo ? 6 : undefined}
                                className="w-full min-h-[48px] bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 focus:ring-2 focus:ring-amber-500/50 focus:outline-none text-white font-mono placeholder-slate-600 text-base"
                                placeholder={subGameType === SubGameType.Combo ? "Enter up to 6 digits (e.g. 123456)" : "Enter number(s)"}
                                disabled={isClosed}
                            />
                        )}
                    </div>

                    <div className={`space-y-1.5 ${isClosed ? 'opacity-50 pointer-events-none' : ''}`}>
                        <label className="text-[10px] sm:text-xs font-bold text-slate-300 uppercase tracking-wider">Stake Per Selection (PKR)</label>
                        <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={amount}
                            onChange={e => setAmount(e.target.value === '' ? '' : parseFloat(e.target.value))}
                            className="w-full min-h-[48px] bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 focus:ring-2 focus:ring-amber-500/50 focus:outline-none text-white font-mono tabular-nums placeholder-slate-600 text-base"
                            placeholder="Stake amount..."
                            disabled={isClosed}
                        />
                    </div>

                    {calculatedNumbers.length > 0 && (
                        <div className="p-3 bg-slate-950/50 rounded-xl border border-white/5 max-h-28 overflow-y-auto no-scrollbar">
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                Generated Entries ({calculatedNumbers.length})
                            </p>
                            <div className="text-xs text-amber-400 font-mono tabular-nums flex flex-wrap gap-x-2">
                                {calculatedNumbers.join(', ')}
                            </div>
                        </div>
                    )}

                    {apiError && (
                        <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs font-bold uppercase tracking-wider animate-shake">
                            {apiError}
                        </div>
                    )}
                </div>

                {/* Footer sits flush under form fields with zero vertical void */}
                <div className="bg-slate-950/85 px-4 py-4 sm:px-6 border-t border-white/10 flex flex-wrap justify-between items-center gap-3">
                    <div>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Total Stake</p>
                        <p className="text-xl sm:text-2xl font-black text-white russo tracking-tighter tabular-nums">PKR {totalStake.toLocaleString()}</p>
                    </div>
                    <button
                        type="button"
                        onClick={handleConfirm}
                        disabled={isProcessing || !hasValidAmount || calculatedNumbers.length === 0 || isClosed}
                        className="min-h-[48px] bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-600 text-slate-950 font-black px-6 sm:px-8 py-3 rounded-xl transition-all uppercase tracking-wider text-xs sm:text-sm shadow-lg shadow-amber-500/10 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                        {isProcessing ? 'Submitting...' : isClosed ? 'Market Closed' : 'Confirm Ticket'}
                    </button>
                </div>
            </div>
        </div>
    );
};

const ActivityCenter: React.FC<{ bets: Bet[]; games: Game[]; user: User }> = ({ bets, games, user }) => {
    const { fetchWithAuth } = useAuth();
    const [activeTab, setActiveTab] = useState<'history' | 'ledger'>('history');
    const [selectedDate, setSelectedDate] = useState<string>('');
    const [search, setSearch] = useState('');
    const [archiveBets, setArchiveBets] = useState<Bet[] | null>(null);
    const [archiveLedger, setArchiveLedger] = useState<LedgerEntry[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);

    useEffect(() => {
        if (!selectedDate) {
            setArchiveBets(null);
            setArchiveLedger(null);
            return;
        }
        let cancelled = false;
        const loadArchive = async () => {
            setIsLoadingArchive(true);
            try {
                const q = buildDateQuery(selectedDate);
                if (activeTab === 'history') {
                    const res = await fetchWithAuth(`/api/user/bets?${q}`);
                    const data = await res.json();
                    if (!cancelled) {
                        setArchiveBets((data.bets || []).map((b: any) => ({ ...b, timestamp: new Date(b.timestamp) })));
                    }
                } else {
                    const res = await fetchWithAuth(`/api/user/ledger?${q}`);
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
    }, [selectedDate, activeTab, fetchWithAuth]);

    const calculateBetPayout = (bet: Bet, game: Game | undefined, _userPrizeRates: PrizeRates) => {
        if (bet.settlementStatus) {
            return bet.payout || 0;
        }
        if (!game || !game.winningNumber || game.winningNumber.includes('_')) return 0;
        return bet.payout || 0;
    };

    const filteredData = useMemo(() => {
        if (activeTab === 'history') {
            const source = selectedDate ? (archiveBets || []) : (bets || []);
            return source.filter(b => {
                const game = games.find(g => g.id === b.gameId);
                return !search || (game?.name || '').toLowerCase().includes(search.toLowerCase()) || (b.subGameType || '').toLowerCase().includes(search.toLowerCase());
            }).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        } else {
            const source = selectedDate ? (archiveLedger || []) : (user.ledger || []);
            return [...source].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        }
    }, [activeTab, selectedDate, archiveBets, archiveLedger, bets, games, user, search]);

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
                        selectedDate
                            ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {selectedDate ? `Archive: ${selectedDate}` : 'Current Daily Cycle'}
                    </span>
                </div>
                <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 items-center w-full lg:w-auto">
                    <div className="flex gap-2 items-center w-full sm:w-auto">
                        <input type="date" max={getTodayDateString()} value={selectedDate} onChange={e => setSelectedDate(e.target.value)} className={inputClass} aria-label="Filter by date" />
                    </div>
                    <div className="flex gap-2 w-full sm:w-auto">
                        {activeTab === 'history' && (
                            <div className="relative flex-grow sm:w-44">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600 scale-75">{Icons.search}</span>
                                <input type="text" placeholder="Search..." value={search} onChange={e => setSearch(e.target.value)} className={inputClass + " pl-10"} />
                            </div>
                        )}
                        <button type="button" onClick={() => { setSelectedDate(''); setSearch(''); }} className="shrink-0 px-3.5 py-2.5 rounded-xl border border-white/5 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-white hover:bg-white/5 transition-all">Current Cycle</button>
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
                            <tr><td colSpan={6} className="py-8 sm:py-10 text-center text-amber-400 font-bold uppercase text-[9px] sm:text-[10px] tracking-widest animate-pulse">Loading entries for {selectedDate}...</td></tr>
                        ) : filteredData.length === 0 ? (
                            <tr><td colSpan={6} className="py-8 sm:py-10 text-center text-slate-600 font-bold uppercase text-[9px] sm:text-[10px] tracking-widest">{selectedDate ? `No entries recorded on ${selectedDate}` : 'No entries in current daily cycle yet'}</td></tr>
                        ) : filteredData.map((item: any) => {
                            if (activeTab === 'history') {
                                const game = games.find(g => g.id === item.gameId);
                                const isRefunded = Boolean(item.isRefunded || item.settlementStatus === 'NO_RESULT_REFUNDED' || (!item.settlementStatus && !selectedDate && game?.drawStatus === 'NO_RESULT_REFUNDED'));
                                const payout = isRefunded ? 0 : calculateBetPayout(item, game, user.prizeRates);
                                const isPending = !isRefunded && !item.settlementStatus && (!game?.winningNumber || game.winningNumber.endsWith('_'));
                                return (
                                    <tr key={item.id} className="hover:bg-white/[0.02] transition-colors group">
                                        <td className="p-4 sm:py-5 text-[9px] sm:text-[10px] font-mono text-slate-500 whitespace-nowrap">{item.timestamp.toLocaleString([], { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}</td>
                                        <td className="p-4 sm:py-5">
                                            <div className="flex items-center gap-2">
                                                <div className="russo text-[10px] text-amber-500 uppercase">{game?.name || '---'}</div>
                                                <div className="text-[9px] text-slate-500 font-mono truncate max-w-[150px] uppercase">[{item.subGameType}]: {item.numbers.join(',')}</div>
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

const UserPanel: React.FC<any> = ({ user, games, bets, placeBet }) => {
    const [selectedGame, setSelectedGame] = useState<Game | null>(null);
    const [apiError, setApiError] = useState<string | null>(null);

    const handlePlaceBet = async (details: any) => {
        try {
            await placeBet(details);
            setSelectedGame(null);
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

            <ActivityCenter bets={bets} games={games} user={user} />
        </div>
    );
};

export default UserPanel;
