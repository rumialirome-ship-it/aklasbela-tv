
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
    Dealer, User, Game, LedgerEntry, Bet, SubGameType, NumberLimit,
    SecondWalletReport, SecondWalletTransaction, CommissionWalletTransaction, GameSettlement, PayoutRecord, DrawAudit
} from '../types';
import { Icons, getDynamicLogo } from '../constants';
import { useAuth } from '../hooks/useAuth';
import { verifyDrawAuditProof } from './DrawAuditModal';

// --- HELPERS ---
const formatTime12h = (time24: string) => {
    if (!time24) return '';
    const [hours, minutes] = time24.split(':').map(Number);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hours12 = hours % 12 || 12;
    return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${ampm}`;
};

// --- SUB-COMPONENTS ---

const StatCard: React.FC<{ title: string; value: string | number; color: string; icon: React.ReactNode }> = ({ title, value, color, icon }) => (
    <div className="bg-slate-900/60 border border-white/5 p-6 rounded-[2rem] relative overflow-hidden group hover:border-white/10 transition-all shadow-xl">
        <div className={`absolute top-0 right-0 p-4 opacity-5 group-hover:opacity-10 transition-opacity ${color}`}>{icon}</div>
        <p className="text-[9px] font-black text-slate-500 uppercase tracking-[0.3em] mb-1">{title}</p>
        <p className={`text-2xl font-black russo tracking-tighter ${color}`}>{value}</p>
    </div>
);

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
    return new URLSearchParams({
        date: dateStr,
        startIso: start.toISOString(),
        endIso: end.toISOString()
    }).toString();
};

const ADMIN_MODAL_TITLE_CLASSES: Record<string, string> = {
    red: 'text-red-500',
    amber: 'text-amber-500',
    emerald: 'text-emerald-500',
};

const Modal: React.FC<{ isOpen: boolean; onClose: () => void; title: string; children: React.ReactNode; size?: 'md' | 'lg' | 'xl'; themeColor?: 'red' | 'amber' | 'emerald' }> = ({ isOpen, onClose, title, children, size = 'md', themeColor = 'red' }) => {
    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen) return null;
    const sizeClasses: Record<string, string> = { md: 'max-w-md', lg: 'max-w-3xl', xl: 'max-w-6xl' };
    const titleColor = ADMIN_MODAL_TITLE_CLASSES[themeColor] || 'text-red-500';
    return (
        <div
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            className="fixed inset-0 bg-black/90 backdrop-blur-md flex justify-center items-center z-[120] p-2.5 sm:p-4 overflow-hidden"
        >
            <div className={`bg-slate-900 rounded-[1.5rem] sm:rounded-[2.5rem] shadow-2xl w-full border border-white/10 ${sizeClasses[size]} flex flex-col max-h-[90dvh] overflow-hidden relative z-10`}>
                <div className="flex justify-between items-center gap-3 p-4 sm:p-6 border-b border-white/5 flex-shrink-0">
                    <h3 className={`text-base sm:text-xl font-black ${titleColor} uppercase tracking-tighter russo truncate`}>{title}</h3>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close modal"
                        className="w-10 h-10 flex items-center justify-center rounded-xl bg-white/5 hover:bg-red-500/20 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                        {Icons.close}
                    </button>
                </div>
                <div className="p-4 sm:p-6 flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
            </div>
        </div>
    );
};

// --- MAIN ANALYTICAL INTERFACE ---

const AdminPanel: React.FC<any> = ({ 
    admin, dealers, onSaveDealer, users, games, bets, 
    runAutoDraw, closeMarket, reopenMarket, approvePayouts, toggleGameVisibility,
    topUpDealerWallet, withdrawFromDealerWallet,
    onRefreshData 
}) => {
    const [activeTab, setActiveTab] = useState('dashboard');
    const [summary, setSummary] = useState<any>(null);
    const [secondWalletReport, setSecondWalletReport] = useState<SecondWalletReport | null>(null);
    const [stakeSummary, setStakeSummary] = useState<any>(null);
    const [limits, setLimits] = useState<NumberLimit[]>([]);
    const [isDealerModalOpen, setIsDealerModalOpen] = useState(false);
    const [isUserModalOpen, setIsUserModalOpen] = useState(false);
    const [isLimitModalOpen, setIsLimitModalOpen] = useState(false);
    const [isFundingModalOpen, setIsFundingModalOpen] = useState(false);
    const [isGameConfigModalOpen, setIsGameConfigModalOpen] = useState(false);
    const [selectedDealer, setSelectedDealer] = useState<Dealer | undefined>(undefined);
    const [selectedUser, setSelectedUser] = useState<User | undefined>(undefined);
    const [selectedGameForConfig, setSelectedGameForConfig] = useState<Game | undefined>(undefined);
    const [viewingLedger, setViewingLedger] = useState<any>(null);

    // Game Collection Wallet & Commission Wallet UI states
    const [showSecondBalance, setShowSecondBalance] = useState(true);
    const [showCommissionBalance, setShowCommissionBalance] = useState(true);
    const [isSecondLedgerOpen, setIsSecondLedgerOpen] = useState(false);
    const [isCommissionLedgerOpen, setIsCommissionLedgerOpen] = useState(false);
    const [transferAmount, setTransferAmount] = useState('');
    const [transferStatus, setTransferStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [isTransferring, setIsTransferring] = useState(false);
    const [commissionTransferAmount, setCommissionTransferAmount] = useState('');
    const [commissionTransferStatus, setCommissionTransferStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [isTransferringCommission, setIsTransferringCommission] = useState(false);
    const [secondReportSubTab, setSecondReportSubTab] = useState<'collections' | 'commissions' | 'payouts' | 'transactions' | 'audits'>('collections');
    const [txTypeFilter, setTxTypeFilter] = useState<string>('ALL');
    const [reportGameFilter, setReportGameFilter] = useState<string>('ALL');
    const [rewardSearch, setRewardSearch] = useState<string>('');

    // Automated draw & audit verification states
    const [marketNotice, setMarketNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [runningAutoDrawId, setRunningAutoDrawId] = useState<string | null>(null);
    const [auditVerificationMap, setAuditVerificationMap] = useState<Record<string, { verified: boolean; computedHash: string; source: 'browser' | 'server' }>>({});
    const [verifyingAuditId, setVerifyingAuditId] = useState<string | null>(null);

    const { fetchWithAuth } = useAuth();

    // Daily cycle vs On-Demand Archive Date Filters (empty = current daily cycle only)
    const [summaryDate, setSummaryDate] = useState('');
    const [secondWalletDate, setSecondWalletDate] = useState('');
    const [stakeDate, setStakeDate] = useState('');
    const [stakeGameId, setStakeGameId] = useState('');
    const [isLoadingSummary, setIsLoadingSummary] = useState(false);
    const [isLoadingSecondReport, setIsLoadingSecondReport] = useState(false);
    const [isLoadingStakes, setIsLoadingStakes] = useState(false);

    // Bet Search State
    const [betSearch, setBetSearch] = useState('');
    const [betDateFilter, setBetDateFilter] = useState('');
    const [archiveBets, setArchiveBets] = useState<Bet[] | null>(null);
    const [isLoadingArchiveBets, setIsLoadingArchiveBets] = useState(false);

    // Account Ledger Trace Archive State
    const [ledgerDate, setLedgerDate] = useState('');
    const [archiveAccountLedger, setArchiveAccountLedger] = useState<LedgerEntry[] | null>(null);
    const [isLoadingAccountLedger, setIsLoadingAccountLedger] = useState(false);

    // Admin -> Dealers Ledger Tab State
    const [adminLedgerDate, setAdminLedgerDate] = useState('');
    const [adminLedgerDealerId, setAdminLedgerDealerId] = useState('ALL');
    const [adminLedgerType, setAdminLedgerType] = useState<'ALL_DEALER' | 'TOPUP' | 'WITHDRAWAL' | 'COMMISSION' | 'ALL'>('ALL_DEALER');
    const [adminLedgerSearch, setAdminLedgerSearch] = useState('');
    const [archiveAdminLedger, setArchiveAdminLedger] = useState<LedgerEntry[] | null>(null);
    const [isLoadingAdminLedger, setIsLoadingAdminLedger] = useState(false);

    // Unified All-In-One Monitor Tab State
    const [monitorDate, setMonitorDate] = useState('');
    const [monitorGameFilter, setMonitorGameFilter] = useState('ALL');
    const [monitorSearch, setMonitorSearch] = useState('');
    const [monitorArchiveData, setMonitorArchiveData] = useState<{
        summary: any;
        secondWalletReport: SecondWalletReport | null;
        bets: Bet[];
        adminLedger: LedgerEntry[];
    } | null>(null);
    const [isLoadingMonitor, setIsLoadingMonitor] = useState(false);

    const summaryDateRef = useRef(summaryDate);
    const secondWalletDateRef = useRef(secondWalletDate);
    const stakeDateRef = useRef(stakeDate);
    const stakeGameIdRef = useRef(stakeGameId);
    summaryDateRef.current = summaryDate;
    secondWalletDateRef.current = secondWalletDate;
    stakeDateRef.current = stakeDate;
    stakeGameIdRef.current = stakeGameId;

    const buildStakeSummaryUrl = useCallback((dateVal: string, gameIdVal: string) => {
        const params = new URLSearchParams(dateVal ? buildDateQuery(dateVal) : '');
        if (gameIdVal) params.set('gameId', gameIdVal);
        const qs = params.toString();
        return qs ? `/api/admin/number-summary?${qs}` : '/api/admin/number-summary';
    }, []);

    const refreshAnalyticalData = useCallback(async (alsoRefreshCore = false) => {
        try {
            const sumUrl = summaryDateRef.current ? `/api/admin/summary?${buildDateQuery(summaryDateRef.current)}` : '/api/admin/summary';
            const stakeUrl = buildStakeSummaryUrl(stakeDateRef.current, stakeGameIdRef.current);
            const swUrl = secondWalletDateRef.current ? `/api/admin/second-wallet/report?${buildDateQuery(secondWalletDateRef.current)}` : '/api/admin/second-wallet/report';
            const [sumRes, stakeRes, limitsRes, swRes] = await Promise.all([
                fetchWithAuth(sumUrl),
                fetchWithAuth(stakeUrl),
                fetchWithAuth('/api/admin/limits'),
                fetchWithAuth(swUrl)
            ]);
            if (sumRes.ok) setSummary(await sumRes.json());
            if (stakeRes.ok) setStakeSummary(await stakeRes.json());
            if (limitsRes.ok) {
                const limitRows = await limitsRes.json();
                setLimits(Array.isArray(limitRows) ? limitRows : []);
            }
            if (swRes.ok) setSecondWalletReport(await swRes.json());
            if (alsoRefreshCore && onRefreshData) await onRefreshData();
        } catch (e) {}
    }, [fetchWithAuth, onRefreshData]);

    useEffect(() => {
        refreshAnalyticalData(false);
        const interval = setInterval(() => refreshAnalyticalData(false), 8000);
        return () => clearInterval(interval);
    }, [refreshAnalyticalData]);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setIsLoadingSummary(true);
            try {
                const url = summaryDate ? `/api/admin/summary?${buildDateQuery(summaryDate)}` : '/api/admin/summary';
                const res = await fetchWithAuth(url);
                if (!cancelled && res.ok) setSummary(await res.json());
            } catch (e) {} finally {
                if (!cancelled) setIsLoadingSummary(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [summaryDate, fetchWithAuth]);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setIsLoadingSecondReport(true);
            try {
                const url = secondWalletDate ? `/api/admin/second-wallet/report?${buildDateQuery(secondWalletDate)}` : '/api/admin/second-wallet/report';
                const res = await fetchWithAuth(url);
                if (!cancelled && res.ok) setSecondWalletReport(await res.json());
            } catch (e) {} finally {
                if (!cancelled) setIsLoadingSecondReport(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [secondWalletDate, fetchWithAuth]);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setIsLoadingStakes(true);
            try {
                const url = buildStakeSummaryUrl(stakeDate, stakeGameId);
                const res = await fetchWithAuth(url);
                if (!cancelled && res.ok) setStakeSummary(await res.json());
            } catch (e) {} finally {
                if (!cancelled) setIsLoadingStakes(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [stakeDate, stakeGameId, buildStakeSummaryUrl, fetchWithAuth]);

    useEffect(() => {
        let cancelled = false;
        if (!betDateFilter) {
            setArchiveBets(null);
            setIsLoadingArchiveBets(false);
            return;
        }
        const load = async () => {
            setIsLoadingArchiveBets(true);
            try {
                const res = await fetchWithAuth(`/api/admin/bets?${buildDateQuery(betDateFilter)}`);
                const data = await res.json();
                if (!cancelled) {
                    setArchiveBets((data.bets || []).map((b: any) => ({ ...b, timestamp: new Date(b.timestamp) })));
                }
            } catch (e) {
                if (!cancelled) setArchiveBets([]);
            } finally {
                if (!cancelled) setIsLoadingArchiveBets(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [betDateFilter, fetchWithAuth]);

    useEffect(() => {
        setLedgerDate('');
        setArchiveAccountLedger(null);
        setIsLoadingAccountLedger(false);
    }, [viewingLedger?.id, viewingLedger?.type]);

    useEffect(() => {
        let cancelled = false;
        if (!viewingLedger || !ledgerDate) {
            setArchiveAccountLedger(null);
            setIsLoadingAccountLedger(false);
            return;
        }
        const load = async () => {
            setIsLoadingAccountLedger(true);
            try {
                const q = buildDateQuery(ledgerDate);
                const accountType = viewingLedger.type || 'dealer';
                const url = accountType === 'admin'
                    ? `/api/admin/ledger?${q}`
                    : `/api/admin/accounts/${encodeURIComponent(accountType)}/${encodeURIComponent(viewingLedger.id)}/ledger?${q}`;
                const res = await fetchWithAuth(url);
                const data = await res.json();
                if (!cancelled) {
                    setArchiveAccountLedger((data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) })));
                }
            } catch (e) {
                if (!cancelled) setArchiveAccountLedger([]);
            } finally {
                if (!cancelled) setIsLoadingAccountLedger(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [viewingLedger, ledgerDate, fetchWithAuth]);

    useEffect(() => {
        let cancelled = false;
        if (!adminLedgerDate) {
            setArchiveAdminLedger(null);
            setIsLoadingAdminLedger(false);
            return;
        }
        const load = async () => {
            setIsLoadingAdminLedger(true);
            try {
                const res = await fetchWithAuth(`/api/admin/ledger?${buildDateQuery(adminLedgerDate)}`);
                const data = await res.json();
                if (!cancelled) {
                    setArchiveAdminLedger((data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) })));
                }
            } catch (e) {
                if (!cancelled) setArchiveAdminLedger([]);
            } finally {
                if (!cancelled) setIsLoadingAdminLedger(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [adminLedgerDate, fetchWithAuth]);

    useEffect(() => {
        let cancelled = false;
        if (!monitorDate) {
            setMonitorArchiveData(null);
            setIsLoadingMonitor(false);
            return;
        }
        const load = async () => {
            setIsLoadingMonitor(true);
            try {
                const q = buildDateQuery(monitorDate);
                const [sumRes, swRes, betsRes, ledgerRes] = await Promise.all([
                    fetchWithAuth(`/api/admin/summary?${q}`),
                    fetchWithAuth(`/api/admin/second-wallet/report?${q}`),
                    fetchWithAuth(`/api/admin/bets?${q}`),
                    fetchWithAuth(`/api/admin/ledger?${q}`)
                ]);
                const [sumData, swData, betsData, ledgerData] = await Promise.all([
                    sumRes.ok ? sumRes.json() : null,
                    swRes.ok ? swRes.json() : null,
                    betsRes.ok ? betsRes.json() : { bets: [] },
                    ledgerRes.ok ? ledgerRes.json() : { entries: [] }
                ]);
                if (!cancelled) {
                    setMonitorArchiveData({
                        summary: sumData,
                        secondWalletReport: swData,
                        bets: (betsData?.bets || []).map((b: any) => ({ ...b, timestamp: new Date(b.timestamp) })),
                        adminLedger: (ledgerData?.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) }))
                    });
                }
            } catch (e) {
                if (!cancelled) setMonitorArchiveData({ summary: null, secondWalletReport: null, bets: [], adminLedger: [] });
            } finally {
                if (!cancelled) setIsLoadingMonitor(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [monitorDate, fetchWithAuth]);

    const handleRunAutoDraw = async (game: Game) => {
        if (!runAutoDraw) return;
        setRunningAutoDrawId(game.id);
        setMarketNotice(null);
        try {
            const result = await runAutoDraw(game.id);
            const s = result?.settlement;
            const audit = result?.audit;
            if (s) {
                if (s.status === 'NO_RESULT_REFUNDED') {
                    setMarketNotice({
                        type: 'success',
                        message: `${game.name} closed with NO RESULT (0/${audit?.totalCandidatesCount || 100} numbers solvent within Second Wallet / 90% pool). 100% of stakes (PKR ${Number(s.refundedAmount || s.totalCollection || 0).toLocaleString()}) refunded to clients. Proof: ${audit?.proofHash?.slice(0, 12) || 'LOCKED'}...`
                    });
                } else {
                    setMarketNotice({
                        type: 'success',
                        message: `${game.name} auto-drawn (#${s.winningNumber}) via CSPRNG (Fair pool: ${audit?.eligibleCandidatesCount ?? '-'}/${audit?.solventCandidatesCount ?? audit?.eligibleCandidatesCount ?? '-'} solvent, ${audit?.maxEligibleClients ?? s.winnersCount} client(s)) | Gross PKR ${Number(s.totalCollection).toLocaleString()} | Dealer PKR ${Number(s.dealerCommission ?? 0).toLocaleString()} | Net PKR ${Number(s.netCollection ?? s.totalCollection).toLocaleString()} | 10% Profit PKR ${Number(s.commissionAmount).toLocaleString()} | Paid PKR ${Number(s.totalPaidOut).toLocaleString()} to ${s.winnersCount} ticket(s). Proof: ${audit?.proofHash?.slice(0, 12) || 'LOCKED'}...`
                    });
                }
            } else {
                setMarketNotice({
                    type: 'success',
                    message: `${game.name} open digit auto-drawn via CSPRNG (#${result?.game?.winningNumber?.replace('_', '')}). Final settlement triggers automatically once AKC closes.`
                });
            }
            await refreshAnalyticalData();
        } catch (err: any) {
            setMarketNotice({ type: 'error', message: err.message || 'Automated draw failed.' });
        } finally {
            setRunningAutoDrawId(null);
        }
    };

    const handleVerifyAudit = async (audit: DrawAudit) => {
        setVerifyingAuditId(audit.id);
        try {
            const result = await verifyDrawAuditProof(audit);
            setAuditVerificationMap(prev => ({ ...prev, [audit.id]: result }));
        } catch (err: any) {
            setMarketNotice({ type: 'error', message: err.message || 'Audit verification failed.' });
        } finally {
            setVerifyingAuditId(null);
        }
    };

    const handleCloseMarket = async (game: Game) => {
        if (!closeMarket) return;
        setMarketNotice(null);
        try {
            await closeMarket(game.id);
            setMarketNotice({ type: 'success', message: `${game.name} closed for betting. Ready for result verification.` });
            await refreshAnalyticalData();
        } catch (err: any) {
            setMarketNotice({ type: 'error', message: err.message || 'Could not close market.' });
        }
    };

    const handleReopenMarket = async (game: Game) => {
        if (!reopenMarket) return;
        setMarketNotice(null);
        try {
            await reopenMarket(game.id);
            setMarketNotice({ type: 'success', message: `${game.name} reopened for the current cycle.` });
            await refreshAnalyticalData();
        } catch (err: any) {
            setMarketNotice({ type: 'error', message: err.message || 'Could not reopen market.' });
        }
    };

    const handleToggleVisibility = async (gameId: string) => {
        if (toggleGameVisibility) {
            try {
                await toggleGameVisibility(gameId);
                await refreshAnalyticalData(true);
            } catch (err: any) {
                setMarketNotice({ type: 'error', message: err?.message || 'Failed to update visibility.' });
            }
        }
    };

    const handleApprovePayouts = async (game: Game) => {
        if (!approvePayouts) return;
        setMarketNotice(null);
        try {
            await approvePayouts(game.id);
            setMarketNotice({ type: 'success', message: `${game.name} settlement finalized and payouts credited.` });
            await refreshAnalyticalData(true);
        } catch (err: any) {
            setMarketNotice({ type: 'error', message: err?.message || 'Failed to finalize settlement.' });
        }
    };

    const handleSaveLimit = async (limit: Partial<NumberLimit>) => {
        await fetchWithAuth('/api/admin/limits', { method: 'POST', body: JSON.stringify(limit) });
        await refreshAnalyticalData(false);
        setIsLimitModalOpen(false);
    };

    const handleDeleteLimit = async (id: number) => {
        try {
            await fetchWithAuth(`/api/admin/limits/${id}`, { method: 'DELETE' });
            await refreshAnalyticalData(false);
        } catch (err: any) {
            setMarketNotice({ type: 'error', message: err?.message || 'Could not remove limit.' });
        }
    };

    const handleSecondWalletTransfer = async (e: React.FormEvent) => {
        e.preventDefault();
        const amt = parseFloat(transferAmount);
        if (!amt || isNaN(amt) || amt <= 0) {
            setTransferStatus({ type: 'error', message: 'Enter a valid amount greater than 0.' });
            return;
        }
        setIsTransferring(true);
        setTransferStatus(null);
        try {
            await fetchWithAuth('/api/admin/game-wallet/transfer', {
                method: 'POST',
                body: JSON.stringify({ amount: amt })
            });
            setTransferAmount('');
            setTransferStatus({ type: 'success', message: `Transferred PKR ${amt.toLocaleString()} from Game Collection Wallet to Main Admin Wallet.` });
            await refreshAnalyticalData(true);
        } catch (err: any) {
            setTransferStatus({ type: 'error', message: err.message || 'Transfer failed.' });
        } finally {
            setIsTransferring(false);
        }
    };

    const handleCommissionWalletTransfer = async (e: React.FormEvent) => {
        e.preventDefault();
        const amt = parseFloat(commissionTransferAmount);
        if (!amt || isNaN(amt) || amt <= 0) {
            setCommissionTransferStatus({ type: 'error', message: 'Enter a valid amount greater than 0.' });
            return;
        }
        setIsTransferringCommission(true);
        setCommissionTransferStatus(null);
        try {
            await fetchWithAuth('/api/admin/commission-wallet/transfer', {
                method: 'POST',
                body: JSON.stringify({ amount: amt })
            });
            setCommissionTransferAmount('');
            setCommissionTransferStatus({ type: 'success', message: `Transferred PKR ${amt.toLocaleString()} from Commission Wallet to Main Admin Wallet.` });
            await refreshAnalyticalData(true);
        } catch (err: any) {
            setCommissionTransferStatus({ type: 'error', message: err.message || 'Transfer failed.' });
        } finally {
            setIsTransferringCommission(false);
        }
    };

    const filteredBets = useMemo(() => {
        const source = betDateFilter ? (archiveBets || []) : (bets || []);
        return [...source].reverse().filter(b => {
            const user = users.find((u: User) => u.id === b.userId);
            const dealer = dealers.find((d: Dealer) => d.id === b.dealerId);
            const game = games.find((g: Game) => g.id === b.gameId);
            const search = betSearch.toLowerCase();
            return !search ||
                user?.name.toLowerCase().includes(search) ||
                dealer?.name.toLowerCase().includes(search) ||
                game?.name.toLowerCase().includes(search) ||
                b.userId.toLowerCase().includes(search) ||
                b.numbers.some((n: string) => n.includes(search));
        });
    }, [bets, archiveBets, users, dealers, games, betSearch, betDateFilter]);

    const filteredSecondTransactions = useMemo(() => {
        const list = secondWalletReport?.transactions || [];
        return list.filter((tx: SecondWalletTransaction) => {
            const matchType = txTypeFilter === 'ALL' || tx.txType === txTypeFilter;
            const matchGame = reportGameFilter === 'ALL' || tx.gameName === reportGameFilter;
            return matchType && matchGame;
        });
    }, [secondWalletReport, txTypeFilter, reportGameFilter]);

    const filteredSettlements = useMemo(() => {
        const list = secondWalletReport?.settlements || [];
        return list.filter((s: GameSettlement) => reportGameFilter === 'ALL' || s.gameName === reportGameFilter);
    }, [secondWalletReport, reportGameFilter]);

    const filteredPayoutRecords = useMemo(() => {
        const list = secondWalletReport?.payoutRecords || [];
        return list.filter((p: PayoutRecord) => reportGameFilter === 'ALL' || p.gameName === reportGameFilter);
    }, [secondWalletReport, reportGameFilter]);

    const filteredRewardRecords = useMemo(() => {
        const q = rewardSearch.trim().toLowerCase();
        return filteredPayoutRecords.filter((p: PayoutRecord) => {
            if (!q) return true;
            const matchedText = Array.isArray(p.matchedNumbers) ? p.matchedNumbers.join(' ').toLowerCase() : '';
            return (
                (p.userName || '').toLowerCase().includes(q) ||
                (p.userId || '').toLowerCase().includes(q) ||
                (p.gameName || '').toLowerCase().includes(q) ||
                (p.winningNumber || '').toLowerCase().includes(q) ||
                matchedText.includes(q)
            );
        });
    }, [filteredPayoutRecords, rewardSearch]);

    const rewardWinnersByUser = useMemo(() => {
        const map = new Map<string, { userId: string; userName: string; ticketsCount: number; totalStake: number; totalReward: number; games: Set<string> }>();
        filteredRewardRecords.forEach((p: PayoutRecord) => {
            const key = String(p.userId || '').toLowerCase();
            const existing = map.get(key) || {
                userId: p.userId,
                userName: p.userName || p.userId,
                ticketsCount: 0,
                totalStake: 0,
                totalReward: 0,
                games: new Set<string>()
            };
            existing.ticketsCount += 1;
            existing.totalStake = Math.round((existing.totalStake + (Number(p.winningStake) || 0)) * 100) / 100;
            existing.totalReward = Math.round((existing.totalReward + (Number(p.payoutAmount) || 0)) * 100) / 100;
            if (p.gameName) existing.games.add(p.gameName);
            map.set(key, existing);
        });
        return Array.from(map.values())
            .map(row => ({ ...row, gamesList: Array.from(row.games) }))
            .sort((a, b) => b.totalReward - a.totalReward);
    }, [filteredRewardRecords]);

    const filteredDrawAudits = useMemo(() => {
        const list = secondWalletReport?.drawAudits || [];
        return list.filter((a: DrawAudit) => reportGameFilter === 'ALL' || a.gameName === reportGameFilter);
    }, [secondWalletReport, reportGameFilter]);

    const classifyAdminLedgerEntry = useCallback((entry: LedgerEntry) => {
        const desc = String(entry.description || '');
        const lower = desc.toLowerCase();
        const matchedDealer = (dealers || []).find((d: Dealer) => {
            const idLower = String(d.id || '').toLowerCase();
            const nameLower = String(d.name || '').toLowerCase();
            return (
                lower.includes(`(${idLower})`) ||
                lower.endsWith(`: ${idLower}`) ||
                lower.includes(`: ${idLower} `) ||
                (nameLower && lower.includes(`: ${nameLower}`))
            );
        }) || null;

        let category: 'TOPUP' | 'WITHDRAWAL' | 'COMMISSION' | 'COMMISSION_REVERSAL' | 'SECOND_WALLET' | 'OTHER' = 'OTHER';
        let categoryLabel = 'Ledger Entry';
        if (lower.startsWith('top-up:')) {
            category = 'TOPUP';
            categoryLabel = 'Top-Up to Dealer';
        } else if (lower.startsWith('withdrawal:')) {
            category = 'WITHDRAWAL';
            categoryLabel = 'Dealer Withdrawal';
        } else if (lower.includes('no-result dealer commission reversal')) {
            category = 'COMMISSION_REVERSAL';
            categoryLabel = 'Comm Reversal';
        } else if (lower.startsWith('dealer commission')) {
            category = 'COMMISSION';
            categoryLabel = 'Dealer Commission';
        } else if (lower.includes('game collection wallet')) {
            category = 'SECOND_WALLET';
            categoryLabel = 'Game Wallet Transfer';
        } else if (lower.includes('commission wallet')) {
            category = 'SECOND_WALLET';
            categoryLabel = 'Comm Wallet Transfer';
        } else if (lower.includes('second wallet')) {
            category = 'SECOND_WALLET';
            categoryLabel = '2nd Wallet Transfer';
        }

        const isDealerTx = category === 'TOPUP' || category === 'WITHDRAWAL' || category === 'COMMISSION' || category === 'COMMISSION_REVERSAL' || !!matchedDealer;
        return { category, categoryLabel, matchedDealer, isDealerTx };
    }, [dealers]);

    const adminDealerLedgerRows = useMemo(() => {
        const rawSource: LedgerEntry[] = adminLedgerDate ? (archiveAdminLedger || []) : (admin?.ledger || []);
        const q = adminLedgerSearch.trim().toLowerCase();
        return [...rawSource]
            .reverse()
            .map(entry => ({ entry, ...classifyAdminLedgerEntry(entry) }))
            .filter(item => {
                if (adminLedgerType === 'ALL_DEALER' && !item.isDealerTx) return false;
                if (adminLedgerType === 'TOPUP' && item.category !== 'TOPUP') return false;
                if (adminLedgerType === 'WITHDRAWAL' && item.category !== 'WITHDRAWAL') return false;
                if (adminLedgerType === 'COMMISSION' && item.category !== 'COMMISSION' && item.category !== 'COMMISSION_REVERSAL') return false;
                if (adminLedgerDealerId !== 'ALL') {
                    const targetIdLower = adminLedgerDealerId.toLowerCase();
                    const matchesId = item.matchedDealer
                        ? item.matchedDealer.id.toLowerCase() === targetIdLower
                        : String(item.entry.description || '').toLowerCase().includes(targetIdLower);
                    if (!matchesId) return false;
                }
                if (q) {
                    const text = `${item.entry.description} ${item.categoryLabel} ${item.matchedDealer?.name || ''} ${item.matchedDealer?.id || ''}`.toLowerCase();
                    if (!text.includes(q)) return false;
                }
                return true;
            });
    }, [adminLedgerDate, archiveAdminLedger, admin?.ledger, adminLedgerType, adminLedgerDealerId, adminLedgerSearch, classifyAdminLedgerEntry]);

    const adminDealerLedgerTotals = useMemo(() => {
        const rawSource: LedgerEntry[] = adminLedgerDate ? (archiveAdminLedger || []) : (admin?.ledger || []);
        let topups = 0;
        let withdrawals = 0;
        let commissions = 0;
        let reversals = 0;
        rawSource.forEach(entry => {
            const { category, matchedDealer } = classifyAdminLedgerEntry(entry);
            if (adminLedgerDealerId !== 'ALL') {
                const targetIdLower = adminLedgerDealerId.toLowerCase();
                const matchesId = matchedDealer
                    ? matchedDealer.id.toLowerCase() === targetIdLower
                    : String(entry.description || '').toLowerCase().includes(targetIdLower);
                if (!matchesId) return;
            }
            if (category === 'TOPUP') topups += Number(entry.debit) || 0;
            else if (category === 'WITHDRAWAL') withdrawals += Number(entry.credit) || 0;
            else if (category === 'COMMISSION') commissions += Number(entry.debit) || 0;
            else if (category === 'COMMISSION_REVERSAL') reversals += Number(entry.credit) || 0;
        });
        const netComm = Math.round((commissions - reversals) * 100) / 100;
        const netOutflow = Math.round((topups + netComm - withdrawals) * 100) / 100;
        return {
            topups: Math.round(topups * 100) / 100,
            withdrawals: Math.round(withdrawals * 100) / 100,
            commissions: netComm,
            netOutflow
        };
    }, [adminLedgerDate, archiveAdminLedger, admin?.ledger, adminLedgerDealerId, classifyAdminLedgerEntry]);

    const tabs = [
        { id: 'dashboard', label: 'Financials', icon: Icons.chartBar },
        { id: 'secondWallet', label: 'Wallets', icon: Icons.wallet },
        { id: 'games', label: 'Markets', icon: Icons.gamepad },
        { id: 'dealers', label: 'Dealers', icon: Icons.userGroup },
        { id: 'adminDealerLedger', label: 'Admin-Dealer Ledger', icon: Icons.bookOpen },
        { id: 'monitor', label: 'Monitor', icon: Icons.eye },
        { id: 'users', label: 'Users', icon: Icons.user },
        { id: 'rewards', label: 'Rewards', icon: Icons.star },
        { id: 'live', label: 'Bet Search', icon: Icons.search },
        { id: 'stakes', label: 'Number Summary', icon: Icons.clipboardList },
        { id: 'limits', label: 'Limits', icon: Icons.eyeOff },
    ];

    const mainAdminWalletBalance = summary?.totals?.mainWalletBalance ?? secondWalletReport?.mainWalletBalance ?? admin?.wallet ?? 0;
    const secondWalletBalance = summary?.totals?.secondWallet ?? secondWalletReport?.secondWalletBalance ?? admin?.secondWallet ?? 0;
    const commissionWalletBalance = summary?.totals?.commissionWallet ?? secondWalletReport?.commissionWalletBalance ?? admin?.commissionWallet ?? 0;
    const reservedUnsettledPool = summary?.totals?.reservedUnsettledPool ?? secondWalletReport?.reservedUnsettledPool ?? admin?.reservedUnsettledPool ?? 0;
    const transferableBalance = summary?.totals?.transferableBalance ?? secondWalletReport?.transferableBalance ?? admin?.transferableSecondWallet ?? 0;
    const totalCollectionToday = summary?.totals?.totalStake ?? summary?.totals?.totalPlayedAmount ?? admin?.totalCollectionToday ?? 0;
    const totalDealerCommissionToday = summary?.totals?.totalDealerCommissions ?? summary?.totals?.totalDealerProfit ?? 0;
    const netRemainingCollectionToday = summary?.totals?.totalNetCollection ?? Math.max(0, Math.round((totalCollectionToday - totalDealerCommissionToday) * 100) / 100);
    const totalWinnerPoolToday = summary?.totals?.totalWinnerPool ?? 0;
    const totalUnclaimedPoolToday = summary?.totals?.totalUnclaimedPool ?? summary?.totals?.totalSavedToSecret ?? 0;
    const totalCarryoverUsedToday = summary?.totals?.totalCarryoverUsed ?? 0;
    const netRetainedToday = summary?.totals?.netRetained ?? summary?.totals?.netProfit ?? 0;
    const totalGameWalletTransferred = summary?.totals?.totalGameWalletTransferred ?? secondWalletReport?.totals?.totalGameWalletTransferred ?? 0;
    const totalCommissionTransferred = summary?.totals?.totalCommissionTransferred ?? secondWalletReport?.totals?.totalCommissionTransferred ?? 0;

    return (
        <div className="p-4 sm:p-8 max-w-7xl mx-auto min-h-screen">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-10 gap-6">
                <div className="shrink-0">
                    <h2 className="text-3xl sm:text-5xl font-black text-red-500 uppercase russo tracking-tighter whitespace-nowrap">ADMIN <span className="text-white">NEXUS</span></h2>
                    <p className="text-slate-500 text-[10px] font-bold uppercase tracking-[0.4em] mt-2">Central Command Terminal</p>
                </div>
                <div className="bg-slate-900/60 p-1.5 rounded-2xl flex items-center gap-1 border border-white/5 overflow-x-auto no-scrollbar max-w-full">
                    {tabs.map(tab => (
                        <button 
                            key={tab.id} 
                            type="button"
                            onClick={() => setActiveTab(tab.id)} 
                            className={`shrink-0 whitespace-nowrap flex items-center gap-2 py-3 px-4 sm:px-5 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all ${activeTab === tab.id ? 'bg-red-600 text-white shadow-xl shadow-red-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
                        >
                            {tab.icon} <span>{tab.label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {activeTab === 'dashboard' && summary && (
                <div className="animate-fade-in space-y-8">
                    <div className="bg-slate-900/60 border border-white/5 rounded-2xl px-3 py-2.5 sm:p-4 space-y-2">
                        <div className="flex flex-nowrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className={`px-2.5 sm:px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0 ${
                                    summaryDate
                                        ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                }`}>
                                    {summaryDate ? `Archive: ${summaryDate}` : 'Current Daily Cycle'}
                                </span>
                                {isLoadingSummary && (
                                    <span className="hidden sm:inline text-[10px] font-mono text-amber-400 animate-pulse">Loading summary...</span>
                                )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <input
                                    type="date"
                                    max={getTodayDateString()}
                                    value={summaryDate}
                                    onChange={e => setSummaryDate(e.target.value)}
                                    className="w-[132px] sm:w-auto bg-slate-950 border border-white/10 rounded-xl px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs text-white focus:outline-none focus:border-red-500/50"
                                    aria-label="Filter financial summary by date"
                                />
                                {summaryDate && (
                                    <button
                                        type="button"
                                        onClick={() => setSummaryDate('')}
                                        className="hidden sm:inline-flex px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Current Cycle
                                    </button>
                                )}
                            </div>
                        </div>
                        {(isLoadingSummary || summaryDate) && (
                            <div className="flex sm:hidden items-center justify-between gap-2 pt-1">
                                {isLoadingSummary ? (
                                    <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading summary...</span>
                                ) : <span />}
                                {summaryDate && (
                                    <button
                                        type="button"
                                        onClick={() => setSummaryDate('')}
                                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Current Cycle
                                    </button>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                        <StatCard title="Gross Collection" value={`PKR ${totalCollectionToday.toLocaleString()}`} color="text-white" icon={Icons.chartBar} />
                        <StatCard title="Winner Payouts (90% Net)" value={`PKR ${(summary.totals.totalPayouts || 0).toLocaleString()}`} color="text-emerald-500" icon={Icons.checkCircle} />
                        <StatCard title="Admin Profit (10% Net)" value={`PKR ${(summary.totals.totalCommissions || 0).toLocaleString()}`} color="text-amber-500" icon={Icons.userGroup} />
                        <StatCard title="Net Retained" value={`PKR ${netRetainedToday.toLocaleString()}`} color="text-red-500" icon={Icons.wallet} />
                    </div>

                    {/* THREE SEPARATED WALLETS: MAIN ADMIN, GAME COLLECTION, COMMISSION */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                        {/* 1. MAIN ADMIN WALLET */}
                        <div className="bg-slate-900/60 rounded-[2rem] border border-white/10 p-5 sm:p-6 flex flex-col justify-between gap-5">
                            <div className="space-y-4">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">Main Admin Wallet</p>
                                        <p className="text-xs text-slate-500 mt-0.5">Actual available operating balance</p>
                                    </div>
                                    <span className="text-slate-400">{Icons.wallet}</span>
                                </div>
                                <p className="text-2xl sm:text-3xl font-black russo text-white tracking-tighter tabular-nums">
                                    PKR {Number(mainAdminWalletBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </p>
                                <div className="border-t border-white/5 pt-3 space-y-2 font-mono text-xs tabular-nums">
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Available Balance</span>
                                        <strong className="text-white">PKR {Number(mainAdminWalletBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>From Game Wallet</span>
                                        <strong className="text-sky-400">+PKR {Number(totalGameWalletTransferred).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>From Comm Wallet</span>
                                        <strong className="text-amber-400">+PKR {Number(totalCommissionTransferred).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/5">
                                <button
                                    type="button"
                                    onClick={() => setViewingLedger({ id: admin?.id || 'Guru', name: admin?.name || 'Main Admin', type: 'admin', ledger: admin?.ledger || [] })}
                                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-950/80 border border-white/10 hover:border-white/30 text-white text-[10px] font-black uppercase tracking-widest transition-all"
                                >
                                    Main Ledger History
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('adminDealerLedger')}
                                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-950/80 border border-white/10 hover:border-white/30 text-slate-300 text-[10px] font-black uppercase tracking-widest transition-all"
                                >
                                    Dealer Flows
                                </button>
                            </div>
                        </div>

                        {/* 2. GAME COLLECTION WALLET */}
                        <div className="bg-slate-900/60 rounded-[2rem] border border-sky-500/20 p-5 sm:p-6 flex flex-col justify-between gap-5">
                            <div className="space-y-4">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <p className="text-[10px] font-black text-sky-400 uppercase tracking-[0.2em]">Game Collection Wallet</p>
                                        <p className="text-xs text-slate-400 mt-0.5">Net after dealer comm, payouts &amp; reserves</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setShowSecondBalance(prev => !prev)}
                                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-950/70 border border-white/10 text-slate-400 hover:text-sky-400 transition-colors"
                                        title={showSecondBalance ? 'Hide Balance' : 'Show Balance'}
                                    >
                                        {showSecondBalance ? Icons.eyeOff : Icons.eye}
                                    </button>
                                </div>
                                <p className="text-2xl sm:text-3xl font-black russo text-sky-400 tracking-tighter tabular-nums">
                                    {showSecondBalance
                                        ? `PKR ${secondWalletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                        : 'PKR ••••••'}
                                </p>
                                <div className="border-t border-white/5 pt-3 space-y-2 font-mono text-xs tabular-nums">
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Gross / Dealer Comm</span>
                                        <strong className="text-white">
                                            {totalCollectionToday.toLocaleString()} <span className="text-rose-400">(-{totalDealerCommissionToday.toLocaleString()})</span>
                                        </strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Remaining Pool (Net)</span>
                                        <strong className="text-white">PKR {netRemainingCollectionToday.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Winner Pool (90% Settled)</span>
                                        <strong className="text-sky-300">PKR {totalWinnerPoolToday.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Winner Payouts</span>
                                        <strong className="text-emerald-400">PKR {(summary.totals.totalPayouts || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Unclaimed Winner Pool</span>
                                        <strong className="text-purple-300">PKR {totalUnclaimedPoolToday.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    {totalCarryoverUsedToday > 0 && (
                                        <div className="flex items-center justify-between text-slate-400">
                                            <span>Carryover Used (Sep.)</span>
                                            <strong className="text-amber-300">PKR {totalCarryoverUsedToday.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                    )}
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Reserved (Open Games)</span>
                                        <strong className="text-sky-300">PKR {reservedUnsettledPool.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Transferred to Main</span>
                                        <strong className="text-slate-200">PKR {Number(totalGameWalletTransferred).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400 pt-1 border-t border-white/5">
                                        <span>Transferable Balance</span>
                                        <strong className="text-emerald-300">PKR {transferableBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                </div>
                            </div>
                            <div className="space-y-2.5 pt-2 border-t border-white/5">
                                <form onSubmit={handleSecondWalletTransfer} className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        placeholder="Amount PKR..."
                                        value={transferAmount}
                                        onChange={e => setTransferAmount(e.target.value)}
                                        className="min-w-0 flex-1 bg-slate-950/80 border border-white/10 rounded-xl px-3 py-2.5 min-h-[44px] text-xs text-white font-mono focus:outline-none focus:border-sky-500/50"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setTransferAmount(String(transferableBalance))}
                                        className="min-h-[44px] px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-black uppercase tracking-widest transition-colors shrink-0"
                                    >
                                        Max
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isTransferring || transferableBalance <= 0}
                                        className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap shrink-0"
                                    >
                                        {isTransferring ? 'Moving...' : 'To Main'}
                                    </button>
                                </form>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setIsSecondLedgerOpen(true)}
                                        className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-slate-950/80 border border-sky-500/30 hover:border-sky-400 text-sky-400 text-[10px] font-black uppercase tracking-widest transition-all"
                                    >
                                        Game Ledger
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setActiveTab('secondWallet'); setSecondReportSubTab('collections'); }}
                                        className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-950/80 border border-white/10 hover:border-white/30 text-slate-300 text-[10px] font-black uppercase tracking-widest transition-all"
                                    >
                                        Reports
                                    </button>
                                </div>
                                {transferStatus && (
                                    <p className={`text-xs font-bold ${transferStatus.type === 'success' ? 'text-emerald-400' : 'text-red-400'}`}>
                                        {transferStatus.message}
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* 3. COMMISSION WALLET */}
                        <div className="bg-slate-900/60 rounded-[2rem] border border-amber-500/20 p-5 sm:p-6 flex flex-col justify-between gap-5">
                            <div className="space-y-4">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <p className="text-[10px] font-black text-amber-400 uppercase tracking-[0.2em]">Commission Wallet</p>
                                        <p className="text-xs text-slate-400 mt-0.5">10% Admin profit on remaining pool</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setShowCommissionBalance(prev => !prev)}
                                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-950/70 border border-white/10 text-slate-400 hover:text-amber-400 transition-colors"
                                        title={showCommissionBalance ? 'Hide Balance' : 'Show Balance'}
                                    >
                                        {showCommissionBalance ? Icons.eyeOff : Icons.eye}
                                    </button>
                                </div>
                                <p className="text-2xl sm:text-3xl font-black russo text-amber-400 tracking-tighter tabular-nums">
                                    {showCommissionBalance
                                        ? `PKR ${commissionWalletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                        : 'PKR ••••••'}
                                </p>
                                <div className="border-t border-white/5 pt-3 space-y-2 font-mono text-xs tabular-nums">
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Available Commission</span>
                                        <strong className="text-amber-400">PKR {commissionWalletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Cycle 10% Profit (Net)</span>
                                        <strong className="text-white">PKR {(summary.totals.totalCommissions || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="flex items-center justify-between text-slate-400">
                                        <span>Transferred to Main</span>
                                        <strong className="text-emerald-400">PKR {Number(totalCommissionTransferred).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                </div>
                            </div>
                            <div className="space-y-2.5 pt-2 border-t border-white/5">
                                <form onSubmit={handleCommissionWalletTransfer} className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        placeholder="Amount PKR..."
                                        value={commissionTransferAmount}
                                        onChange={e => setCommissionTransferAmount(e.target.value)}
                                        className="min-w-0 flex-1 bg-slate-950/80 border border-white/10 rounded-xl px-3 py-2.5 min-h-[44px] text-xs text-white font-mono focus:outline-none focus:border-amber-500/50"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setCommissionTransferAmount(String(commissionWalletBalance))}
                                        className="min-h-[44px] px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-black uppercase tracking-widest transition-colors shrink-0"
                                    >
                                        Max
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isTransferringCommission || commissionWalletBalance <= 0}
                                        className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap shrink-0"
                                    >
                                        {isTransferringCommission ? 'Moving...' : 'To Main'}
                                    </button>
                                </form>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setIsCommissionLedgerOpen(true)}
                                        className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-slate-950/80 border border-amber-500/30 hover:border-amber-400 text-amber-400 text-[10px] font-black uppercase tracking-widest transition-all"
                                    >
                                        Commission Ledger
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setActiveTab('secondWallet'); setSecondReportSubTab('commissions'); }}
                                        className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-950/80 border border-white/10 hover:border-white/30 text-slate-300 text-[10px] font-black uppercase tracking-widest transition-all"
                                    >
                                        Reports
                                    </button>
                                </div>
                                {commissionTransferStatus && (
                                    <p className={`text-xs font-bold ${commissionTransferStatus.type === 'success' ? 'text-emerald-400' : 'text-red-400'}`}>
                                        {commissionTransferStatus.message}
                                    </p>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="bg-slate-900/40 rounded-[2rem] sm:rounded-[2.5rem] border border-white/5 overflow-hidden">
                        <div className="p-5 sm:p-8 border-b border-white/5">
                            <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">
                                {summaryDate ? `Market Performance (${summaryDate})` : 'Global Market Performance (Current Cycle)'}
                            </h3>
                        </div>
                        {/* Mobile full-detail view */}
                        <div className="md:hidden divide-y divide-white/5">
                            {summary.games.map((g: any) => {
                                const gUnclaimed = g.unclaimedWinnerPool ?? g.savedToSecret ?? 0;
                                const gRetained = g.netRetained ?? g.netProfit ?? 0;
                                const gCarryover = g.carryoverUsed ?? 0;
                                return (
                                    <div key={g.gameName} className="p-4 space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-sm font-black text-white uppercase tracking-widest">{g.gameName}</span>
                                            <span className="bg-slate-950 px-3 py-1 rounded-lg border border-white/10 text-amber-500 russo text-xs">{g.winningNumber}</span>
                                        </div>
                                        <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                                            <div className="bg-slate-950/60 rounded-xl p-2.5 border border-white/5">
                                                <span className="block text-[9px] text-slate-500 uppercase">Gross</span>
                                                <span className="text-white font-bold">{g.totalStake.toLocaleString()}</span>
                                            </div>
                                            <div className="bg-slate-950/60 rounded-xl p-2.5 border border-white/5">
                                                <span className="block text-[9px] text-slate-500 uppercase">Dealer Comm</span>
                                                <span className="text-rose-400 font-bold">{(g.dealerCommission || 0).toLocaleString()}</span>
                                            </div>
                                            <div className="bg-slate-950/60 rounded-xl p-2.5 border border-white/5">
                                                <span className="block text-[9px] text-slate-500 uppercase">Remaining</span>
                                                <span className="text-sky-300 font-bold">{(g.netCollection ?? Math.max(0, g.totalStake - (g.dealerCommission || 0))).toLocaleString()}</span>
                                            </div>
                                            <div className="bg-slate-950/60 rounded-xl p-2.5 border border-white/5">
                                                <span className="block text-[9px] text-slate-500 uppercase">10% Profit</span>
                                                <span className="text-amber-400 font-bold">{(g.totalCommissions || 0).toLocaleString()}</span>
                                            </div>
                                            <div className="bg-slate-950/60 rounded-xl p-2.5 border border-white/5">
                                                <span className="block text-[9px] text-slate-500 uppercase">Paid Out</span>
                                                <span className="text-emerald-400 font-bold">{g.totalPayouts.toLocaleString()}</span>
                                                {gCarryover > 0 && (
                                                    <span className="block text-[9px] text-amber-300 mt-0.5">+{gCarryover.toLocaleString()} carry</span>
                                                )}
                                            </div>
                                            <div className="bg-slate-950/60 rounded-xl p-2.5 border border-white/5">
                                                <span className="block text-[9px] text-slate-500 uppercase">Unclaimed</span>
                                                <span className="text-sky-400 font-bold">{gUnclaimed.toLocaleString()}</span>
                                            </div>
                                            <div className="col-span-3 bg-slate-950/60 rounded-xl p-2.5 border border-white/5 flex items-center justify-between">
                                                <span className="text-[9px] text-slate-500 uppercase">Net Retained</span>
                                                <span className="text-white font-black">{gRetained.toLocaleString()}</span>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                            {summary.games.length > 0 && (
                                <div className="p-4 bg-white/[0.03] space-y-2 font-mono text-[11px] tabular-nums">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black text-amber-400 uppercase tracking-widest">Cycle Net Total</span>
                                        <span className="text-white font-black">Retained: PKR {netRetainedToday.toLocaleString()}</span>
                                    </div>
                                    <div className="flex flex-wrap justify-between gap-2 text-slate-300">
                                        <span>90% Pool: <strong className="text-sky-300">{totalWinnerPoolToday.toLocaleString()}</strong></span>
                                        <span>Paid: <strong className="text-emerald-400">{(summary.totals.totalPayouts || 0).toLocaleString()}</strong></span>
                                        <span>Actual Unclaimed: <strong className="text-sky-400">{totalUnclaimedPoolToday.toLocaleString()}</strong></span>
                                        {totalCarryoverUsedToday > 0 && (
                                            <span>Carryover Used: <strong className="text-amber-300">{totalCarryoverUsedToday.toLocaleString()}</strong></span>
                                        )}
                                    </div>
                                </div>
                            )}
                            {summary.games.length === 0 && (
                                <div className="p-10 text-center text-xs font-mono text-slate-600 uppercase tracking-widest">
                                    {summaryDate ? `No settled markets recorded on ${summaryDate}` : 'No settled markets in the current cycle yet'}
                                </div>
                            )}
                        </div>
                        {/* Desktop table view */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full min-w-[900px] text-left">
                                <thead className="bg-white/5">
                                    <tr>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Market</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Result</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Gross</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Dealer Comm</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Remaining</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">10% Profit</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">90% Pool</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Paid Out</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Unclaimed</th>
                                        <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Retained</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                    {summary.games.map((g: any) => {
                                        const gUnclaimed = g.unclaimedWinnerPool ?? g.savedToSecret ?? 0;
                                        const gRetained = g.netRetained ?? g.netProfit ?? 0;
                                        const gCarryover = g.carryoverUsed ?? 0;
                                        const gWinnerPool = g.winnerPoolAmount ?? 0;
                                        return (
                                            <tr key={g.gameName} className="hover:bg-white/[0.02]">
                                                <td className="p-5 text-white font-black uppercase tracking-widest">{g.gameName}</td>
                                                <td className="p-5"><span className="bg-slate-950 px-3 py-1 rounded-lg border border-white/10 text-amber-500 russo">{g.winningNumber}</span></td>
                                                <td className="p-5 text-right">{g.totalStake.toLocaleString()}</td>
                                                <td className="p-5 text-right text-rose-400">{(g.dealerCommission || 0).toLocaleString()}</td>
                                                <td className="p-5 text-right text-sky-300">{(g.netCollection ?? Math.max(0, g.totalStake - (g.dealerCommission || 0))).toLocaleString()}</td>
                                                <td className="p-5 text-right text-amber-400">{(g.totalCommissions || 0).toLocaleString()}</td>
                                                <td className="p-5 text-right text-slate-300">{gWinnerPool.toLocaleString()}</td>
                                                <td className="p-5 text-right text-emerald-500">
                                                    {g.totalPayouts.toLocaleString()}
                                                    {gCarryover > 0 && (
                                                        <span className="block text-[9px] text-amber-300">+{gCarryover.toLocaleString()} carryover</span>
                                                    )}
                                                </td>
                                                <td className="p-5 text-right text-sky-400">{gUnclaimed.toLocaleString()}</td>
                                                <td className="p-5 text-right font-black text-white">{gRetained.toLocaleString()}</td>
                                            </tr>
                                        );
                                    })}
                                    {summary.games.length === 0 && (
                                        <tr><td colSpan={10} className="p-12 text-center text-slate-600 uppercase tracking-widest">{summaryDate ? `No settled markets recorded on ${summaryDate}` : 'No settled markets in the current cycle yet'}</td></tr>
                                    )}
                                </tbody>
                                {summary.games.length > 0 && (
                                    <tfoot className="bg-white/[0.04] border-t border-white/10 font-mono text-xs tabular-nums">
                                        <tr>
                                            <td className="p-5 font-black text-amber-400 uppercase tracking-widest" colSpan={2}>Cycle Total</td>
                                            <td className="p-5 text-right font-bold text-white">{totalCollectionToday.toLocaleString()}</td>
                                            <td className="p-5 text-right font-bold text-rose-400">{totalDealerCommissionToday.toLocaleString()}</td>
                                            <td className="p-5 text-right font-bold text-sky-300">{netRemainingCollectionToday.toLocaleString()}</td>
                                            <td className="p-5 text-right font-bold text-amber-400">{(summary.totals.totalCommissions || 0).toLocaleString()}</td>
                                            <td className="p-5 text-right font-bold text-slate-200">{totalWinnerPoolToday.toLocaleString()}</td>
                                            <td className="p-5 text-right font-bold text-emerald-400">
                                                {(summary.totals.totalPayouts || 0).toLocaleString()}
                                                {totalCarryoverUsedToday > 0 && (
                                                    <span className="block text-[9px] text-amber-300">{totalCarryoverUsedToday.toLocaleString()} carryover used</span>
                                                )}
                                            </td>
                                            <td className="p-5 text-right font-bold text-sky-400">{totalUnclaimedPoolToday.toLocaleString()}</td>
                                            <td className="p-5 text-right font-black text-white">{netRetainedToday.toLocaleString()}</td>
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'secondWallet' && (
                <div className="animate-fade-in space-y-8">
                    <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                        <div className="flex flex-wrap items-center gap-3">
                            <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                secondWalletDate
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            }`}>
                                {secondWalletDate ? `Archive: ${secondWalletDate}` : 'Current Daily Cycle'}
                            </span>
                            {isLoadingSecondReport && (
                                <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading date records...</span>
                            )}
                            {secondWalletReport?.allTimeTotals && (
                                <span className="text-[10px] font-mono text-slate-400">
                                    All-Time Settled: <strong className="text-white">PKR {secondWalletReport.allTimeTotals.totalCollected.toLocaleString()}</strong> · Profit: <strong className="text-amber-400">PKR {secondWalletReport.allTimeTotals.totalCommission.toLocaleString()}</strong> · Unclaimed: <strong className="text-sky-400">PKR {(secondWalletReport.allTimeTotals.totalUnclaimedPool ?? secondWalletReport.allTimeTotals.totalUnclaimedRetained).toLocaleString()}</strong> · Net Retained: <strong className="text-red-400">PKR {(secondWalletReport.allTimeTotals.netRetained ?? (secondWalletReport.allTimeTotals.totalCommission + secondWalletReport.allTimeTotals.totalUnclaimedRetained)).toLocaleString()}</strong>
                                </span>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <input
                                type="date"
                                max={getTodayDateString()}
                                value={secondWalletDate}
                                onChange={e => setSecondWalletDate(e.target.value)}
                                className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500/50"
                                aria-label="Filter second wallet records by date"
                            />
                            {secondWalletDate && (
                                <button
                                    type="button"
                                    onClick={() => setSecondWalletDate('')}
                                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                >
                                    Current Cycle
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                        <StatCard title="Game Collection Wallet" value={`PKR ${(secondWalletReport?.secondWalletBalance ?? secondWalletBalance).toLocaleString()}`} color="text-sky-400" icon={Icons.wallet} />
                        <StatCard title="Commission Wallet (10%)" value={`PKR ${(secondWalletReport?.commissionWalletBalance ?? commissionWalletBalance).toLocaleString()}`} color="text-amber-400" icon={Icons.star} />
                        <StatCard title={secondWalletDate ? `Net Retained (${secondWalletDate})` : "Cycle Net Retained"} value={`PKR ${(secondWalletReport?.totals.netRetained ?? 0).toLocaleString()}`} color="text-red-400" icon={Icons.chartBar} />
                        <StatCard title={secondWalletDate ? `Winner Payouts (${secondWalletDate})` : "Cycle Winner Payouts"} value={`PKR ${(secondWalletReport?.totals.totalPaidOut ?? 0).toLocaleString()}`} color="text-emerald-400" icon={Icons.checkCircle} />
                    </div>

                    {/* Two Independent Wallet Control Strips */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                        {/* Game Collection Wallet Controls */}
                        <div className="bg-slate-900/60 border border-sky-500/20 rounded-[2rem] p-5 sm:p-6 flex flex-col justify-between gap-4">
                            <div className="space-y-1.5">
                                <p className="text-[10px] font-black text-sky-400 uppercase tracking-widest">Game Collection Wallet Controls</p>
                                <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono text-slate-300 tabular-nums">
                                    <span>Reserved (Open): <strong className="text-sky-400">PKR {(secondWalletReport?.reservedUnsettledPool ?? reservedUnsettledPool).toLocaleString()}</strong></span>
                                    <span>Transferable: <strong className="text-emerald-400">PKR {(secondWalletReport?.transferableBalance ?? transferableBalance).toLocaleString()}</strong></span>
                                    <span>Winner Pool (90%): <strong className="text-white">PKR {(secondWalletReport?.totals.totalWinnerPool ?? 0).toLocaleString()}</strong></span>
                                    <span>Unclaimed Pool: <strong className="text-purple-400">PKR {(secondWalletReport?.totals.totalUnclaimedPool ?? secondWalletReport?.totals.totalUnclaimedRetained ?? 0).toLocaleString()}</strong></span>
                                    <span>Transferred to Main: <strong className="text-slate-200">PKR {(secondWalletReport?.totals.totalGameWalletTransferred ?? 0).toLocaleString()}</strong></span>
                                    {(secondWalletReport?.totals.totalCarryoverUsed ?? 0) > 0 && (
                                        <span>Carryover Used: <strong className="text-amber-300">PKR {(secondWalletReport?.totals.totalCarryoverUsed ?? 0).toLocaleString()}</strong></span>
                                    )}
                                    {(secondWalletReport?.totals.totalRefunded ?? 0) > 0 && (
                                        <span>Refunded: <strong className="text-sky-300">PKR {(secondWalletReport?.totals.totalRefunded ?? 0).toLocaleString()}</strong></span>
                                    )}
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2.5">
                                <form onSubmit={handleSecondWalletTransfer} className="flex flex-1 min-w-[240px] items-center gap-2">
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        placeholder="Transfer PKR..."
                                        value={transferAmount}
                                        onChange={e => setTransferAmount(e.target.value)}
                                        className="min-w-0 flex-1 bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 min-h-[44px] text-xs text-white font-mono focus:outline-none focus:border-sky-500/50"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setTransferAmount(String(secondWalletReport?.transferableBalance ?? transferableBalance))}
                                        className="min-h-[44px] px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Max
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isTransferring || (secondWalletReport?.transferableBalance ?? transferableBalance) <= 0}
                                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-[10px] font-black uppercase tracking-widest whitespace-nowrap"
                                    >
                                        {isTransferring ? 'Moving...' : 'Transfer to Main'}
                                    </button>
                                </form>
                                <button
                                    type="button"
                                    onClick={() => setIsSecondLedgerOpen(true)}
                                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-950 border border-white/10 hover:border-sky-400 text-sky-400 text-[10px] font-black uppercase tracking-widest"
                                >
                                    Quick Ledger Modal
                                </button>
                            </div>
                            {transferStatus && (
                                <p className={`text-xs font-bold ${transferStatus.type === 'success' ? 'text-emerald-400' : 'text-red-400'}`}>
                                    {transferStatus.message}
                                </p>
                            )}
                        </div>

                        {/* Commission Wallet Controls */}
                        <div className="bg-slate-900/60 border border-amber-500/20 rounded-[2rem] p-5 sm:p-6 flex flex-col justify-between gap-4">
                            <div className="space-y-1.5">
                                <p className="text-[10px] font-black text-amber-400 uppercase tracking-widest">Commission Wallet Controls (10%)</p>
                                <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono text-slate-300 tabular-nums">
                                    <span>Available Balance: <strong className="text-amber-400">PKR {(secondWalletReport?.commissionWalletBalance ?? commissionWalletBalance).toLocaleString()}</strong></span>
                                    <span>Cycle Earned: <strong className="text-white">PKR {(secondWalletReport?.totals.totalCommission ?? 0).toLocaleString()}</strong></span>
                                    <span>Transferred to Main: <strong className="text-emerald-400">PKR {(secondWalletReport?.totals.totalCommissionTransferred ?? 0).toLocaleString()}</strong></span>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2.5">
                                <form onSubmit={handleCommissionWalletTransfer} className="flex flex-1 min-w-[240px] items-center gap-2">
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        placeholder="Transfer PKR..."
                                        value={commissionTransferAmount}
                                        onChange={e => setCommissionTransferAmount(e.target.value)}
                                        className="min-w-0 flex-1 bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 min-h-[44px] text-xs text-white font-mono focus:outline-none focus:border-amber-500/50"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setCommissionTransferAmount(String(secondWalletReport?.commissionWalletBalance ?? commissionWalletBalance))}
                                        className="min-h-[44px] px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Max
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isTransferringCommission || commissionWalletBalance <= 0}
                                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-[10px] font-black uppercase tracking-widest whitespace-nowrap"
                                    >
                                        {isTransferringCommission ? 'Moving...' : 'Transfer to Main'}
                                    </button>
                                </form>
                                <button
                                    type="button"
                                    onClick={() => setIsCommissionLedgerOpen(true)}
                                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-950 border border-white/10 hover:border-amber-400 text-amber-400 text-[10px] font-black uppercase tracking-widest"
                                >
                                    Commission Ledger
                                </button>
                            </div>
                            {commissionTransferStatus && (
                                <p className={`text-xs font-bold ${commissionTransferStatus.type === 'success' ? 'text-emerald-400' : 'text-red-400'}`}>
                                    {commissionTransferStatus.message}
                                </p>
                            )}
                        </div>
                    </div>

                    {/* Report Sub-tabs & Filter */}
                    <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-4">
                        <div className="bg-slate-900/60 p-1.5 rounded-2xl flex items-center gap-1 border border-white/5 overflow-x-auto no-scrollbar">
                            {[
                                { id: 'collections', label: 'Collection Reports' },
                                { id: 'commissions', label: 'Commission Reports' },
                                { id: 'payouts', label: 'Rewards / Payouts' },
                                { id: 'transactions', label: 'Transaction History' },
                                { id: 'audits', label: 'Draw Audits' },
                            ].map(sub => (
                                <button
                                    key={sub.id}
                                    onClick={() => setSecondReportSubTab(sub.id as any)}
                                    className={`shrink-0 px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                                        secondReportSubTab === sub.id ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {sub.label}
                                </button>
                            ))}
                        </div>
                        <div className="flex items-center gap-2">
                            <select
                                value={reportGameFilter}
                                onChange={e => setReportGameFilter(e.target.value)}
                                className="bg-slate-900 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white font-bold uppercase tracking-wider focus:outline-none"
                            >
                                <option value="ALL">All Games</option>
                                {games.map((g: Game) => (
                                    <option key={g.id} value={g.name}>{g.name}</option>
                                ))}
                            </select>
                            {secondReportSubTab === 'transactions' && (
                                <select
                                    value={txTypeFilter}
                                    onChange={e => setTxTypeFilter(e.target.value)}
                                    className="bg-slate-900 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white font-bold uppercase tracking-wider focus:outline-none"
                                >
                                    <option value="ALL">All Types</option>
                                    <option value="COLLECTION">Collections</option>
                                    <option value="COMMISSION">10% Commission</option>
                                    <option value="WINNER_PAYOUT">Winner Payouts</option>
                                    <option value="UNCLAIMED_RETENTION">Unclaimed Retained</option>
                                    <option value="CARRYOVER_USED">Carryover Used (Info)</option>
                                    <option value="REFUND">No-Result Refunds</option>
                                    <option value="TRANSFER_TO_MAIN">Main Transfers</option>
                                </select>
                            )}
                        </div>
                    </div>

                    {/* 1. GAME-WISE COLLECTION REPORT */}
                    {secondReportSubTab === 'collections' && (
                        <div className="space-y-8">
                            {!secondWalletDate && (
                                <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                                    <div className="p-6 sm:p-8 border-b border-white/5 flex justify-between items-center">
                                        <h3 className="text-sm font-black text-white uppercase tracking-widest">Live Cycle — Game-Wise Collections</h3>
                                        <span className="text-[10px] font-mono text-slate-400">Net after dealer comm auto-synced to Game Wallet</span>
                                    </div>
                                    <div className="overflow-x-auto no-scrollbar">
                                        <table className="w-full text-left">
                                            <thead className="bg-white/5">
                                                <tr>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Draw</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Status</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Bets</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Gross</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Dealer Comm</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Remaining</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">10% Profit</th>
                                                    <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">90% Pool</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-white/5 font-mono text-xs">
                                                {(secondWalletReport?.activeGameCollections || [])
                                                    .filter(r => reportGameFilter === 'ALL' || r.gameName === reportGameFilter)
                                                    .map(row => (
                                                    <tr key={row.gameId} className="hover:bg-white/[0.02]">
                                                        <td className="p-5 text-white font-black uppercase tracking-widest">{row.gameName}</td>
                                                        <td className="p-5 text-slate-400">{formatTime12h(row.drawTime)}</td>
                                                        <td className="p-5">
                                                            {row.drawStatus === 'NO_RESULT_REFUNDED' ? (
                                                                <span className="px-2.5 py-1 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-400 text-[9px] font-black uppercase">NO RESULT · REFUNDED</span>
                                                            ) : row.payoutsApproved ? (
                                                                <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[9px] font-black uppercase">SETTLED #{row.winningNumber}</span>
                                                            ) : row.isMarketOpen ? (
                                                                <span className="px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[9px] font-black uppercase">OPEN</span>
                                                            ) : (
                                                                <span className="px-2.5 py-1 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-400 text-[9px] font-black uppercase">CLOSED</span>
                                                            )}
                                                        </td>
                                                        <td className="p-5 text-right text-slate-300">{row.betsCount}</td>
                                                        <td className="p-5 text-right text-white font-bold">PKR {row.totalCollection.toLocaleString()}</td>
                                                        <td className="p-5 text-right text-rose-400">PKR {(row.dealerCommission ?? 0).toLocaleString()}</td>
                                                        <td className="p-5 text-right text-sky-300">PKR {(row.netCollection ?? row.totalCollection).toLocaleString()}</td>
                                                        <td className="p-5 text-right text-amber-400">PKR {row.projectedCommission.toLocaleString()}</td>
                                                        <td className="p-5 text-right text-emerald-400">PKR {row.projectedWinnerPool.toLocaleString()}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}

                            <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                                <div className="p-6 sm:p-8 border-b border-white/5">
                                    <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest">
                                        {secondWalletDate ? `Settlement & Collection Records (${secondWalletDate})` : 'Current Cycle Settlement & Collection Records'}
                                    </h3>
                                </div>
                                <div className="overflow-x-auto no-scrollbar">
                                    <table className="w-full text-left">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Cycle</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Result</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Gross</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Dealer Comm</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Remaining</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">10% Profit</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">90% Pool</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Paid Out</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Unclaimed</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Net Retained</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Winners</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                            {filteredSettlements.map((s: GameSettlement) => {
                                                const sRetained = s.netRetained ?? Math.round(((Number(s.commissionAmount) || 0) + (Number(s.unclaimedRetained) || 0)) * 100) / 100;
                                                return (
                                                    <tr key={s.id} className="hover:bg-white/[0.02]">
                                                        <td className="p-5 text-slate-400">{s.cycleKey}</td>
                                                        <td className="p-5 text-white font-black uppercase">{s.gameName}</td>
                                                        <td className="p-5">
                                                            {s.status === 'NO_RESULT_REFUNDED' ? (
                                                                <span className="bg-sky-500/10 px-3 py-1 rounded-lg border border-sky-500/30 text-sky-400 font-black text-[10px]">REFUNDED</span>
                                                            ) : (
                                                                <span className="bg-slate-950 px-3 py-1 rounded-lg border border-white/10 text-amber-400 russo">{s.winningNumber}</span>
                                                            )}
                                                        </td>
                                                        <td className="p-5 text-right text-white">PKR {s.totalCollection.toLocaleString()}</td>
                                                        <td className="p-5 text-right text-rose-400">PKR {(s.dealerCommission ?? 0).toLocaleString()}</td>
                                                        <td className="p-5 text-right text-sky-300">PKR {(s.netCollection ?? Math.max(0, s.totalCollection - (s.dealerCommission ?? 0))).toLocaleString()}</td>
                                                        <td className="p-5 text-right text-amber-400">PKR {s.commissionAmount.toLocaleString()}</td>
                                                        <td className="p-5 text-right text-slate-300">PKR {(s.winnerPoolAmount ?? 0).toLocaleString()}</td>
                                                        <td className="p-5 text-right text-emerald-400">
                                                            {s.status === 'NO_RESULT_REFUNDED'
                                                                ? `Refunded PKR ${(s.refundedAmount ?? s.totalCollection).toLocaleString()}`
                                                                : (
                                                                    <span>
                                                                        PKR {s.totalPaidOut.toLocaleString()}
                                                                        {(s.carryoverUsed ?? 0) > 0 && (
                                                                            <span className="block text-[9px] text-amber-300">+PKR {(s.carryoverUsed ?? 0).toLocaleString()} carryover</span>
                                                                        )}
                                                                    </span>
                                                                )}
                                                        </td>
                                                        <td className="p-5 text-right text-sky-400">PKR {s.unclaimedRetained.toLocaleString()}</td>
                                                        <td className="p-5 text-right font-black text-white">PKR {sRetained.toLocaleString()}</td>
                                                        <td className="p-5 text-right text-slate-300">{s.winnersCount}</td>
                                                    </tr>
                                                );
                                            })}
                                            {filteredSettlements.length === 0 && (
                                                <tr><td colSpan={12} className="p-16 text-center text-slate-600 uppercase tracking-widest">No settled games recorded yet</td></tr>
                                            )}
                                        </tbody>
                                        {reportGameFilter === 'ALL' && filteredSettlements.length > 0 && secondWalletReport?.totals && (
                                            <tfoot className="bg-white/[0.04] border-t border-white/10 font-mono text-xs tabular-nums">
                                                <tr>
                                                    <td className="p-5 font-black text-amber-400 uppercase tracking-widest" colSpan={3}>Period Net Total</td>
                                                    <td className="p-5 text-right font-bold text-white">PKR {secondWalletReport.totals.totalCollected.toLocaleString()}</td>
                                                    <td className="p-5 text-right font-bold text-rose-400">PKR {(secondWalletReport.totals.totalDealerCommission ?? 0).toLocaleString()}</td>
                                                    <td className="p-5 text-right font-bold text-sky-300">PKR {(secondWalletReport.totals.totalNetCollection ?? 0).toLocaleString()}</td>
                                                    <td className="p-5 text-right font-bold text-amber-400">PKR {secondWalletReport.totals.totalCommission.toLocaleString()}</td>
                                                    <td className="p-5 text-right font-bold text-slate-200">PKR {(secondWalletReport.totals.totalWinnerPool ?? 0).toLocaleString()}</td>
                                                    <td className="p-5 text-right font-bold text-emerald-400">
                                                        PKR {secondWalletReport.totals.totalPaidOut.toLocaleString()}
                                                        {(secondWalletReport.totals.totalCarryoverUsed ?? 0) > 0 && (
                                                            <span className="block text-[9px] text-amber-300">{(secondWalletReport.totals.totalCarryoverUsed ?? 0).toLocaleString()} carryover used</span>
                                                        )}
                                                    </td>
                                                    <td className="p-5 text-right font-bold text-sky-400">PKR {(secondWalletReport.totals.totalUnclaimedPool ?? secondWalletReport.totals.totalUnclaimedRetained).toLocaleString()}</td>
                                                    <td className="p-5 text-right font-black text-white">PKR {(secondWalletReport.totals.netRetained ?? 0).toLocaleString()}</td>
                                                    <td className="p-5 text-right text-slate-300">{secondWalletReport.totals.payoutRecordsCount}</td>
                                                </tr>
                                            </tfoot>
                                        )}
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* 2. COMMISSION REPORT & COMMISSION WALLET HISTORY */}
                    {secondReportSubTab === 'commissions' && (
                        <div className="space-y-8">
                            <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                                <div className="p-6 sm:p-8 border-b border-white/5 flex flex-wrap justify-between items-center gap-3">
                                    <h3 className="text-sm font-black text-amber-400 uppercase tracking-widest">10% Admin Profit Report (Remaining Pool)</h3>
                                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                                        <span className="text-slate-300">Wallet Balance: <strong className="text-amber-400">PKR {commissionWalletBalance.toLocaleString()}</strong></span>
                                        <span className="text-amber-400 font-bold">
                                            Cycle Earned: PKR {filteredSettlements.reduce((sum, s) => sum + s.commissionAmount, 0).toLocaleString()}
                                        </span>
                                    </div>
                                </div>
                                <div className="overflow-x-auto no-scrollbar">
                                    <table className="w-full text-left">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Settled At</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Result #</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Remaining Pool</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Rate</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Admin Profit</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Verified By</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                            {filteredSettlements.map((s: GameSettlement) => (
                                                <tr key={s.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-5 text-slate-400 whitespace-nowrap">{new Date(s.settledAt).toLocaleString()}</td>
                                                    <td className="p-5 text-white font-black uppercase">{s.gameName}</td>
                                                    <td className="p-5 text-amber-400 font-bold">{s.winningNumber}</td>
                                                    <td className="p-5 text-right text-slate-300">PKR {(s.netCollection ?? Math.max(0, s.totalCollection - (s.dealerCommission ?? 0))).toLocaleString()}</td>
                                                    <td className="p-5 text-right text-slate-400">{Math.round(s.commissionRate * 100)}%</td>
                                                    <td className="p-5 text-right font-black text-amber-400">PKR {s.commissionAmount.toLocaleString()}</td>
                                                    <td className="p-5 text-slate-400 uppercase">{s.verifiedBy || 'Guru'}</td>
                                                </tr>
                                            ))}
                                            {filteredSettlements.length === 0 && (
                                                <tr><td colSpan={7} className="p-16 text-center text-slate-600 uppercase tracking-widest">No commission records yet</td></tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <div className="bg-slate-900/40 rounded-[2.5rem] border border-amber-500/20 overflow-hidden">
                                <div className="p-6 sm:p-8 border-b border-white/5 flex justify-between items-center gap-3">
                                    <h3 className="text-sm font-black text-white uppercase tracking-widest">Commission Wallet Transaction History</h3>
                                    <span className="text-xs font-mono text-amber-400 tabular-nums">
                                        {(secondWalletReport?.commissionTransactions || []).length} record(s)
                                    </span>
                                </div>
                                <div className="overflow-x-auto no-scrollbar">
                                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Timestamp</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Type</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Description</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Debit</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Credit</th>
                                                <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Balance</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                            {(secondWalletReport?.commissionTransactions || [])
                                                .filter((tx: CommissionWalletTransaction) => reportGameFilter === 'ALL' || !tx.gameName || tx.gameName === reportGameFilter)
                                                .map((tx: CommissionWalletTransaction) => (
                                                <tr key={tx.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-5 text-slate-400 whitespace-nowrap">{new Date(tx.timestamp).toLocaleString()}</td>
                                                    <td className="p-5 text-amber-400 font-bold uppercase">{tx.txType.replace(/_/g, ' ')}</td>
                                                    <td className="p-5 text-slate-300">{tx.description}</td>
                                                    <td className="p-5 text-right text-red-400">{tx.debit > 0 ? `-${Number(tx.debit).toFixed(2)}` : '-'}</td>
                                                    <td className="p-5 text-right text-emerald-400">{tx.credit > 0 ? `+${Number(tx.credit).toFixed(2)}` : '-'}</td>
                                                    <td className="p-5 text-right font-bold text-amber-400">PKR {Number(tx.balance).toFixed(2)}</td>
                                                </tr>
                                            ))}
                                            {(secondWalletReport?.commissionTransactions || []).length === 0 && (
                                                <tr><td colSpan={6} className="p-16 text-center text-slate-600 uppercase tracking-widest">No commission wallet transactions yet</td></tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* 3. PAYOUT RECORDS */}
                    {secondReportSubTab === 'payouts' && (
                        <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                            <div className="p-6 sm:p-8 border-b border-white/5 flex justify-between items-center">
                                <h3 className="text-sm font-black text-emerald-400 uppercase tracking-widest">Winner Payout Records (90% Pool Transfers)</h3>
                                <span className="text-xs font-mono text-emerald-400 font-bold">
                                    Total Paid: PKR {filteredPayoutRecords.reduce((sum, p) => sum + p.payoutAmount, 0).toLocaleString()}
                                </span>
                            </div>
                            <div className="overflow-x-auto no-scrollbar">
                                <table className="w-full text-left">
                                    <thead className="bg-white/5">
                                        <tr>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Settled At</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Client</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Type</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Matched #</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Winning Stake</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">90% Payout</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5 font-mono text-xs">
                                        {filteredPayoutRecords.map((p: PayoutRecord) => (
                                            <tr key={p.id} className="hover:bg-white/[0.02]">
                                                <td className="p-5 text-slate-400 whitespace-nowrap">{new Date(p.settledAt).toLocaleString()}</td>
                                                <td className="p-5 text-white font-black uppercase">{p.gameName} <span className="text-amber-400">#{p.winningNumber}</span></td>
                                                <td className="p-5">
                                                    <p className="text-white font-bold uppercase">{p.userName || p.userId}</p>
                                                    <p className="text-[10px] text-slate-500">{p.userId}</p>
                                                </td>
                                                <td className="p-5 text-sky-400">{p.subGameType}</td>
                                                <td className="p-5 text-slate-300">{Array.isArray(p.matchedNumbers) ? p.matchedNumbers.join(', ') : ''}</td>
                                                <td className="p-5 text-right text-slate-300">PKR {p.winningStake.toLocaleString()}</td>
                                                <td className="p-5 text-right font-black text-emerald-400">PKR {p.payoutAmount.toLocaleString()}</td>
                                            </tr>
                                        ))}
                                        {filteredPayoutRecords.length === 0 && (
                                            <tr><td colSpan={7} className="p-16 text-center text-slate-600 uppercase tracking-widest">No winner payouts recorded yet</td></tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    {/* 4. COMPLETE GAME COLLECTION WALLET TRANSACTION HISTORY */}
                    {secondReportSubTab === 'transactions' && (
                        <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                            <div className="p-6 sm:p-8 border-b border-white/5 space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="text-sm font-black text-white uppercase tracking-widest">Game Collection Wallet Transaction History</h3>
                                    {secondWalletReport?.walletLedgers?.gameCollection && (
                                        <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                            secondWalletReport.walletLedgers.gameCollection.reconciled
                                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                                : 'bg-red-500/10 text-red-400 border-red-500/20'
                                        }`}>
                                            {secondWalletReport.walletLedgers.gameCollection.reconciled ? 'Ledger Reconciled' : 'Check Ledger'}
                                        </span>
                                    )}
                                </div>
                                {secondWalletReport?.walletLedgers?.gameCollection && (() => {
                                    const gwl = secondWalletReport.walletLedgers.gameCollection;
                                    return (
                                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 font-mono text-[11px] tabular-nums">
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">Opening Bal</span>
                                                <strong className="text-slate-200">PKR {gwl.openingBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">Credits (+)</span>
                                                <strong className="text-emerald-400">+{gwl.totalCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">Debits (−)</span>
                                                <strong className="text-red-400">−{gwl.totalDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">Payouts</span>
                                                <strong className="text-emerald-300">−{(gwl.totalPayouts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">10% to Comm</span>
                                                <strong className="text-amber-400">−{(gwl.totalCommissionDebits ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">Refunds (Net)</span>
                                                <strong className="text-cyan-300">−{(gwl.totalRefundDebits ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-white/5 rounded-xl p-3">
                                                <span className="block text-[9px] text-slate-500 uppercase">Carryover (Info)</span>
                                                <strong className="text-amber-300">{(gwl.totalCarryoverUsed ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                            <div className="bg-slate-950/70 border border-sky-500/20 rounded-xl p-3">
                                                <span className="block text-[9px] text-sky-400 uppercase">Closing Bal</span>
                                                <strong className="text-sky-300">PKR {gwl.closingBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                            <div className="overflow-x-auto no-scrollbar">
                                <table className="w-full text-left font-mono text-[11px]">
                                    <thead className="bg-white/5">
                                        <tr>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Timestamp</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Type</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Description</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Debit</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Credit</th>
                                            <th className="p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Balance</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5">
                                        {filteredSecondTransactions.map((tx: SecondWalletTransaction) => (
                                            <tr key={tx.id} className="hover:bg-white/[0.02]">
                                                <td className="p-5 text-slate-400 whitespace-nowrap">{new Date(tx.timestamp).toLocaleString()}</td>
                                                <td className="p-5">
                                                    <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase ${
                                                        tx.txType === 'COLLECTION' ? 'bg-sky-500/10 text-sky-400 border border-sky-500/20' :
                                                        tx.txType === 'COMMISSION' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                                                        tx.txType === 'WINNER_PAYOUT' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                                                        tx.txType === 'UNCLAIMED_RETENTION' ? 'bg-purple-500/10 text-purple-400 border border-purple-500/20' :
                                                        tx.txType === 'CARRYOVER_USED' ? 'bg-amber-500/10 text-amber-300 border border-amber-500/20' :
                                                        tx.txType === 'REFUND' ? 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/20' :
                                                        'bg-red-500/10 text-red-400 border border-red-500/20'
                                                    }`}>
                                                        {tx.txType.replace(/_/g, ' ')}
                                                    </span>
                                                </td>
                                                <td className="p-5 text-white font-bold uppercase">{tx.gameName || '-'}</td>
                                                <td className="p-5 text-slate-300">{tx.description}</td>
                                                <td className="p-5 text-right text-red-400">{tx.debit > 0 ? `-${Number(tx.debit).toFixed(2)}` : '-'}</td>
                                                <td className="p-5 text-right text-emerald-400">{tx.credit > 0 ? `+${Number(tx.credit).toFixed(2)}` : '-'}</td>
                                                <td className="p-5 text-right font-bold text-amber-400">PKR {Number(tx.balance).toFixed(2)}</td>
                                            </tr>
                                        ))}
                                        {filteredSecondTransactions.length === 0 && (
                                            <tr><td colSpan={7} className="p-16 text-center text-slate-600 uppercase tracking-widest">No transactions recorded yet</td></tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                    {/* 5. CRYPTOGRAPHIC DRAW AUDITS */}
                    {secondReportSubTab === 'audits' && (
                        <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                            <div className="p-6 sm:p-8 border-b border-white/5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                                <div>
                                    <h3 className="text-sm font-black text-emerald-400 uppercase tracking-widest">Automated CSPRNG Draw Audits</h3>
                                    <p className="text-[10px] font-mono text-slate-400 mt-1">Independent number generation proofs with SHA-256 bets digest &amp; tamper verification</p>
                                </div>
                                <span className="text-xs font-mono text-slate-400">{filteredDrawAudits.length} audit record(s)</span>
                            </div>
                            <div className="p-6 space-y-4">
                                {filteredDrawAudits.map((audit: DrawAudit) => {
                                    const ver = auditVerificationMap[audit.id];
                                    const isNoResultRefund = audit.drawStage === 'NO_RESULT_REFUND' || audit.policyOutcome === 'NO_RESULT_REFUNDED';
                                    return (
                                        <div key={audit.id} className="bg-slate-950/60 border border-white/10 rounded-2xl p-5 space-y-3">
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                                <div className="flex flex-wrap items-center gap-3">
                                                    <span className="text-base font-black text-white russo uppercase">{audit.gameName}</span>
                                                    <span className={`px-3 py-1 rounded-lg font-black russo text-base border ${
                                                        isNoResultRefund
                                                            ? 'bg-sky-500/10 border-sky-500/30 text-sky-400'
                                                            : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                                                    }`}>
                                                        {isNoResultRefund ? 'NO RESULT' : `#${audit.winningNumber}`}
                                                    </span>
                                                    <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                                                        isNoResultRefund
                                                            ? 'bg-sky-500/10 border-sky-500/20 text-sky-400'
                                                            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                                                    }`}>
                                                        {audit.drawStage} · {audit.generationMode}
                                                    </span>
                                                    <span className="text-[10px] font-mono text-slate-500">
                                                        {audit.cycleKey} · {new Date(audit.generatedAt).toLocaleString()}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    {ver && (
                                                        <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase border ${
                                                            ver.verified
                                                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                                                                : 'bg-red-500/15 border-red-500/30 text-red-400'
                                                        }`}>
                                                            {ver.verified ? `SHA-256 Verified (${ver.source})` : 'Hash Mismatch'}
                                                        </span>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleVerifyAudit(audit)}
                                                        disabled={verifyingAuditId === audit.id}
                                                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-[10px] font-black uppercase tracking-widest"
                                                    >
                                                        {verifyingAuditId === audit.id ? 'Verifying...' : 'Verify SHA-256'}
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[10px] font-mono bg-slate-900/60 p-3 rounded-xl border border-white/5">
                                                <div><span className="text-slate-500 block">Bets / Gross</span><strong className="text-white">{audit.participatingBetsCount} · PKR {audit.totalCollection.toLocaleString()}</strong></div>
                                                <div><span className="text-slate-500 block">Remaining Pool</span><strong className="text-sky-300">PKR {(audit.netCollection ?? Math.max(0, audit.totalCollection - (audit.dealerCommission || 0))).toLocaleString()}</strong></div>
                                                <div><span className="text-slate-500 block">10% Profit</span><strong className="text-amber-400">PKR {audit.commissionAmount.toLocaleString()}</strong></div>
                                                <div><span className="text-slate-500 block">90% Pool</span><strong className="text-sky-400">PKR {audit.winnerPoolAmount.toLocaleString()}</strong></div>
                                                <div><span className="text-slate-500 block">{isNoResultRefund ? 'Refunded' : 'Paid Out'}</span><strong className={isNoResultRefund ? 'text-sky-400' : 'text-emerald-400'}>PKR {(isNoResultRefund ? audit.totalCollection : audit.totalPaidOut).toLocaleString()}</strong></div>
                                                <div><span className="text-slate-500 block">Winners</span><strong className="text-white">{audit.winnersCount}</strong></div>
                                            </div>
                                            {audit.candidateDigest && (
                                                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono bg-slate-900/40 p-3 rounded-xl border border-white/5">
                                                    <div><span className="text-slate-500 block">2nd Wallet Bal</span><strong className="text-amber-300">PKR {(audit.secondWalletBalance ?? 0).toLocaleString()}</strong></div>
                                                    <div><span className="text-slate-500 block">Available Pool (90% + Carryover)</span><strong className="text-sky-300">PKR {(audit.availablePayoutPool ?? 0).toLocaleString()}</strong></div>
                                                    <div><span className="text-slate-500 block">Solvent Numbers</span><strong className="text-sky-300">{audit.solventCandidatesCount ?? audit.eligibleCandidatesCount ?? 0} / {audit.totalCandidatesCount ?? 0}</strong></div>
                                                    <div><span className="text-slate-500 block">Max-Winner Fair Pool</span><strong className="text-emerald-300">{audit.eligibleCandidatesCount ?? 0} ({audit.maxEligibleClients ?? 0} clients)</strong></div>
                                                    <div><span className="text-slate-500 block">Selected Req Payout</span><strong className="text-white">PKR {(audit.selectedRequiredPayout ?? 0).toLocaleString()}</strong></div>
                                                </div>
                                            )}
                                            <div className={`grid grid-cols-1 ${audit.candidateDigest ? 'md:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'} gap-2 text-[10px] font-mono`}>
                                                <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5">
                                                    <span className="text-[8px] text-slate-500 uppercase block">Draw Seed</span>
                                                    <span className="text-slate-300 break-all">{audit.drawSeed}</span>
                                                </div>
                                                <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5">
                                                    <span className="text-[8px] text-slate-500 uppercase block">Bets Digest</span>
                                                    <span className="text-slate-300 break-all">{audit.betsDigest}</span>
                                                </div>
                                                {audit.candidateDigest && (
                                                    <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5">
                                                        <span className="text-[8px] text-slate-500 uppercase block">Solvency Digest</span>
                                                        <span className="text-sky-300 break-all">{audit.candidateDigest}</span>
                                                    </div>
                                                )}
                                                <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5">
                                                    <span className="text-[8px] text-slate-500 uppercase block">Proof Hash</span>
                                                    <span className="text-emerald-400 break-all">{audit.proofHash}</span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                                {filteredDrawAudits.length === 0 && (
                                    <div className="py-16 text-center text-slate-600 uppercase tracking-widest text-xs font-mono">No draw audit proofs recorded yet</div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {activeTab === 'live' && (
                <div className="animate-fade-in space-y-6">
                    <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                        <div className="flex items-center gap-3">
                            <h3 className="text-xl font-black text-white russo uppercase tracking-tighter">Betting Search</h3>
                            <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                betDateFilter
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            }`}>
                                {betDateFilter ? `Archive: ${betDateFilter}` : 'Current Daily Cycle'}
                            </span>
                        </div>
                        <div className="flex-1 flex flex-wrap gap-2 w-full">
                            <input 
                                type="text" 
                                placeholder="Search by user, dealer, game, or number..." 
                                value={betSearch}
                                onChange={e => setBetSearch(e.target.value)}
                                className="flex-1 min-w-[200px] bg-slate-900 border border-white/10 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-red-500/50"
                            />
                            <input 
                                type="date" 
                                max={getTodayDateString()}
                                value={betDateFilter}
                                onChange={e => setBetDateFilter(e.target.value)}
                                className="bg-slate-900 border border-white/10 rounded-xl p-3 text-xs text-white focus:outline-none"
                                aria-label="Filter bets by date"
                            />
                            {betDateFilter && (
                                <button
                                    type="button"
                                    onClick={() => setBetDateFilter('')}
                                    className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                >
                                    Current Cycle
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                        <div className="overflow-x-auto no-scrollbar">
                            <table className="w-full text-left">
                                <thead className="bg-white/5">
                                    <tr>
                                        <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Time</th>
                                        <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">User/Node</th>
                                        <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Dealer</th>
                                        <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Market</th>
                                        <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Nums</th>
                                        <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest text-right">Stake</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5 font-mono text-[10px]">
                                    {isLoadingArchiveBets ? (
                                        <tr><td colSpan={6} className="p-20 text-center text-sky-400 font-bold uppercase tracking-widest animate-pulse">Loading bets for {betDateFilter}...</td></tr>
                                    ) : filteredBets.length === 0 ? (
                                        <tr><td colSpan={6} className="p-20 text-center text-slate-600 font-bold uppercase tracking-widest">{betDateFilter ? `No bets recorded on ${betDateFilter}` : 'No matching bets in current cycle'}</td></tr>
                                    ) : filteredBets.slice(0, 200).map((bet: Bet) => (
                                        <tr key={bet.id} className="hover:bg-white/[0.02] transition-colors">
                                            <td className="p-6 text-slate-500 whitespace-nowrap">{new Date(bet.timestamp).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
                                            <td className="p-6">
                                                <p className="font-bold text-white uppercase">{(users as User[]).find((u: User) => u.id === bet.userId)?.name || bet.userId}</p>
                                                <p className="opacity-50">{bet.userId}</p>
                                            </td>
                                            <td className="p-6 text-slate-400">{(dealers as Dealer[]).find((d: Dealer) => d.id === bet.dealerId)?.name || bet.dealerId}</td>
                                            <td className="p-6 text-sky-400 font-black">{(games as Game[]).find((g: Game) => g.id === bet.gameId)?.name}</td>
                                            <td className="p-6 text-slate-300 min-w-[180px] max-w-md break-words whitespace-normal leading-relaxed">{bet.numbers.join(', ')}</td>
                                            <td className="p-6 text-right font-black text-white">PKR {bet.totalAmount.toLocaleString()}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'monitor' && (() => {
                const mSummary = monitorDate ? monitorArchiveData?.summary : summary;
                const mSw = monitorDate ? monitorArchiveData?.secondWalletReport : secondWalletReport;
                const mBets: Bet[] = monitorDate ? (monitorArchiveData?.bets || []) : (bets || []);
                const mLedger: LedgerEntry[] = monitorDate ? (monitorArchiveData?.adminLedger || []) : (admin?.ledger || []);
                const q = monitorSearch.trim().toLowerCase();

                const usersMap = new Map<string, User>((users as User[] || []).map((u: User) => [String(u.id).toLowerCase(), u]));
                const dealersMap = new Map<string, Dealer>((dealers as Dealer[] || []).map((d: Dealer) => [String(d.id).toLowerCase(), d]));
                const gamesMap = new Map<string, Game>((games as Game[] || []).map((g: Game) => [g.id, g]));

                const allPayoutRecords: PayoutRecord[] = mSw?.payoutRecords || [];
                const payoutByBetId = new Map<string, PayoutRecord>(allPayoutRecords.map(p => [p.betId, p]));

                const filteredMonitorPayouts = allPayoutRecords.filter(p => {
                    if (monitorGameFilter !== 'ALL' && p.gameName !== monitorGameFilter) return false;
                    if (!q) return true;
                    const u = usersMap.get(String(p.userId || '').toLowerCase());
                    const d = u ? dealersMap.get(String(u.dealerId || '').toLowerCase()) : null;
                    const matched = Array.isArray(p.matchedNumbers) ? p.matchedNumbers.join(' ') : '';
                    return (
                        (p.userName || '').toLowerCase().includes(q) ||
                        (p.userId || '').toLowerCase().includes(q) ||
                        (d?.name || '').toLowerCase().includes(q) ||
                        (p.gameName || '').toLowerCase().includes(q) ||
                        (p.winningNumber || '').toLowerCase().includes(q) ||
                        matched.toLowerCase().includes(q)
                    );
                });

                const winnerSummaryMap = new Map<string, {
                    userId: string;
                    userName: string;
                    dealerName: string;
                    games: Set<string>;
                    matchedNumbers: Set<string>;
                    ticketsCount: number;
                    winningStake: number;
                    totalPrize: number;
                }>();
                filteredMonitorPayouts.forEach(p => {
                    const uKey = String(p.userId || '').toLowerCase();
                    const u = usersMap.get(uKey);
                    const d = u ? dealersMap.get(String(u.dealerId || '').toLowerCase()) : null;
                    const prev = winnerSummaryMap.get(uKey) || {
                        userId: p.userId,
                        userName: p.userName || u?.name || p.userId,
                        dealerName: d?.name || u?.dealerId || '—',
                        games: new Set<string>(),
                        matchedNumbers: new Set<string>(),
                        ticketsCount: 0,
                        winningStake: 0,
                        totalPrize: 0
                    };
                    prev.ticketsCount += 1;
                    prev.winningStake = Math.round((prev.winningStake + (Number(p.winningStake) || 0)) * 100) / 100;
                    prev.totalPrize = Math.round((prev.totalPrize + (Number(p.payoutAmount) || 0)) * 100) / 100;
                    if (p.gameName) prev.games.add(p.gameName);
                    if (Array.isArray(p.matchedNumbers)) p.matchedNumbers.forEach(n => prev.matchedNumbers.add(n));
                    winnerSummaryMap.set(uKey, prev);
                });
                const monitorWinnerRows = Array.from(winnerSummaryMap.values())
                    .map(r => ({ ...r, gamesList: Array.from(r.games), matchedList: Array.from(r.matchedNumbers) }))
                    .sort((a, b) => b.totalPrize - a.totalPrize);

                const filteredMonitorBets = [...mBets].reverse().filter(b => {
                    const g = gamesMap.get(b.gameId);
                    if (monitorGameFilter !== 'ALL' && g?.name !== monitorGameFilter) return false;
                    if (!q) return true;
                    const u = usersMap.get(String(b.userId || '').toLowerCase());
                    const d = dealersMap.get(String(b.dealerId || '').toLowerCase());
                    return (
                        (u?.name || '').toLowerCase().includes(q) ||
                        (b.userId || '').toLowerCase().includes(q) ||
                        (d?.name || '').toLowerCase().includes(q) ||
                        (b.dealerId || '').toLowerCase().includes(q) ||
                        (g?.name || '').toLowerCase().includes(q) ||
                        (b.numbers || []).some(n => n.toLowerCase().includes(q))
                    );
                });

                const dealerLedgerActivity = [...mLedger]
                    .reverse()
                    .map(entry => ({ entry, ...classifyAdminLedgerEntry(entry) }))
                    .filter(item => {
                        if (!item.isDealerTx) return false;
                        if (!q) return true;
                        const text = `${item.entry.description} ${item.matchedDealer?.name || ''} ${item.matchedDealer?.id || ''}`.toLowerCase();
                        return text.includes(q);
                    });

                const dealerStatsRows = (dealers as Dealer[] || []).map((d: Dealer) => {
                    const dIdLower = String(d.id).toLowerCase();
                    const dBets = mBets.filter(b => {
                        if (String(b.dealerId || '').toLowerCase() !== dIdLower) return false;
                        if (monitorGameFilter !== 'ALL') {
                            const g = gamesMap.get(b.gameId);
                            if (g?.name !== monitorGameFilter) return false;
                        }
                        return true;
                    });
                    const stake = Math.round(dBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
                    const dComm = Math.round(dBets.reduce((s, b) => s + (Number(b.dealerCommission) || 0), 0) * 100) / 100;
                    const dWon = filteredMonitorPayouts
                        .filter(p => usersMap.get(String(p.userId || '').toLowerCase())?.dealerId?.toLowerCase() === dIdLower)
                        .reduce((s, p) => s + (Number(p.payoutAmount) || 0), 0);
                    return { dealer: d, betsCount: dBets.length, stake, dComm, dWon: Math.round(dWon * 100) / 100 };
                }).filter(row => {
                    if (!q) return true;
                    return row.dealer.name.toLowerCase().includes(q) || row.dealer.id.toLowerCase().includes(q);
                });

                const summaryGamesMap = new Map<string, any>((mSummary?.games || []).map((g: any) => [String(g.gameName || '').toUpperCase(), g]));
                const monitorMarkets = (games as Game[] || [])
                    .filter((g: Game) => monitorGameFilter === 'ALL' || g.name === monitorGameFilter)
                    .filter((g: Game) => !q || g.name.toLowerCase().includes(q) || (g.winningNumber || '').toLowerCase().includes(q))
                    .map((g: Game) => {
                        const s = summaryGamesMap.get(String(g.name || '').toUpperCase());
                        const gameBets = mBets.filter(b => b.gameId === g.id);
                        const collection = s?.totalStake ?? Math.round(gameBets.reduce((sum, b) => sum + (Number(b.totalAmount) || 0), 0) * 100) / 100;
                        const dealerComm = s?.dealerCommission ?? Math.round(gameBets.reduce((sum, b) => sum + (Number(b.dealerCommission) || 0), 0) * 100) / 100;
                        const netCollection = s?.netCollection ?? Math.max(0, Math.round((collection - dealerComm) * 100) / 100);
                        const comm = s?.totalCommissions ?? 0;
                        const winnerPool = s?.winnerPoolAmount ?? 0;
                        const payouts = s?.totalPayouts ?? 0;
                        const unclaimed = s?.unclaimedWinnerPool ?? s?.savedToSecret ?? 0;
                        const carryoverUsed = s?.carryoverUsed ?? 0;
                        const retained = s?.netRetained ?? s?.netProfit ?? 0;
                        const winnersCount = s?.winnersCount ?? allPayoutRecords.filter(p => p.gameId === g.id || p.gameName === g.name).length;
                        return {
                            game: g,
                            betsCount: gameBets.length,
                            collection,
                            dealerComm,
                            netCollection,
                            comm,
                            winnerPool,
                            payouts,
                            unclaimed,
                            carryoverUsed,
                            retained,
                            winnersCount,
                            result: s?.winningNumber || g.winningNumber || (g.drawStatus === 'NO_RESULT_REFUNDED' ? 'REFUNDED' : 'PENDING')
                        };
                    });

                const totalPrizeWon = Math.round(filteredMonitorPayouts.reduce((s, p) => s + (Number(p.payoutAmount) || 0), 0) * 100) / 100;
                const totalCollectionMonitor = mSummary?.totals?.totalStake ?? mSummary?.totals?.totalPlayedAmount ?? Math.round(mBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
                const totalHouseComm = mSummary?.totals?.totalCommissions ?? mSw?.totals?.totalCommission ?? 0;
                const totalNetRetainedMonitor = mSummary?.totals?.netRetained ?? mSummary?.totals?.netProfit ?? mSw?.totals?.netRetained ?? 0;
                const totalUnclaimedMonitor = mSummary?.totals?.totalUnclaimedPool ?? mSummary?.totals?.totalSavedToSecret ?? mSw?.totals?.totalUnclaimedPool ?? 0;
                const totalCarryoverUsedMonitor = mSummary?.totals?.totalCarryoverUsed ?? mSw?.totals?.totalCarryoverUsed ?? 0;

                return (
                    <div className="animate-fade-in space-y-6">
                        <div className="bg-slate-900/60 border border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                            <div className="flex flex-wrap items-center gap-3">
                                <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                    monitorDate
                                        ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                }`}>
                                    {monitorDate ? `Archive Monitor: ${monitorDate}` : 'Live Command Monitor'}
                                </span>
                                <span className="text-[11px] font-mono text-slate-400">
                                    All markets, winners, bets, and dealer flows on one screen
                                </span>
                                {isLoadingMonitor && (
                                    <span className="text-[10px] font-mono text-amber-400 animate-pulse">Syncing monitor data...</span>
                                )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 scale-75">{Icons.search}</span>
                                    <input
                                        type="text"
                                        placeholder="Search winner, dealer, #..."
                                        value={monitorSearch}
                                        onChange={e => setMonitorSearch(e.target.value)}
                                        className="bg-slate-950 border border-white/10 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-red-500/50"
                                    />
                                </div>
                                <select
                                    value={monitorGameFilter}
                                    onChange={e => setMonitorGameFilter(e.target.value)}
                                    className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none focus:border-red-500/50"
                                    aria-label="Filter monitor by market"
                                >
                                    <option value="ALL">All Markets</option>
                                    {games.map((g: Game) => (
                                        <option key={g.id} value={g.name}>{g.name}</option>
                                    ))}
                                </select>
                                <input
                                    type="date"
                                    max={getTodayDateString()}
                                    value={monitorDate}
                                    onChange={e => setMonitorDate(e.target.value)}
                                    className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500/50"
                                    aria-label="Filter monitor by date"
                                />
                                {(monitorDate || monitorGameFilter !== 'ALL' || monitorSearch) && (
                                    <button
                                        type="button"
                                        onClick={() => { setMonitorDate(''); setMonitorGameFilter('ALL'); setMonitorSearch(''); }}
                                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Reset
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                            <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-4">
                                <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Total Collection</p>
                                <p className="text-lg sm:text-xl font-black russo text-white tabular-nums">PKR {totalCollectionMonitor.toLocaleString()}</p>
                                <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">{mBets.length} tickets</p>
                            </div>
                            <div className="bg-slate-900/60 border border-emerald-500/20 rounded-2xl p-4">
                                <p className="text-[9px] font-black text-emerald-500 uppercase tracking-widest mb-1">Total Prizes Won</p>
                                <p className="text-lg sm:text-xl font-black russo text-emerald-400 tabular-nums">PKR {totalPrizeWon.toLocaleString()}</p>
                                <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">{monitorWinnerRows.length} user(s) · {filteredMonitorPayouts.length} win(s)</p>
                            </div>
                            <div className="bg-slate-900/60 border border-amber-500/20 rounded-2xl p-4">
                                <p className="text-[9px] font-black text-amber-400 uppercase tracking-widest mb-1">Commission Wallet</p>
                                <p className="text-lg sm:text-xl font-black russo text-amber-400 tabular-nums">PKR {Number(mSw?.commissionWalletBalance ?? commissionWalletBalance).toLocaleString()}</p>
                                <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">Cycle 10%: PKR {Number(totalHouseComm || 0).toLocaleString()}</p>
                            </div>
                            <div className="bg-slate-900/60 border border-sky-500/20 rounded-2xl p-4">
                                <p className="text-[9px] font-black text-sky-400 uppercase tracking-widest mb-1">Game Wallet Pool</p>
                                <p className="text-lg sm:text-xl font-black russo text-sky-400 tabular-nums">PKR {Number(mSw?.secondWalletBalance ?? secondWalletBalance).toLocaleString()}</p>
                                <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">Transferable: PKR {Number(mSw?.transferableBalance ?? transferableBalance).toLocaleString()}</p>
                            </div>
                            <div className="bg-slate-900/60 border border-red-500/20 rounded-2xl p-4">
                                <p className="text-[9px] font-black text-red-400 uppercase tracking-widest mb-1">Net Retained</p>
                                <p className="text-lg sm:text-xl font-black russo text-red-400 tabular-nums">PKR {Number(totalNetRetainedMonitor).toLocaleString()}</p>
                                <p className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
                                    Unclaimed: PKR {Number(totalUnclaimedMonitor).toLocaleString()}
                                    {totalCarryoverUsedMonitor > 0 ? ` · Carry: ${Number(totalCarryoverUsedMonitor).toLocaleString()}` : ''}
                                </p>
                            </div>
                            <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-4">
                                <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Main Admin Wallet</p>
                                <p className="text-lg sm:text-xl font-black russo text-white tabular-nums">PKR {Number(mainAdminWalletBalance).toLocaleString()}</p>
                                <p className="text-[10px] font-mono text-slate-400 mt-0.5">D: PKR {Number(mSummary?.totals?.totalDealerCommissions || 0).toLocaleString()} · U: PKR {Number(mSummary?.totals?.totalUserCommissions || 0).toLocaleString()}</p>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                            <div className="bg-slate-900/40 rounded-[2rem] border border-emerald-500/20 overflow-hidden">
                                <div className="p-5 border-b border-white/5 flex flex-wrap justify-between items-center gap-2">
                                    <h3 className="text-xs sm:text-sm font-black text-emerald-400 uppercase tracking-widest">Who Won &amp; How Much (Per User)</h3>
                                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">{monitorWinnerRows.length} winner(s) · PKR {totalPrizeWon.toLocaleString()}</span>
                                </div>
                                <div className="overflow-x-auto no-scrollbar max-h-[380px] overflow-y-auto">
                                    <table className="w-full text-left">
                                        <thead className="bg-white/5 sticky top-0">
                                            <tr>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Winner</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Dealer</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Markets / #s</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Stake</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Prize Won</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                            {monitorWinnerRows.map(w => (
                                                <tr key={w.userId} className="hover:bg-white/[0.02]">
                                                    <td className="p-3.5">
                                                        <p className="text-white font-bold uppercase">{w.userName}</p>
                                                        <p className="text-[10px] text-slate-500">{w.userId}</p>
                                                    </td>
                                                    <td className="p-3.5 text-slate-300 uppercase">{w.dealerName}</td>
                                                    <td className="p-3.5">
                                                        <p className="text-amber-400 font-bold">{w.gamesList.join(', ')}</p>
                                                        <p className="text-[10px] text-slate-400">#{w.matchedList.join(', ')} ({w.ticketsCount} tkt)</p>
                                                    </td>
                                                    <td className="p-3.5 text-right text-slate-300">PKR {w.winningStake.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right font-black text-emerald-400">PKR {w.totalPrize.toLocaleString()}</td>
                                                </tr>
                                            ))}
                                            {monitorWinnerRows.length === 0 && (
                                                <tr><td colSpan={5} className="p-10 text-center text-slate-600 uppercase tracking-widest">No winning payouts recorded yet</td></tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                                <div className="p-5 border-b border-white/5 flex flex-wrap justify-between items-center gap-2">
                                    <h3 className="text-xs sm:text-sm font-black text-amber-400 uppercase tracking-widest">Winning Ticket Payout Details</h3>
                                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">{filteredMonitorPayouts.length} ticket(s)</span>
                                </div>
                                <div className="overflow-x-auto no-scrollbar max-h-[380px] overflow-y-auto">
                                    <table className="w-full text-left">
                                        <thead className="bg-white/5 sticky top-0">
                                            <tr>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">User</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game / Result</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Type / Match</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Prize</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                            {filteredMonitorPayouts.map(p => (
                                                <tr key={p.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-3.5">
                                                        <p className="text-white font-bold uppercase">{p.userName || p.userId}</p>
                                                        <p className="text-[10px] text-slate-500">{new Date(p.settledAt).toLocaleTimeString()}</p>
                                                    </td>
                                                    <td className="p-3.5 text-white font-bold uppercase">{p.gameName} <span className="text-amber-400">#{p.winningNumber}</span></td>
                                                    <td className="p-3.5">
                                                        <p className="text-sky-400">{p.subGameType}</p>
                                                        <p className="text-[10px] text-slate-400">{Array.isArray(p.matchedNumbers) ? p.matchedNumbers.join(', ') : ''} (Stake {p.winningStake})</p>
                                                    </td>
                                                    <td className="p-3.5 text-right font-black text-emerald-400">PKR {p.payoutAmount.toLocaleString()}</td>
                                                </tr>
                                            ))}
                                            {filteredMonitorPayouts.length === 0 && (
                                                <tr><td colSpan={4} className="p-10 text-center text-slate-600 uppercase tracking-widest">No settled winning tickets yet</td></tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>

                        <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                            <div className="p-5 border-b border-white/5 flex flex-wrap justify-between items-center gap-2">
                                <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">Markets Live Status &amp; Settlement Breakdown</h3>
                                <button type="button" onClick={() => setActiveTab('games')} className="text-[10px] font-black text-amber-400 hover:text-white uppercase tracking-widest underline underline-offset-4">
                                    Manage Markets
                                </button>
                            </div>
                            <div className="overflow-x-auto no-scrollbar">
                                <table className="w-full text-left">
                                    <thead className="bg-white/5">
                                        <tr>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Market</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Draw Time</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Status</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Result #</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Bets</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Gross</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">10% Comm</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">90% Pool</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Payouts</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Unclaimed</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Retained</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                        {monitorMarkets.map(({ game, betsCount, collection, comm, winnerPool, payouts, unclaimed, carryoverUsed, retained, winnersCount, result }) => {
                                            const statusText =
                                                game.drawStatus === 'NO_RESULT_REFUNDED' || result === 'REFUNDED'
                                                    ? 'REFUNDED'
                                                    : game.payoutsApproved
                                                        ? 'SETTLED'
                                                        : game.winningNumber?.endsWith('_')
                                                            ? 'OPEN DRAWN'
                                                            : game.isMarketOpen
                                                                ? 'OPEN'
                                                                : 'CLOSED';
                                            return (
                                                <tr key={game.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-3.5 font-black text-white uppercase">{game.name}</td>
                                                    <td className="p-3.5 text-slate-400">{formatTime12h(game.drawTime)}</td>
                                                    <td className="p-3.5">
                                                        <span className={`text-[10px] font-black uppercase ${
                                                            statusText === 'SETTLED' ? 'text-emerald-400' :
                                                            statusText === 'OPEN' ? 'text-amber-400' :
                                                            statusText === 'REFUNDED' ? 'text-sky-400' :
                                                            statusText === 'OPEN DRAWN' ? 'text-purple-400' :
                                                            'text-slate-400'
                                                        }`}>{statusText}</span>
                                                    </td>
                                                    <td className="p-3.5 font-black text-amber-400">{result}</td>
                                                    <td className="p-3.5 text-right text-slate-300">{betsCount}</td>
                                                    <td className="p-3.5 text-right text-white">PKR {collection.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-amber-400">PKR {comm.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-slate-300">PKR {winnerPool.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-emerald-400 font-bold">
                                                        PKR {payouts.toLocaleString()} {winnersCount > 0 ? `(${winnersCount})` : ''}
                                                        {carryoverUsed > 0 && (
                                                            <span className="block text-[9px] text-amber-300 font-normal">+{carryoverUsed.toLocaleString()} carryover</span>
                                                        )}
                                                    </td>
                                                    <td className="p-3.5 text-right text-sky-400">PKR {unclaimed.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-white font-black">PKR {retained.toLocaleString()}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                    {monitorGameFilter === 'ALL' && !q && mSummary?.totals && (
                                        <tfoot className="bg-white/[0.04] border-t border-white/10 font-mono text-xs tabular-nums">
                                            <tr>
                                                <td className="p-3.5 font-black text-amber-400 uppercase tracking-widest" colSpan={4}>Cycle Total</td>
                                                <td className="p-3.5 text-right font-bold text-slate-300">{mBets.length}</td>
                                                <td className="p-3.5 text-right font-bold text-white">PKR {totalCollectionMonitor.toLocaleString()}</td>
                                                <td className="p-3.5 text-right font-bold text-amber-400">PKR {Number(totalHouseComm).toLocaleString()}</td>
                                                <td className="p-3.5 text-right font-bold text-slate-200">PKR {Number(mSummary.totals.totalWinnerPool ?? 0).toLocaleString()}</td>
                                                <td className="p-3.5 text-right font-bold text-emerald-400">
                                                    PKR {Number(mSummary.totals.totalPayouts ?? 0).toLocaleString()}
                                                    {totalCarryoverUsedMonitor > 0 && (
                                                        <span className="block text-[9px] text-amber-300 font-normal">{Number(totalCarryoverUsedMonitor).toLocaleString()} carryover used</span>
                                                    )}
                                                </td>
                                                <td className="p-3.5 text-right font-bold text-sky-400">PKR {Number(totalUnclaimedMonitor).toLocaleString()}</td>
                                                <td className="p-3.5 text-right font-black text-white">PKR {Number(totalNetRetainedMonitor).toLocaleString()}</td>
                                            </tr>
                                        </tfoot>
                                    )}
                                </table>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                            <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                                <div className="p-5 border-b border-white/5 flex justify-between items-center">
                                    <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">Dealers Activity &amp; Liquidity</h3>
                                    <button type="button" onClick={() => setActiveTab('dealers')} className="text-[10px] font-black text-sky-400 hover:text-white uppercase tracking-widest underline underline-offset-4">
                                        Dealers Tab
                                    </button>
                                </div>
                                <div className="overflow-x-auto no-scrollbar max-h-[340px] overflow-y-auto">
                                    <table className="w-full text-left">
                                        <thead className="bg-white/5 sticky top-0">
                                            <tr>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Dealer</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Wallet</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Played</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">D. Comm</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Clients Won</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                            {dealerStatsRows.map(({ dealer, betsCount, stake, dComm, dWon }) => (
                                                <tr key={dealer.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-3.5">
                                                        <p className="text-white font-bold uppercase">{dealer.name} <span className="text-emerald-400 text-[10px]">({dealer.commissionRate}%)</span></p>
                                                        <p className="text-[10px] text-slate-500">{dealer.id} · {betsCount} bets</p>
                                                    </td>
                                                    <td className="p-3.5 text-right text-white">PKR {dealer.wallet.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-sky-400">PKR {stake.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-amber-400">PKR {dComm.toLocaleString()}</td>
                                                    <td className="p-3.5 text-right text-emerald-400 font-bold">PKR {dWon.toLocaleString()}</td>
                                                </tr>
                                            ))}
                                            {dealerStatsRows.length === 0 && (
                                                <tr><td colSpan={5} className="p-10 text-center text-slate-600 uppercase tracking-widest">No matching dealers</td></tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                                <div className="p-5 border-b border-white/5 flex justify-between items-center">
                                    <h3 className="text-xs sm:text-sm font-black text-sky-400 uppercase tracking-widest">Admin → Dealers Transactions</h3>
                                    <button type="button" onClick={() => setActiveTab('adminDealerLedger')} className="text-[10px] font-black text-amber-400 hover:text-white uppercase tracking-widest underline underline-offset-4">
                                        Full Ledger
                                    </button>
                                </div>
                                <div className="overflow-x-auto no-scrollbar max-h-[340px] overflow-y-auto">
                                    <table className="w-full text-left">
                                        <thead className="bg-white/5 sticky top-0">
                                            <tr>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Time</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Dealer / Narration</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Debit</th>
                                                <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Credit</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5 font-mono text-[11px] tabular-nums">
                                            {dealerLedgerActivity.slice(0, 60).map(({ entry, categoryLabel, matchedDealer }) => (
                                                <tr key={entry.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-3.5 text-slate-400 whitespace-nowrap">{new Date(entry.timestamp).toLocaleTimeString()}</td>
                                                    <td className="p-3.5">
                                                        <p className="text-white font-bold uppercase">{matchedDealer ? `${matchedDealer.name} (${matchedDealer.id})` : categoryLabel}</p>
                                                        <p className="text-[10px] text-slate-400">{entry.description}</p>
                                                    </td>
                                                    <td className="p-3.5 text-right text-red-400">{entry.debit > 0 ? `-${entry.debit.toLocaleString()}` : '-'}</td>
                                                    <td className="p-3.5 text-right text-emerald-400">{entry.credit > 0 ? `+${entry.credit.toLocaleString()}` : '-'}</td>
                                                </tr>
                                            ))}
                                            {dealerLedgerActivity.length === 0 && (
                                                <tr><td colSpan={4} className="p-10 text-center text-slate-600 uppercase tracking-widest">No Admin→Dealer transactions in this period</td></tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>

                        <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                            <div className="p-5 border-b border-white/5 flex flex-wrap justify-between items-center gap-2">
                                <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">All Played Bets &amp; Prize Outcomes</h3>
                                <span className="text-[10px] font-mono text-slate-400 tabular-nums">Showing {Math.min(filteredMonitorBets.length, 200)} of {filteredMonitorBets.length} bet(s)</span>
                            </div>
                            <div className="overflow-x-auto no-scrollbar max-h-[420px] overflow-y-auto">
                                <table className="w-full text-left">
                                    <thead className="bg-white/5 sticky top-0">
                                        <tr>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Time</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">User</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Dealer</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game / Type</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Numbers</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Stake</th>
                                            <th className="p-3.5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Prize / Status</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5 font-mono text-xs tabular-nums">
                                        {filteredMonitorBets.slice(0, 200).map(b => {
                                            const u = usersMap.get(String(b.userId || '').toLowerCase());
                                            const d = dealersMap.get(String(b.dealerId || '').toLowerCase());
                                            const g = gamesMap.get(b.gameId);
                                            const payoutRec = payoutByBetId.get(b.id);
                                            const isRefunded = Boolean(!monitorDate && g?.drawStatus === 'NO_RESULT_REFUNDED');
                                            return (
                                                <tr key={b.id} className="hover:bg-white/[0.02]">
                                                    <td className="p-3.5 text-slate-400 whitespace-nowrap">{new Date(b.timestamp).toLocaleTimeString()}</td>
                                                    <td className="p-3.5 text-white font-bold uppercase">{u?.name || b.userId}</td>
                                                    <td className="p-3.5 text-slate-400 uppercase">{d?.name || b.dealerId}</td>
                                                    <td className="p-3.5">
                                                        <span className="text-amber-400 font-bold">{g?.name || b.gameId}</span>
                                                        <span className="text-slate-500 text-[10px] ml-1.5">{b.subGameType}</span>
                                                    </td>
                                                    <td className="p-3.5 text-slate-300 min-w-[160px] max-w-md break-words whitespace-normal leading-relaxed">{(b.numbers || []).join(', ')}</td>
                                                    <td className="p-3.5 text-right text-white">PKR {(b.totalAmount || 0).toLocaleString()}</td>
                                                    <td className="p-3.5 text-right font-bold">
                                                        {payoutRec ? (
                                                            <span className="text-emerald-400">WON +PKR {payoutRec.payoutAmount.toLocaleString()}</span>
                                                        ) : isRefunded ? (
                                                            <span className="text-sky-400">Refunded</span>
                                                        ) : g?.payoutsApproved ? (
                                                            <span className="text-slate-500">Closed</span>
                                                        ) : (
                                                            <span className="text-amber-400">Live</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                        {filteredMonitorBets.length === 0 && (
                                            <tr><td colSpan={7} className="p-10 text-center text-slate-600 uppercase tracking-widest">No bets matching monitor filters</td></tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {activeTab === 'adminDealerLedger' && (
                <div className="animate-fade-in space-y-6">
                    <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <div className="flex flex-wrap items-center gap-3">
                                <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                    adminLedgerDate
                                        ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                }`}>
                                    {adminLedgerDate ? `Archive: ${adminLedgerDate}` : 'Current Daily Cycle'}
                                </span>
                                <span className="text-xs font-mono text-slate-400">Admin Main Wallet ↔ Dealers Ledger</span>
                                {isLoadingAdminLedger && (
                                    <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading ledger entries...</span>
                                )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 scale-75">{Icons.search}</span>
                                    <input
                                        type="text"
                                        placeholder="Search dealer or note..."
                                        value={adminLedgerSearch}
                                        onChange={e => setAdminLedgerSearch(e.target.value)}
                                        className="bg-slate-950 border border-white/10 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-red-500/50"
                                    />
                                </div>
                                <select
                                    value={adminLedgerDealerId}
                                    onChange={e => setAdminLedgerDealerId(e.target.value)}
                                    className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none focus:border-red-500/50"
                                    aria-label="Filter ledger by dealer"
                                >
                                    <option value="ALL">All Dealers</option>
                                    {dealers.map((d: Dealer) => (
                                        <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
                                    ))}
                                </select>
                                <input
                                    type="date"
                                    max={getTodayDateString()}
                                    value={adminLedgerDate}
                                    onChange={e => setAdminLedgerDate(e.target.value)}
                                    className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500/50"
                                    aria-label="Filter admin-dealer ledger by date"
                                />
                                {(adminLedgerDate || adminLedgerDealerId !== 'ALL' || adminLedgerSearch || adminLedgerType !== 'ALL_DEALER') && (
                                    <button
                                        type="button"
                                        onClick={() => { setAdminLedgerDate(''); setAdminLedgerDealerId('ALL'); setAdminLedgerSearch(''); setAdminLedgerType('ALL_DEALER'); }}
                                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Reset
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/5">
                            {[
                                { id: 'ALL_DEALER', label: 'All Admin ↔ Dealer' },
                                { id: 'TOPUP', label: 'Top-Ups Sent' },
                                { id: 'WITHDRAWAL', label: 'Withdrawals Received' },
                                { id: 'COMMISSION', label: 'Dealer Commissions' },
                                { id: 'ALL', label: 'Full Admin Main Ledger' },
                            ].map(t => (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setAdminLedgerType(t.id as any)}
                                    className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                                        adminLedgerType === t.id ? 'bg-red-600 text-white shadow-lg shadow-red-900/20' : 'bg-slate-950/70 text-slate-400 hover:text-white border border-white/5'
                                    }`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Top-Ups (Admin → Dealer)</p>
                            <p className="text-2xl font-black russo text-red-400 tabular-nums">PKR {adminDealerLedgerTotals.topups.toLocaleString()}</p>
                        </div>
                        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Withdrawals (Dealer → Admin)</p>
                            <p className="text-2xl font-black russo text-emerald-400 tabular-nums">PKR {adminDealerLedgerTotals.withdrawals.toLocaleString()}</p>
                        </div>
                        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Dealer Commissions Paid</p>
                            <p className="text-2xl font-black russo text-amber-400 tabular-nums">PKR {adminDealerLedgerTotals.commissions.toLocaleString()}</p>
                        </div>
                        <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Net Admin → Dealer Outflow</p>
                            <p className={`text-2xl font-black russo tabular-nums ${adminDealerLedgerTotals.netOutflow >= 0 ? 'text-sky-400' : 'text-emerald-400'}`}>
                                PKR {adminDealerLedgerTotals.netOutflow.toLocaleString()}
                            </p>
                        </div>
                    </div>

                    <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                        <div className="p-5 sm:p-6 border-b border-white/5 flex flex-wrap justify-between items-center gap-3">
                            <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">
                                Admin to Dealers Transaction Ledger ({adminDealerLedgerRows.length})
                            </h3>
                            {adminLedgerDealerId !== 'ALL' && (() => {
                                const d = dealers.find((x: Dealer) => x.id === adminLedgerDealerId);
                                if (!d) return null;
                                return (
                                    <div className="flex items-center gap-3">
                                        <button
                                            type="button"
                                            onClick={() => { setSelectedDealer(d); setIsFundingModalOpen(true); }}
                                            className="px-3.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[10px] font-black uppercase tracking-widest hover:bg-amber-500/25"
                                        >
                                            Fund / Withdraw {d.name}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setViewingLedger({ id: d.id, name: d.name, type: 'dealer', ledger: d.ledger || [] })}
                                            className="px-3.5 py-1.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 text-[10px] font-black uppercase tracking-widest hover:bg-sky-500/25"
                                        >
                                            View {d.name}&apos;s Own Ledger
                                        </button>
                                    </div>
                                );
                            })()}
                        </div>
                        <div className="overflow-x-auto no-scrollbar">
                            <table className="w-full text-left font-mono text-xs tabular-nums">
                                <thead className="bg-white/5">
                                    <tr>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Timestamp</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Dealer</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Type</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Description</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Debit (Out)</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Credit (In)</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Admin Balance</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5">
                                    {adminDealerLedgerRows.map(({ entry, category, categoryLabel, matchedDealer }) => (
                                        <tr key={entry.id} className="hover:bg-white/[0.02]">
                                            <td className="p-4 sm:p-5 text-slate-400 whitespace-nowrap">{new Date(entry.timestamp).toLocaleString()}</td>
                                            <td className="p-4 sm:p-5">
                                                {matchedDealer ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setViewingLedger({ id: matchedDealer.id, name: matchedDealer.name, type: 'dealer', ledger: matchedDealer.ledger || [] })}
                                                        className="text-left group"
                                                    >
                                                        <p className="text-white font-bold uppercase group-hover:text-sky-400 transition-colors">{matchedDealer.name}</p>
                                                        <p className="text-[10px] text-slate-500">{matchedDealer.id}</p>
                                                    </button>
                                                ) : (
                                                    <span className="text-slate-400 uppercase">{category === 'SECOND_WALLET' ? '2nd Wallet' : 'Admin'}</span>
                                                )}
                                            </td>
                                            <td className="p-4 sm:p-5">
                                                <span className={`text-[10px] font-black uppercase ${
                                                    category === 'TOPUP' ? 'text-red-400' :
                                                    category === 'WITHDRAWAL' ? 'text-emerald-400' :
                                                    category === 'COMMISSION' ? 'text-amber-400' :
                                                    category === 'COMMISSION_REVERSAL' ? 'text-sky-400' :
                                                    'text-slate-300'
                                                }`}>{categoryLabel}</span>
                                            </td>
                                            <td className="p-4 sm:p-5 text-slate-200">{entry.description}</td>
                                            <td className="p-4 sm:p-5 text-right text-red-400">{entry.debit > 0 ? `-${entry.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '-'}</td>
                                            <td className="p-4 sm:p-5 text-right text-emerald-400">{entry.credit > 0 ? `+${entry.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '-'}</td>
                                            <td className="p-4 sm:p-5 text-right font-black text-white">PKR {entry.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                                        </tr>
                                    ))}
                                    {adminDealerLedgerRows.length === 0 && (
                                        <tr><td colSpan={7} className="p-16 text-center text-slate-600 uppercase tracking-widest">No Admin-to-Dealer transactions recorded for this selection</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'rewards' && (
                <div className="animate-fade-in space-y-6">
                    <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                            <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                secondWalletDate
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            }`}>
                                {secondWalletDate ? `Archive: ${secondWalletDate}` : 'Current Daily Cycle Rewards'}
                            </span>
                            {isLoadingSecondReport && (
                                <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading rewards...</span>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 scale-75">{Icons.search}</span>
                                <input
                                    type="text"
                                    placeholder="Search winner, ID, #..."
                                    value={rewardSearch}
                                    onChange={e => setRewardSearch(e.target.value)}
                                    className="bg-slate-950 border border-white/10 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500/50"
                                />
                            </div>
                            <select
                                value={reportGameFilter}
                                onChange={e => setReportGameFilter(e.target.value)}
                                className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none focus:border-emerald-500/50"
                                aria-label="Filter rewards by game"
                            >
                                <option value="ALL">All Markets</option>
                                {games.map((g: Game) => (
                                    <option key={g.id} value={g.name}>{g.name}</option>
                                ))}
                            </select>
                            <input
                                type="date"
                                max={getTodayDateString()}
                                value={secondWalletDate}
                                onChange={e => setSecondWalletDate(e.target.value)}
                                className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500/50"
                                aria-label="Filter rewards by date"
                            />
                            {(secondWalletDate || reportGameFilter !== 'ALL' || rewardSearch) && (
                                <button
                                    type="button"
                                    onClick={() => { setSecondWalletDate(''); setReportGameFilter('ALL'); setRewardSearch(''); }}
                                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                >
                                    Reset
                                </button>
                            )}
                        </div>
                    </div>

                    {(() => {
                        const totalRewardPaid = filteredRewardRecords.reduce((sum, p) => sum + (Number(p.payoutAmount) || 0), 0);
                        const highestReward = filteredRewardRecords.reduce((max, p) => Math.max(max, Number(p.payoutAmount) || 0), 0);
                        return (
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                                <div className="bg-slate-900/60 border border-emerald-500/20 rounded-2xl p-5">
                                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Total Game Rewards</p>
                                    <p className="text-2xl sm:text-3xl font-black russo text-emerald-400">PKR {totalRewardPaid.toLocaleString()}</p>
                                </div>
                                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Winning Users</p>
                                    <p className="text-2xl sm:text-3xl font-black russo text-sky-400">{rewardWinnersByUser.length}</p>
                                </div>
                                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Winning Tickets</p>
                                    <p className="text-2xl sm:text-3xl font-black russo text-amber-400">{filteredRewardRecords.length}</p>
                                </div>
                                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Top Single Prize</p>
                                    <p className="text-2xl sm:text-3xl font-black russo text-white">PKR {highestReward.toLocaleString()}</p>
                                </div>
                            </div>
                        );
                    })()}

                    {rewardWinnersByUser.length > 0 && (
                        <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                            <div className="p-5 sm:p-6 border-b border-white/5 flex flex-wrap justify-between items-center gap-2">
                                <h3 className="text-xs sm:text-sm font-black text-amber-400 uppercase tracking-widest">Winning Users Summary (Total Reward Per User)</h3>
                                <span className="text-[10px] font-mono text-slate-400 uppercase">{rewardWinnersByUser.length} winner(s)</span>
                            </div>
                            <div className="overflow-x-auto no-scrollbar">
                                <table className="w-full text-left">
                                    <thead className="bg-white/5">
                                        <tr>
                                            <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Winner User</th>
                                            <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Markets Won</th>
                                            <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Winning Tickets</th>
                                            <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Winning Stake</th>
                                            <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Total Reward Won</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5 font-mono text-xs">
                                        {rewardWinnersByUser.map(w => (
                                            <tr key={w.userId} className="hover:bg-white/[0.02]">
                                                <td className="p-4 sm:p-5">
                                                    <p className="text-white font-black uppercase">{w.userName}</p>
                                                    <p className="text-[10px] text-slate-500">{w.userId}</p>
                                                </td>
                                                <td className="p-4 sm:p-5 text-amber-400 font-bold uppercase">{w.gamesList.join(', ')}</td>
                                                <td className="p-4 sm:p-5 text-right text-slate-300">{w.ticketsCount}</td>
                                                <td className="p-4 sm:p-5 text-right text-slate-300">PKR {w.totalStake.toLocaleString()}</td>
                                                <td className="p-4 sm:p-5 text-right font-black text-emerald-400 text-sm">PKR {w.totalReward.toLocaleString()}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    <div className="bg-slate-900/40 rounded-[2rem] border border-white/5 overflow-hidden">
                        <div className="p-5 sm:p-6 border-b border-white/5 flex flex-wrap justify-between items-center gap-2">
                            <h3 className="text-xs sm:text-sm font-black text-emerald-400 uppercase tracking-widest">Detailed Game Prize Rewards</h3>
                            <span className="text-xs font-mono text-emerald-400 font-bold">
                                Total: PKR {filteredRewardRecords.reduce((sum, p) => sum + p.payoutAmount, 0).toLocaleString()}
                            </span>
                        </div>
                        <div className="overflow-x-auto no-scrollbar">
                            <table className="w-full text-left">
                                <thead className="bg-white/5">
                                    <tr>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Settled At</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Winner User</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Game & Winning #</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Type</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest">Matched #</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Winning Stake</th>
                                        <th className="p-4 sm:p-5 text-[9px] font-black text-slate-500 uppercase tracking-widest text-right">Prize Reward</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5 font-mono text-xs">
                                    {filteredRewardRecords.map((p: PayoutRecord) => (
                                        <tr key={p.id} className="hover:bg-white/[0.02]">
                                            <td className="p-4 sm:p-5 text-slate-400 whitespace-nowrap">{new Date(p.settledAt).toLocaleString()}</td>
                                            <td className="p-4 sm:p-5">
                                                <p className="text-white font-bold uppercase">{p.userName || p.userId}</p>
                                                <p className="text-[10px] text-slate-500">{p.userId}</p>
                                            </td>
                                            <td className="p-4 sm:p-5 text-white font-black uppercase">{p.gameName} <span className="text-amber-400">#{p.winningNumber}</span></td>
                                            <td className="p-4 sm:p-5 text-sky-400">{p.subGameType}</td>
                                            <td className="p-4 sm:p-5 text-slate-300">{Array.isArray(p.matchedNumbers) ? p.matchedNumbers.join(', ') : ''}</td>
                                            <td className="p-4 sm:p-5 text-right text-slate-300">PKR {p.winningStake.toLocaleString()}</td>
                                            <td className="p-4 sm:p-5 text-right font-black text-emerald-400">PKR {p.payoutAmount.toLocaleString()}</td>
                                        </tr>
                                    ))}
                                    {filteredRewardRecords.length === 0 && (
                                        <tr><td colSpan={7} className="p-16 text-center text-slate-600 uppercase tracking-widest">No game prize rewards recorded for this selection</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'stakes' && stakeSummary && (
                <div className="animate-fade-in space-y-6">
                    {(() => {
                        const selectedStakeGame = games.find((g: Game) => g.id === stakeGameId);
                        const activeMarketLabel = selectedStakeGame ? selectedStakeGame.name : 'All Markets (Combined)';
                        return (
                            <>
                                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-4 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-4">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                                stakeDate
                                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                            }`}>
                                                {stakeDate ? `Archive: ${stakeDate}` : 'Current Daily Cycle'}
                                            </span>
                                            <span className="px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border bg-amber-500/10 text-amber-400 border-amber-500/20">
                                                Market: {activeMarketLabel}
                                            </span>
                                            {isLoadingStakes && (
                                                <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading number summary...</span>
                                            )}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <select
                                                value={stakeGameId}
                                                onChange={e => setStakeGameId(e.target.value)}
                                                className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none focus:border-red-500/50"
                                                aria-label="Filter number stakes by game"
                                            >
                                                <option value="">All Markets (Combined)</option>
                                                {games.map((g: Game) => (
                                                    <option key={g.id} value={g.id}>{g.name}</option>
                                                ))}
                                            </select>
                                            <input
                                                type="date"
                                                max={getTodayDateString()}
                                                value={stakeDate}
                                                onChange={e => setStakeDate(e.target.value)}
                                                className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500/50"
                                                aria-label="Filter number stakes by date"
                                            />
                                            {(stakeDate || stakeGameId) && (
                                                <button
                                                    type="button"
                                                    onClick={() => { setStakeDate(''); setStakeGameId(''); }}
                                                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                                >
                                                    Reset
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/5">
                                        <button
                                            type="button"
                                            onClick={() => setStakeGameId('')}
                                            className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                                                !stakeGameId ? 'bg-red-600 text-white shadow-lg shadow-red-900/20' : 'bg-slate-950/70 text-slate-400 hover:text-white border border-white/5'
                                            }`}
                                        >
                                            All Games
                                        </button>
                                        {games.map((g: Game) => (
                                            <button
                                                key={g.id}
                                                type="button"
                                                onClick={() => setStakeGameId(g.id)}
                                                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                                                    stakeGameId === g.id ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20' : 'bg-slate-950/70 text-slate-400 hover:text-white border border-white/5'
                                                }`}
                                            >
                                                {g.name}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                                    <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 p-6 sm:p-8">
                                        <h4 className="text-xs font-black text-red-500 uppercase tracking-widest mb-6 flex flex-wrap justify-between items-center gap-2">
                                            <span>Position Volume (2-Digit) · {activeMarketLabel}</span>
                                            <span className="text-slate-500">{stakeDate || 'Current Cycle Stakes'}</span>
                                        </h4>
                                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                                            {stakeSummary.twoDigit.slice(0, 100).map((s: any) => (
                                                <div key={s.number} className="bg-slate-950/60 p-4 rounded-2xl border border-white/5 text-center group hover:border-red-500/30 transition-all">
                                                    <p className="text-xl font-black russo text-white group-hover:text-red-500">{s.number}</p>
                                                    <p className="text-[9px] font-bold text-slate-500 font-mono mt-1">PKR {s.stake.toLocaleString()}</p>
                                                </div>
                                            ))}
                                            {stakeSummary.twoDigit.length === 0 && (
                                                <p className="col-span-full text-center text-slate-600 text-xs font-mono py-8">No 2-digit bets found for {activeMarketLabel}</p>
                                            )}
                                        </div>
                                    </div>

                                    <div className="space-y-8">
                                        <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 p-6 sm:p-8">
                                            <h4 className="text-xs font-black text-sky-500 uppercase tracking-widest mb-6 flex justify-between items-center gap-2">
                                                <span>Open Position Analysis · {activeMarketLabel}</span>
                                            </h4>
                                            <div className="grid grid-cols-5 gap-3">
                                                {stakeSummary.oneDigitOpen.map((s: any) => (
                                                    <div key={s.number} className="bg-slate-950/60 p-4 rounded-xl border border-white/5 text-center">
                                                        <p className="text-xl font-black russo text-white">{s.number}</p>
                                                        <p className="text-[8px] font-bold text-slate-500 mt-1">{s.stake.toLocaleString()}</p>
                                                    </div>
                                                ))}
                                                {stakeSummary.oneDigitOpen.length === 0 && (
                                                    <p className="col-span-full text-center text-slate-600 text-xs font-mono py-6">No 1-open bets found for {activeMarketLabel}</p>
                                                )}
                                            </div>
                                        </div>
                                        <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 p-6 sm:p-8">
                                            <h4 className="text-xs font-black text-amber-500 uppercase tracking-widest mb-6 flex justify-between items-center gap-2">
                                                <span>Close Position Analysis · {activeMarketLabel}</span>
                                                {selectedStakeGame?.name?.toUpperCase() === 'AK' && (
                                                    <span className="text-[9px] font-mono text-purple-400 uppercase">AK Close runs in AKC</span>
                                                )}
                                            </h4>
                                            <div className="grid grid-cols-5 gap-3">
                                                {stakeSummary.oneDigitClose.map((s: any) => (
                                                    <div key={s.number} className="bg-slate-950/60 p-4 rounded-xl border border-white/5 text-center">
                                                        <p className="text-xl font-black russo text-white">{s.number}</p>
                                                        <p className="text-[8px] font-bold text-slate-500 mt-1">{s.stake.toLocaleString()}</p>
                                                    </div>
                                                ))}
                                                {stakeSummary.oneDigitClose.length === 0 && (
                                                    <p className="col-span-full text-center text-slate-600 text-xs font-mono py-6">No 1-close bets found for {activeMarketLabel}</p>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </>
                        );
                    })()}
                </div>
            )}

            {activeTab === 'limits' && (
                <div className="animate-fade-in space-y-6">
                    <div className="flex justify-between items-center">
                        <h3 className="text-xl font-black text-white russo uppercase tracking-tighter">Number-wise Betting Limits</h3>
                        <button onClick={() => setIsLimitModalOpen(true)} className="bg-red-600 text-white px-8 py-3 rounded-xl font-black text-xs uppercase tracking-widest shadow-lg shadow-red-900/20">Set Limit</button>
                    </div>
                    <div className="bg-slate-900/40 rounded-[2.5rem] border border-white/5 overflow-hidden">
                        <table className="w-full text-left">
                            <thead className="bg-white/5">
                                <tr>
                                    <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Type</th>
                                    <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Number</th>
                                    <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Max Stake</th>
                                    <th className="p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5 font-mono text-xs">
                                {limits.map(l => (
                                    <tr key={l.id} className="hover:bg-white/[0.02]">
                                        <td className="p-6 text-slate-400 uppercase">{l.gameType}</td>
                                        <td className="p-6 font-black text-white text-lg">{l.numberValue}</td>
                                        <td className="p-6 text-red-500 font-bold">PKR {l.limitAmount.toLocaleString()}</td>
                                        <td className="p-6 text-right">
                                            <button onClick={() => handleDeleteLimit(l.id)} className="text-red-500 hover:text-white transition-colors">{Icons.close}</button>
                                        </td>
                                    </tr>
                                ))}
                                {limits.length === 0 && (
                                    <tr><td colSpan={4} className="p-20 text-center text-slate-600 uppercase tracking-widest">No custom limits defined</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {activeTab === 'games' && (
                <div className="animate-fade-in space-y-6">
                    {marketNotice && (
                        <div className={`p-4 rounded-2xl border text-xs font-bold flex justify-between items-center ${
                            marketNotice.type === 'success'
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                : 'bg-red-500/10 border-red-500/30 text-red-400'
                        }`}>
                            <span>{marketNotice.message}</span>
                            <button onClick={() => setMarketNotice(null)} className="opacity-70 hover:opacity-100 ml-4">{Icons.close}</button>
                        </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                        {games.map((game: Game) => {
                            const hasFinalWinner = !!game.winningNumber && !game.winningNumber.endsWith('_');
                            const isPartialAK = !!game.winningNumber && game.winningNumber.endsWith('_');
                            const isRefunded = game.drawStatus === 'NO_RESULT_REFUNDED';
                            const isPayoutApproved = !!game.payoutsApproved;
                            const isVisible = game.isVisible !== false;
                            const isOpen = !!game.isMarketOpen;
                            const logo = getDynamicLogo(game.name);
                            const isRunningThisDraw = runningAutoDrawId === game.id;

                            return (
                                <div key={game.id} className={`bg-slate-900/40 rounded-[2rem] border border-white/5 p-6 flex flex-col group transition-all duration-500 ${!isVisible ? 'opacity-60 grayscale-[0.4]' : ''}`}>
                                    <div className="flex justify-between items-start mb-4">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <img src={logo} alt={game.name} className="w-10 h-10 rounded-lg shrink-0 border border-white/5" />
                                            <div className="min-w-0">
                                                <h4 className="text-xl font-black text-white russo tracking-tighter mb-1 flex items-center gap-2 truncate">
                                                    {game.name}
                                                    {!isVisible && <span className="shrink-0 text-[8px] font-black bg-slate-950 text-slate-500 px-2 py-0.5 rounded-full border border-white/5">HIDDEN</span>}
                                                </h4>
                                                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Draw @ {formatTime12h(game.drawTime)}</p>
                                            </div>
                                        </div>
                                        <div className="flex gap-1">
                                            <button 
                                                onClick={() => { setSelectedGameForConfig(game); setIsGameConfigModalOpen(true); }}
                                                className="p-2 rounded-xl bg-slate-800/50 text-slate-400 hover:text-white border border-white/5 transition-all"
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                                    <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
                                                </svg>
                                            </button>
                                            <button 
                                                onClick={() => handleToggleVisibility(game.id)}
                                                className={`p-2 rounded-xl border transition-all ${isVisible ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' : 'bg-red-500/10 text-red-500 border-red-500/20'}`}
                                            >
                                                {isVisible ? Icons.eye : Icons.eyeOff}
                                            </button>
                                        </div>
                                    </div>

                                    <div className="mb-3 flex items-center justify-between">
                                        {isRefunded ? (
                                            <span className="px-2.5 py-1 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-400 text-[9px] font-black uppercase tracking-wider">NO RESULT · REFUNDED</span>
                                        ) : isPayoutApproved ? (
                                            <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[9px] font-black uppercase tracking-wider">AUTO-SETTLED &amp; AUDITED</span>
                                        ) : isPartialAK ? (
                                            <span className="px-2.5 py-1 rounded-full bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[9px] font-black uppercase tracking-wider">AWAITING AKC AUTO-DRAW</span>
                                        ) : isOpen ? (
                                            <span className="px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[9px] font-black uppercase tracking-wider">OPEN FOR BETS</span>
                                        ) : (
                                            <span className="px-2.5 py-1 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-400 text-[9px] font-black uppercase tracking-wider">CLOSED — AUTO-DRAW READY</span>
                                        )}

                                        {!isPayoutApproved && !hasFinalWinner && !isPartialAK && !isRefunded && (
                                            isOpen ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleCloseMarket(game)}
                                                    className="text-[9px] font-black text-red-400 hover:text-red-300 uppercase tracking-wider underline underline-offset-4"
                                                >
                                                    Close Now
                                                </button>
                                            ) : game.isManuallyClosed ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleReopenMarket(game)}
                                                    className="text-[9px] font-black text-slate-400 hover:text-white uppercase tracking-wider underline underline-offset-4"
                                                >
                                                    Reopen
                                                </button>
                                            ) : null
                                        )}
                                    </div>

                                    <div className="bg-slate-950/60 rounded-2xl p-4 border border-white/5 text-center min-h-[110px] flex flex-col justify-center mb-4">
                                        {isRefunded ? (
                                            <div className="space-y-1">
                                                <p className="text-[9px] font-black text-sky-400 uppercase tracking-widest">No-Result Refund Policy</p>
                                                <p className="text-xl font-black text-sky-300 russo uppercase">NO RESULT</p>
                                                <p className="text-[9px] text-slate-400 font-mono">100% client stakes refunded</p>
                                            </div>
                                        ) : hasFinalWinner || isPartialAK ? (
                                            <>
                                                <p className="text-[9px] font-black text-emerald-500 uppercase tracking-widest mb-1">
                                                    {isPartialAK ? 'Open Digit (CSPRNG Locked)' : 'CSPRNG Verified Result'}
                                                </p>
                                                <p className="text-5xl font-black text-white russo gold-shimmer">{game.winningNumber}</p>
                                            </>
                                        ) : (
                                            <div className="space-y-1.5">
                                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                                                    {isOpen ? 'Booking Window Active' : 'Auto-Draw Queue'}
                                                </p>
                                                <p className="text-xs font-mono text-amber-400 font-bold">
                                                    {isOpen
                                                        ? `Auto-draws at ${formatTime12h(game.drawTime)} PKT`
                                                        : 'Ready for CSPRNG Draw'}
                                                </p>
                                                <p className="text-[9px] text-slate-500">Manual entry disabled (anti-tamper)</p>
                                            </div>
                                        )}
                                    </div>

                                    {(game.totalPool ?? 0) > 0 && (
                                        <div className="flex justify-between items-center text-[10px] font-mono bg-slate-950/40 px-3 py-2 rounded-xl border border-white/5 mb-2">
                                            <span className="text-slate-400">Net Pool: PKR {(game.netPool ?? Math.max(0, (game.totalPool || 0) - (game.dealerCommissionPool || 0))).toLocaleString()}</span>
                                            <span className="text-amber-400 font-bold">10%: {(game.commissionPool ?? Math.round(((game.netPool ?? game.totalPool) || 0) * 0.1 * 100) / 100).toLocaleString()}</span>
                                        </div>
                                    )}

                                    <div className="mt-auto pt-2">
                                        {!hasFinalWinner && !isPartialAK && !isRefunded ? (
                                            <button 
                                                type="button"
                                                disabled={isOpen || isRunningThisDraw}
                                                onClick={() => handleRunAutoDraw(game)} 
                                                className="w-full py-4 rounded-xl bg-amber-500 text-slate-950 font-black text-xs uppercase tracking-widest hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 transition-all shadow-lg shadow-amber-500/10"
                                            >
                                                {isRunningThisDraw ? 'DRAWING...' : isOpen ? 'CLOSE MARKET TO AUTO-DRAW' : 'RUN AUTO-DRAW NOW'}
                                            </button>
                                        ) : isPayoutApproved || isRefunded ? (
                                            <button
                                                type="button"
                                                onClick={() => { setActiveTab('secondWallet'); setSecondReportSubTab('audits'); }}
                                                className={`w-full py-3.5 rounded-xl border font-black text-[10px] uppercase tracking-widest transition-all ${
                                                    isRefunded
                                                        ? 'bg-sky-500/10 border-sky-500/20 text-sky-400 hover:bg-sky-500/20'
                                                        : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20'
                                                }`}
                                            >
                                                {isRefunded ? 'REFUNDED · VIEW AUDIT PROOF' : 'LOCKED · VIEW AUDIT PROOF'}
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                disabled={isPartialAK}
                                                onClick={() => handleApprovePayouts(game)}
                                                className="w-full py-3.5 rounded-xl bg-emerald-600 text-white font-black text-[10px] uppercase tracking-widest disabled:bg-slate-800 disabled:text-slate-500"
                                            >
                                                {isPartialAK ? 'AWAITING AKC DRAW' : 'FINALIZE SETTLEMENT'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {activeTab === 'dealers' && (
                <div className="animate-fade-in space-y-6">
                    <div className="flex justify-between items-center">
                        <h3 className="text-xl font-black text-white russo uppercase tracking-tighter">Dealers Control</h3>
                        <button onClick={() => { setSelectedDealer(undefined); setIsDealerModalOpen(true); }} className="bg-red-600 text-white px-8 py-3 rounded-xl font-black text-xs uppercase tracking-widest">Add Dealer Node</button>
                    </div>
                    <div className="bg-slate-900/40 rounded-[2rem] sm:rounded-[2.5rem] border border-white/5 overflow-x-auto">
                        <table className="w-full text-left min-w-[680px]">
                            <thead className="bg-white/5">
                                <tr>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Dealer Node</th>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Comm %</th>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest text-right">Liquidity</th>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                                {dealers.map((dealer: Dealer) => (
                                    <tr key={dealer.id} className="hover:bg-white/[0.02]">
                                        <td className="p-5 sm:p-6">
                                            <div className="flex items-center gap-4">
                                                <div className="w-10 h-10 rounded-xl bg-slate-950 border border-white/10 flex items-center justify-center font-black text-red-500 russo shrink-0">{dealer.name.charAt(0)}</div>
                                                <div>
                                                    <p className="font-bold text-white uppercase tracking-widest text-sm">{dealer.name}</p>
                                                    <p className="text-[10px] text-slate-500 font-mono">ID: {dealer.id}</p>
                                                    <div className="mt-1 inline-flex items-center gap-1.5 bg-slate-950/90 border border-white/10 px-2 py-0.5 rounded-md text-[10px] font-mono">
                                                        <span className="text-slate-500 uppercase text-[9px] font-sans font-bold">Pass:</span>
                                                        <span className="text-amber-300 font-bold select-all">{dealer.password || '—'}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="p-5 sm:p-6 text-emerald-500 font-black">{dealer.commissionRate}%</td>
                                        <td className="p-5 sm:p-6 text-right font-mono text-white">PKR {dealer.wallet.toLocaleString()}</td>
                                        <td className="p-5 sm:p-6 text-right space-x-4 whitespace-nowrap">
                                            <button type="button" onClick={() => { setSelectedDealer(dealer); setIsFundingModalOpen(true); }} className="text-[10px] font-black text-amber-500 hover:text-white uppercase tracking-widest underline underline-offset-4">Funding</button>
                                            <button type="button" onClick={() => setViewingLedger({ id: dealer.id, name: dealer.name, type: 'dealer', ledger: dealer.ledger || [] })} className="text-[10px] font-black text-sky-500 hover:text-white uppercase tracking-widest underline underline-offset-4">Ledger</button>
                                            <button type="button" onClick={() => { setSelectedDealer(dealer); setIsDealerModalOpen(true); }} className="text-[10px] font-black text-red-500 hover:text-red-400 uppercase tracking-widest">Config</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {activeTab === 'users' && (
                <div className="animate-fade-in space-y-6">
                    <h3 className="text-xl font-black text-white russo uppercase tracking-tighter">Global User Registry</h3>
                    <div className="bg-slate-900/40 rounded-[2rem] sm:rounded-[2.5rem] border border-white/5 overflow-x-auto">
                        <table className="w-full text-left min-w-[680px]">
                            <thead className="bg-white/5">
                                <tr>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">User Node</th>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest">Yield/Comm</th>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest text-right">Funds</th>
                                    <th className="p-5 sm:p-6 text-[10px] font-black text-slate-500 uppercase tracking-widest text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                                {users.map((user: User) => (
                                    <tr key={user.id} className="hover:bg-white/[0.02]">
                                        <td className="p-5 sm:p-6">
                                            <p className="font-bold text-white uppercase tracking-widest text-sm">{user.name}</p>
                                            <p className="text-[10px] text-slate-500 font-mono">ID: {user.id} | D: {user.dealerId}</p>
                                            <div className="mt-1 inline-flex items-center gap-1.5 bg-slate-950/90 border border-white/10 px-2 py-0.5 rounded-md text-[10px] font-mono">
                                                <span className="text-slate-500 uppercase text-[9px] font-sans font-bold">Pass:</span>
                                                <span className="text-amber-300 font-bold select-all">{user.password || '—'}</span>
                                            </div>
                                        </td>
                                        <td className="p-5 sm:p-6">
                                            <div className="flex gap-4 text-[10px] font-black uppercase tracking-widest">
                                                <span className="text-amber-500">2D: {user.prizeRates?.twoDigit ?? 0}</span>
                                                <span className="text-sky-500">{user.commissionRate}%</span>
                                            </div>
                                        </td>
                                        <td className="p-5 sm:p-6 text-right font-mono text-white">PKR {user.wallet.toLocaleString()}</td>
                                        <td className="p-5 sm:p-6 text-right space-x-4 whitespace-nowrap">
                                            <button type="button" onClick={() => setViewingLedger({ id: user.id, name: user.name, type: 'user', ledger: user.ledger || [] })} className="text-[10px] font-black text-sky-500 hover:text-white uppercase tracking-widest underline underline-offset-4">Ledger</button>
                                            <button type="button" onClick={() => { setSelectedUser(user); setIsUserModalOpen(true); }} className="text-[10px] font-black text-red-500 hover:text-white uppercase tracking-widest">Edit</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* MODALS */}
            <Modal isOpen={isLimitModalOpen} onClose={() => setIsLimitModalOpen(false)} title="Set Betting Limit">
                <LimitForm onSave={handleSaveLimit} />
            </Modal>

            <Modal isOpen={isDealerModalOpen} onClose={() => setIsDealerModalOpen(false)} title={selectedDealer ? "Configure Dealer" : "Authorize New Node"}>
                <DealerForm dealer={selectedDealer} onClose={() => setIsDealerModalOpen(false)} onSave={onSaveDealer} />
            </Modal>

            <Modal isOpen={isFundingModalOpen} onClose={() => setIsFundingModalOpen(false)} title={`Wallet Access: ${selectedDealer?.name}`} themeColor="amber">
                <DealerFundingForm 
                    dealer={selectedDealer} 
                    onTopUp={async (amt) => { if (selectedDealer) await topUpDealerWallet(selectedDealer.id, amt); await refreshAnalyticalData(true); setIsFundingModalOpen(false); }} 
                    onWithdraw={async (amt) => { if (selectedDealer) await withdrawFromDealerWallet(selectedDealer.id, amt); await refreshAnalyticalData(true); setIsFundingModalOpen(false); }} 
                />
            </Modal>

            <Modal isOpen={isUserModalOpen} onClose={() => setIsUserModalOpen(false)} title="Edit User Node">
                <UserForm user={selectedUser} onClose={() => setIsUserModalOpen(false)} onSave={async (u, id) => {
                    await fetchWithAuth(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(u) });
                    await refreshAnalyticalData(true);
                }} />
            </Modal>

            <Modal isOpen={isGameConfigModalOpen} onClose={() => setIsGameConfigModalOpen(false)} title="Market Configuration">
                <GameConfigForm 
                    game={selectedGameForConfig} 
                    onSave={async (id, data) => {
                        await fetchWithAuth(`/api/admin/games/${id}`, { method: 'PUT', body: JSON.stringify(data) });
                        await refreshAnalyticalData(true);
                        setIsGameConfigModalOpen(false);
                    }} 
                />
            </Modal>

            <Modal
                isOpen={!!viewingLedger}
                onClose={() => setViewingLedger(null)}
                title={`${viewingLedger?.type === 'admin' ? 'Admin Main Wallet' : viewingLedger?.type === 'user' ? 'User' : 'Dealer'} Ledger Trace: ${viewingLedger?.name || ''}`}
                size="xl"
            >
                <div className="space-y-4">
                    {viewingLedger?.type === 'admin' && (
                        <div className="bg-slate-950/80 border border-white/10 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 font-mono text-xs tabular-nums">
                            <div>
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest block">Main Admin Wallet</span>
                                <strong className="text-white text-base">PKR {Number(mainAdminWalletBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                            </div>
                            <div>
                                <span className="text-[9px] font-black text-sky-400 uppercase tracking-widest block">Game Collection Wallet</span>
                                <strong className="text-sky-300 text-base">PKR {Number(secondWalletBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                            </div>
                            <div className="sm:text-right">
                                <span className="text-[9px] font-black text-amber-400 uppercase tracking-widest block">Commission Wallet</span>
                                <strong className="text-amber-300 text-base">PKR {Number(commissionWalletBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                            </div>
                        </div>
                    )}
                    <div className="bg-slate-950/60 border border-white/10 rounded-2xl px-3 py-2.5 sm:p-4 space-y-2">
                        <div className="flex flex-nowrap items-center justify-between gap-2">
                            <span className={`px-2.5 sm:px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0 ${
                                ledgerDate
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            }`}>
                                {ledgerDate ? `Archive: ${ledgerDate}` : 'Current Daily Cycle'}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                                <input
                                    type="date"
                                    max={getTodayDateString()}
                                    value={ledgerDate}
                                    onChange={e => setLedgerDate(e.target.value)}
                                    className="w-[132px] sm:w-auto bg-slate-900 border border-white/10 rounded-xl px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs text-white focus:outline-none focus:border-red-500/50"
                                    aria-label="Filter account ledger by date"
                                />
                                {ledgerDate && (
                                    <button
                                        type="button"
                                        onClick={() => setLedgerDate('')}
                                        className="hidden sm:inline-flex px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Current Cycle
                                    </button>
                                )}
                            </div>
                        </div>
                        {ledgerDate && (
                            <div className="flex sm:hidden justify-end">
                                <button
                                    type="button"
                                    onClick={() => setLedgerDate('')}
                                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                >
                                    Current Cycle
                                </button>
                            </div>
                        )}
                    </div>
                    {(() => {
                        const liveRows = viewingLedger?.type === 'admin'
                            ? (admin?.ledger || viewingLedger?.ledger || [])
                            : viewingLedger?.type === 'user'
                                ? ((users || []).find((u: User) => u.id === viewingLedger?.id)?.ledger || viewingLedger?.ledger || [])
                                : ((dealers || []).find((d: Dealer) => d.id === viewingLedger?.id)?.ledger || viewingLedger?.ledger || []);
                        const rows = ledgerDate ? (archiveAccountLedger || []) : liveRows;
                        const reversedRows = [...rows].reverse();
                        const totalCredits = Math.round(rows.reduce((s: number, e: LedgerEntry) => s + (Number(e.credit) || 0), 0) * 100) / 100;
                        const totalDebits = Math.round(rows.reduce((s: number, e: LedgerEntry) => s + (Number(e.debit) || 0), 0) * 100) / 100;
                        const fallbackMain = !ledgerDate ? secondWalletReport?.walletLedgers?.mainAdmin : undefined;
                        const currentBalFallback = viewingLedger?.type === 'admin' ? Number(mainAdminWalletBalance) : 0;
                        const openingBal = rows.length > 0
                            ? Math.round(((Number(rows[0].balance) || 0) + (Number(rows[0].debit) || 0) - (Number(rows[0].credit) || 0)) * 100) / 100
                            : (fallbackMain?.openingBalance ?? currentBalFallback);
                        const closingBal = rows.length > 0
                            ? Math.round((Number(rows[rows.length - 1].balance) || 0) * 100) / 100
                            : (fallbackMain?.closingBalance ?? currentBalFallback);

                        return (
                            <div className="space-y-3">
                                {viewingLedger?.type === 'admin' && (
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px] tabular-nums">
                                        <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                            <span className="block text-[9px] text-slate-500 uppercase">Opening Bal</span>
                                            <strong className="text-slate-200">PKR {openingBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                        <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                            <span className="block text-[9px] text-slate-500 uppercase">Credits (+)</span>
                                            <strong className="text-emerald-400">+{totalCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                        <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                            <span className="block text-[9px] text-slate-500 uppercase">Debits (−)</span>
                                            <strong className="text-red-400">−{totalDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                        <div className="bg-slate-950/70 border border-white/20 rounded-xl p-3">
                                            <span className="block text-[9px] text-slate-400 uppercase">Closing Bal</span>
                                            <strong className="text-white">PKR {closingBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                    </div>
                                )}
                            <div className="bg-slate-950/50 rounded-2xl sm:rounded-3xl border border-white/5 overflow-hidden">
                                {/* Mobile list */}
                                <div className="md:hidden divide-y divide-white/5 font-mono text-[11px] tabular-nums">
                                    {isLoadingAccountLedger ? (
                                        <div className="p-10 text-center text-sky-400 uppercase tracking-widest animate-pulse">
                                            Loading ledger for {ledgerDate}...
                                        </div>
                                    ) : reversedRows.length === 0 ? (
                                        <div className="p-10 text-center text-slate-500 uppercase tracking-widest">
                                            {ledgerDate ? `No ledger entries recorded on ${ledgerDate}` : 'No ledger entries in current daily cycle yet'}
                                        </div>
                                    ) : reversedRows.map((e: LedgerEntry) => (
                                        <div key={e.id} className="p-3.5 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[10px] text-slate-400">{new Date(e.timestamp).toLocaleString()}</span>
                                                <span className="text-xs font-bold text-white">Bal: PKR {e.balance.toFixed(2)}</span>
                                            </div>
                                            <p className="text-white uppercase break-words leading-snug">{e.description}</p>
                                            <div className="flex items-center gap-4 text-[11px]">
                                                <span className={e.debit > 0 ? 'text-red-400 font-bold' : 'text-slate-600'}>
                                                    Debit: {e.debit > 0 ? `-${e.debit.toFixed(2)}` : '-'}
                                                </span>
                                                <span className={e.credit > 0 ? 'text-emerald-400 font-bold' : 'text-slate-600'}>
                                                    Credit: {e.credit > 0 ? `+${e.credit.toFixed(2)}` : '-'}
                                                </span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                {/* Desktop table */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full min-w-[600px] text-left font-mono text-[10px] tabular-nums">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="p-4 text-slate-500 uppercase">Timestamp</th>
                                                <th className="p-4 text-slate-500 uppercase">Narration</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Debit</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Credit</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Balance</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                            {isLoadingAccountLedger ? (
                                                <tr>
                                                    <td colSpan={5} className="p-12 text-center text-sky-400 uppercase tracking-widest animate-pulse">
                                                        Loading ledger for {ledgerDate}...
                                                    </td>
                                                </tr>
                                            ) : reversedRows.length === 0 ? (
                                                <tr>
                                                    <td colSpan={5} className="p-12 text-center text-slate-500 uppercase tracking-widest">
                                                        {ledgerDate ? `No ledger entries recorded on ${ledgerDate}` : 'No ledger entries in current daily cycle yet'}
                                                    </td>
                                                </tr>
                                            ) : reversedRows.map((e: LedgerEntry) => (
                                                <tr key={e.id}>
                                                    <td className="p-4 text-slate-400 whitespace-nowrap">{new Date(e.timestamp).toLocaleString()}</td>
                                                    <td className="p-4 text-white uppercase">{e.description}</td>
                                                    <td className="p-4 text-right text-red-400">{e.debit > 0 ? `-${e.debit.toFixed(2)}` : '-'}</td>
                                                    <td className="p-4 text-right text-emerald-400">{e.credit > 0 ? `+${e.credit.toFixed(2)}` : '-'}</td>
                                                    <td className="p-4 text-right font-bold text-white">PKR {e.balance.toFixed(2)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            </div>
                        );
                    })()}
                </div>
            </Modal>

            <Modal isOpen={isSecondLedgerOpen} onClose={() => setIsSecondLedgerOpen(false)} title="Game Collection Wallet Ledger" size="xl" themeColor="amber">
                <div className="space-y-4">
                    <div className="bg-slate-950/60 border border-white/10 rounded-2xl px-3 py-2.5 sm:p-4 space-y-2">
                        <div className="flex flex-nowrap items-center justify-between gap-2">
                            <span className={`px-2.5 sm:px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0 ${
                                secondWalletDate
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            }`}>
                                {secondWalletDate ? `Archive: ${secondWalletDate}` : 'Current Daily Cycle'}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                                <input
                                    type="date"
                                    max={getTodayDateString()}
                                    value={secondWalletDate}
                                    onChange={e => setSecondWalletDate(e.target.value)}
                                    className="w-[132px] sm:w-auto bg-slate-900 border border-white/10 rounded-xl px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs text-white focus:outline-none focus:border-sky-500/50"
                                    aria-label="Filter game collection wallet ledger by date"
                                />
                                {secondWalletDate && (
                                    <button
                                        type="button"
                                        onClick={() => setSecondWalletDate('')}
                                        className="hidden sm:inline-flex px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Current Cycle
                                    </button>
                                )}
                            </div>
                        </div>
                        {secondWalletDate && (
                            <div className="flex sm:hidden justify-end">
                                <button
                                    type="button"
                                    onClick={() => setSecondWalletDate('')}
                                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                >
                                    Current Cycle
                                </button>
                            </div>
                        )}
                    </div>
                    {(() => {
                        const txList = secondWalletDate
                            ? (secondWalletReport?.transactions || [])
                            : (secondWalletReport?.transactions || [...(admin?.secretLedger || [])].reverse());
                        const swSummary = secondWalletReport?.walletLedgers?.gameCollection;
                        const swCredits = swSummary?.totalCredits ?? Math.round(txList.reduce((s: number, e: any) => s + (Number(e.credit) || 0), 0) * 100) / 100;
                        const swDebits = swSummary?.totalDebits ?? Math.round(txList.reduce((s: number, e: any) => s + (Number(e.debit) || 0), 0) * 100) / 100;
                        const swOpening = swSummary?.openingBalance ?? (txList.length > 0
                            ? Math.round(((Number(txList[txList.length - 1].balance) || 0) + (Number(txList[txList.length - 1].debit) || 0) - (Number(txList[txList.length - 1].credit) || 0)) * 100) / 100
                            : Number(secondWalletBalance));
                        const swClosing = swSummary?.closingBalance ?? (txList.length > 0 ? Number(txList[0].balance) : swOpening);

                        return (
                            <div className="space-y-3">
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px] tabular-nums">
                                    <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                        <span className="block text-[9px] text-slate-500 uppercase">Opening Bal</span>
                                        <strong className="text-slate-200">PKR {swOpening.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                        <span className="block text-[9px] text-slate-500 uppercase">Credits (+)</span>
                                        <strong className="text-emerald-400">+{swCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                        <span className="block text-[9px] text-slate-500 uppercase">Debits (−)</span>
                                        <strong className="text-red-400">−{swDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="bg-slate-950/70 border border-sky-500/20 rounded-xl p-3">
                                        <span className="block text-[9px] text-sky-400 uppercase">Closing Bal</span>
                                        <strong className="text-sky-300">PKR {swClosing.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                </div>
                            <div className="bg-slate-950/50 rounded-2xl sm:rounded-3xl border border-white/5 overflow-hidden">
                                {/* Mobile list */}
                                <div className="md:hidden divide-y divide-white/5 font-mono text-[11px] tabular-nums">
                                    {isLoadingSecondReport ? (
                                        <div className="p-10 text-center text-sky-400 uppercase tracking-widest animate-pulse">
                                            Loading Game Collection entries for {secondWalletDate}...
                                        </div>
                                    ) : txList.length === 0 ? (
                                        <div className="p-10 text-center text-slate-500 uppercase tracking-widest">
                                            {secondWalletDate ? `No Game Collection transactions recorded on ${secondWalletDate}` : 'No Game Collection transactions in current daily cycle yet'}
                                        </div>
                                    ) : txList.map((e: any) => (
                                        <div key={e.id} className="p-3.5 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[10px] font-black text-sky-400 uppercase">{(e.txType || 'ENTRY').replace(/_/g, ' ')}</span>
                                                <span className="text-[10px] text-slate-400">{new Date(e.timestamp).toLocaleString()}</span>
                                            </div>
                                            <p className="text-white uppercase break-words leading-snug">{e.description}</p>
                                            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                                                <div className="flex items-center gap-3">
                                                    <span className={Number(e.debit) > 0 ? 'text-red-400 font-bold' : 'text-slate-600'}>
                                                        Dr: {Number(e.debit) > 0 ? `-${Number(e.debit).toFixed(2)}` : '-'}
                                                    </span>
                                                    <span className={Number(e.credit) > 0 ? 'text-emerald-400 font-bold' : 'text-slate-600'}>
                                                        Cr: {Number(e.credit) > 0 ? `+${Number(e.credit).toFixed(2)}` : '-'}
                                                    </span>
                                                </div>
                                                <span className="font-bold text-sky-400">PKR {Number(e.balance).toFixed(2)}</span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                {/* Desktop table */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full min-w-[640px] text-left font-mono text-[10px] tabular-nums">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="p-4 text-slate-500 uppercase">Timestamp</th>
                                                <th className="p-4 text-slate-500 uppercase">Type</th>
                                                <th className="p-4 text-slate-500 uppercase">Narration</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Debit</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Credit</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Balance</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                            {isLoadingSecondReport ? (
                                                <tr>
                                                    <td colSpan={6} className="p-12 text-center text-sky-400 uppercase tracking-widest animate-pulse">
                                                        Loading Game Collection entries for {secondWalletDate}...
                                                    </td>
                                                </tr>
                                            ) : txList.length === 0 ? (
                                                <tr>
                                                    <td colSpan={6} className="p-12 text-center text-slate-500 uppercase tracking-widest">
                                                        {secondWalletDate ? `No Game Collection transactions recorded on ${secondWalletDate}` : 'No Game Collection transactions in current daily cycle yet'}
                                                    </td>
                                                </tr>
                                            ) : txList.map((e: any) => (
                                                <tr key={e.id}>
                                                    <td className="p-4 text-slate-400 whitespace-nowrap">{new Date(e.timestamp).toLocaleString()}</td>
                                                    <td className="p-4 text-sky-400 uppercase">{(e.txType || 'ENTRY').replace(/_/g, ' ')}</td>
                                                    <td className="p-4 text-white uppercase">{e.description}</td>
                                                    <td className="p-4 text-right text-red-400">{Number(e.debit) > 0 ? `-${Number(e.debit).toFixed(2)}` : '-'}</td>
                                                    <td className="p-4 text-right text-emerald-400">{Number(e.credit) > 0 ? `+${Number(e.credit).toFixed(2)}` : '-'}</td>
                                                    <td className="p-4 text-right font-bold text-sky-400">PKR {Number(e.balance).toFixed(2)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            </div>
                        );
                    })()}
                </div>
            </Modal>

            <Modal isOpen={isCommissionLedgerOpen} onClose={() => setIsCommissionLedgerOpen(false)} title="Commission Wallet Transaction Ledger" size="xl" themeColor="amber">
                <div className="space-y-4">
                    <div className="bg-slate-950/60 border border-white/10 rounded-2xl px-3 py-2.5 sm:p-4 space-y-2">
                        <div className="flex flex-nowrap items-center justify-between gap-2">
                            <span className={`px-2.5 sm:px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0 ${
                                secondWalletDate
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            }`}>
                                {secondWalletDate ? `Archive: ${secondWalletDate}` : 'Current Daily Cycle'}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                                <input
                                    type="date"
                                    max={getTodayDateString()}
                                    value={secondWalletDate}
                                    onChange={e => setSecondWalletDate(e.target.value)}
                                    className="w-[132px] sm:w-auto bg-slate-900 border border-white/10 rounded-xl px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs text-white focus:outline-none focus:border-amber-500/50"
                                    aria-label="Filter commission wallet ledger by date"
                                />
                                {secondWalletDate && (
                                    <button
                                        type="button"
                                        onClick={() => setSecondWalletDate('')}
                                        className="hidden sm:inline-flex px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                    >
                                        Current Cycle
                                    </button>
                                )}
                            </div>
                        </div>
                        {secondWalletDate && (
                            <div className="flex sm:hidden justify-end">
                                <button
                                    type="button"
                                    onClick={() => setSecondWalletDate('')}
                                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase tracking-widest"
                                >
                                    Current Cycle
                                </button>
                            </div>
                        )}
                    </div>
                    {(() => {
                        const commList = secondWalletDate
                            ? (secondWalletReport?.commissionTransactions || [])
                            : (secondWalletReport?.commissionTransactions || [...(admin?.commissionLedger || [])].reverse());
                        const cwSummary = secondWalletReport?.walletLedgers?.commission;
                        const cwCredits = cwSummary?.totalCredits ?? Math.round(commList.reduce((s: number, e: any) => s + (Number(e.credit) || 0), 0) * 100) / 100;
                        const cwDebits = cwSummary?.totalDebits ?? Math.round(commList.reduce((s: number, e: any) => s + (Number(e.debit) || 0), 0) * 100) / 100;
                        const cwOpening = cwSummary?.openingBalance ?? (commList.length > 0
                            ? Math.round(((Number(commList[commList.length - 1].balance) || 0) + (Number(commList[commList.length - 1].debit) || 0) - (Number(commList[commList.length - 1].credit) || 0)) * 100) / 100
                            : Number(commissionWalletBalance));
                        const cwClosing = cwSummary?.closingBalance ?? (commList.length > 0 ? Number(commList[0].balance) : cwOpening);

                        return (
                            <div className="space-y-3">
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px] tabular-nums">
                                    <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                        <span className="block text-[9px] text-slate-500 uppercase">Opening Bal</span>
                                        <strong className="text-slate-200">PKR {cwOpening.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                        <span className="block text-[9px] text-slate-500 uppercase">10% Earned (+)</span>
                                        <strong className="text-emerald-400">+{cwCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3">
                                        <span className="block text-[9px] text-slate-500 uppercase">To Main (−)</span>
                                        <strong className="text-red-400">−{cwDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                    <div className="bg-slate-950/70 border border-amber-500/20 rounded-xl p-3">
                                        <span className="block text-[9px] text-amber-400 uppercase">Closing Bal</span>
                                        <strong className="text-amber-300">PKR {cwClosing.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                    </div>
                                </div>
                            <div className="bg-slate-950/50 rounded-2xl sm:rounded-3xl border border-white/5 overflow-hidden">
                                {/* Mobile list */}
                                <div className="md:hidden divide-y divide-white/5 font-mono text-[11px] tabular-nums">
                                    {isLoadingSecondReport ? (
                                        <div className="p-10 text-center text-amber-400 uppercase tracking-widest animate-pulse">
                                            Loading Commission Wallet entries for {secondWalletDate}...
                                        </div>
                                    ) : commList.length === 0 ? (
                                        <div className="p-10 text-center text-slate-500 uppercase tracking-widest">
                                            {secondWalletDate ? `No Commission Wallet transactions recorded on ${secondWalletDate}` : 'No Commission Wallet transactions in current daily cycle yet'}
                                        </div>
                                    ) : commList.map((e: any) => (
                                        <div key={e.id} className="p-3.5 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[10px] font-black text-amber-400 uppercase">{(e.txType || 'ENTRY').replace(/_/g, ' ')}</span>
                                                <span className="text-[10px] text-slate-400">{new Date(e.timestamp).toLocaleString()}</span>
                                            </div>
                                            <p className="text-white uppercase break-words leading-snug">{e.description}</p>
                                            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                                                <div className="flex items-center gap-3">
                                                    <span className={Number(e.debit) > 0 ? 'text-red-400 font-bold' : 'text-slate-600'}>
                                                        Dr: {Number(e.debit) > 0 ? `-${Number(e.debit).toFixed(2)}` : '-'}
                                                    </span>
                                                    <span className={Number(e.credit) > 0 ? 'text-emerald-400 font-bold' : 'text-slate-600'}>
                                                        Cr: {Number(e.credit) > 0 ? `+${Number(e.credit).toFixed(2)}` : '-'}
                                                    </span>
                                                </div>
                                                <span className="font-bold text-amber-400">PKR {Number(e.balance).toFixed(2)}</span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                {/* Desktop table */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full min-w-[640px] text-left font-mono text-[10px] tabular-nums">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="p-4 text-slate-500 uppercase">Timestamp</th>
                                                <th className="p-4 text-slate-500 uppercase">Type</th>
                                                <th className="p-4 text-slate-500 uppercase">Narration</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Debit</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Credit</th>
                                                <th className="p-4 text-slate-500 uppercase text-right">Balance</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                            {isLoadingSecondReport ? (
                                                <tr>
                                                    <td colSpan={6} className="p-12 text-center text-amber-400 uppercase tracking-widest animate-pulse">
                                                        Loading Commission Wallet entries for {secondWalletDate}...
                                                    </td>
                                                </tr>
                                            ) : commList.length === 0 ? (
                                                <tr>
                                                    <td colSpan={6} className="p-12 text-center text-slate-500 uppercase tracking-widest">
                                                        {secondWalletDate ? `No Commission Wallet transactions recorded on ${secondWalletDate}` : 'No Commission Wallet transactions in current daily cycle yet'}
                                                    </td>
                                                </tr>
                                            ) : commList.map((e: any) => (
                                                <tr key={e.id}>
                                                    <td className="p-4 text-slate-400 whitespace-nowrap">{new Date(e.timestamp).toLocaleString()}</td>
                                                    <td className="p-4 text-amber-400 uppercase">{(e.txType || 'ENTRY').replace(/_/g, ' ')}</td>
                                                    <td className="p-4 text-white uppercase">{e.description}</td>
                                                    <td className="p-4 text-right text-red-400">{Number(e.debit) > 0 ? `-${Number(e.debit).toFixed(2)}` : '-'}</td>
                                                    <td className="p-4 text-right text-emerald-400">{Number(e.credit) > 0 ? `+${Number(e.credit).toFixed(2)}` : '-'}</td>
                                                    <td className="p-4 text-right font-bold text-amber-400">PKR {Number(e.balance).toFixed(2)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            </div>
                        );
                    })()}
                </div>
            </Modal>

        </div>
    );
};

// --- FORMS ---

const GameConfigForm: React.FC<{ game?: Game; onSave: (id: string, data: any) => Promise<void> }> = ({ game, onSave }) => {
    const [name, setName] = useState(game?.name || '');
    const [drawTime, setDrawTime] = useState(game?.drawTime || '');
    const [error, setError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    const inputClass = "w-full bg-slate-950/50 border border-white/5 rounded-2xl p-4 text-white text-sm outline-none focus:border-red-500/50";
    const labelClass = "block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!game) return;
        if (!name.trim()) { setError('Market name is required.'); return; }
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(drawTime.trim())) { setError('Draw time must be in 24-hour HH:MM format.'); return; }
        setError(null);
        setIsSaving(true);
        try {
            await onSave(game.id, { name: name.trim(), drawTime: drawTime.trim() });
        } catch (err: any) {
            setError(err?.message || 'Failed to update market config.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="flex justify-center mb-4">
                <img src={getDynamicLogo(name)} alt="Preview" className="w-24 h-24 rounded-full border-4 border-slate-800 shadow-2xl" />
            </div>
            <div>
                <label className={labelClass}>Market Name</label>
                <input type="text" value={name} onChange={e => setName(e.target.value)} className={inputClass} placeholder="e.g. Ali Baba" required />
            </div>
            <div>
                <label className={labelClass}>Draw Time (24h Format)</label>
                <input type="time" value={drawTime} onChange={e => setDrawTime(e.target.value)} className={inputClass} required />
            </div>
            {error && <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold">{error}</div>}
            <button 
                type="submit"
                disabled={isSaving}
                className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-xs transition-all shadow-lg shadow-red-900/20"
            >
                {isSaving ? 'Syncing...' : 'Sync Market Config'}
            </button>
        </form>
    );
};

const DealerFundingForm: React.FC<{ dealer?: Dealer; onTopUp: (amt: number) => Promise<void>; onWithdraw: (amt: number) => Promise<void> }> = ({ dealer, onTopUp, onWithdraw }) => {
    const [amount, setAmount] = useState<number | ''>('');
    const [error, setError] = useState<string | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const inputClass = "w-full bg-slate-950/50 border border-white/5 rounded-2xl p-4 text-white text-sm outline-none";
    const labelClass = "block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2";

    const execute = async (fn: (amt: number) => Promise<void>) => {
        const amt = Number(amount);
        if (!Number.isFinite(amt) || amt <= 0) {
            setError('Enter a valid amount greater than 0.');
            return;
        }
        setError(null);
        setIsProcessing(true);
        try {
            await fn(amt);
        } catch (err: any) {
            setError(err?.message || 'Wallet transaction failed.');
        } finally {
            setIsProcessing(false);
        }
    };

    return (
        <div className="space-y-6">
            <div className="p-4 bg-slate-950/50 rounded-2xl border border-white/5 flex justify-between items-center">
                <div>
                    <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Available Liquidity</p>
                    <p className="text-xl font-black text-white russo">PKR {dealer?.wallet.toLocaleString()}</p>
                </div>
            </div>
            <div>
                <label className={labelClass}>Transaction Amount (PKR)</label>
                <input 
                    type="number" 
                    min="0.01"
                    step="0.01"
                    value={amount} 
                    onChange={e => setAmount(e.target.value === '' ? '' : (Number.isFinite(parseFloat(e.target.value)) ? parseFloat(e.target.value) : ''))} 
                    placeholder="Enter amount..."
                    className={inputClass} 
                />
            </div>
            {error && <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold">{error}</div>}
            <div className="grid grid-cols-2 gap-4">
                <button 
                    type="button"
                    disabled={isProcessing}
                    onClick={() => execute(onTopUp)}
                    className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-xs transition-all shadow-lg shadow-emerald-900/20"
                >
                    Deposit
                </button>
                <button 
                    type="button"
                    disabled={isProcessing}
                    onClick={() => execute(onWithdraw)}
                    className="bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-xs transition-all shadow-lg shadow-red-900/20"
                >
                    Withdraw
                </button>
            </div>
        </div>
    );
};

const LimitForm: React.FC<{ onSave: (limit: Partial<NumberLimit>) => Promise<void> }> = ({ onSave }) => {
    const [gameType, setGameType] = useState<'2-digit' | '1-open' | '1-close'>('2-digit');
    const [numberValue, setNumberValue] = useState('');
    const [limitAmount, setLimitAmount] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    const inputClass = "w-full bg-slate-950/50 border border-white/5 rounded-2xl p-4 text-white text-sm outline-none";
    const labelClass = "block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const amt = parseFloat(limitAmount);
        const cleanNum = numberValue.trim();
        const isSingle = gameType === '1-open' || gameType === '1-close';
        if (isSingle ? !/^\d$/.test(cleanNum) : !/^\d{2}$/.test(cleanNum)) {
            setError(isSingle ? 'Enter a valid single digit (0-9).' : 'Enter a valid 2-digit number (00-99).');
            return;
        }
        if (!Number.isFinite(amt) || amt <= 0) {
            setError('Enter a valid max stake limit greater than 0.');
            return;
        }
        setError(null);
        setIsSaving(true);
        try {
            await onSave({ gameType, numberValue: cleanNum, limitAmount: amt });
        } catch (err: any) {
            setError(err?.message || 'Failed to save limit.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 gap-4">
                <div>
                    <label className={labelClass}>Game Type</label>
                    <select value={gameType} onChange={e => setGameType(e.target.value as any)} className={inputClass}>
                        <option value="2-digit">2 Digit</option>
                        <option value="1-open">1 Digit Open</option>
                        <option value="1-close">1 Digit Close</option>
                    </select>
                </div>
                <div>
                    <label className={labelClass}>Target Number</label>
                    <input 
                        type="text" 
                        value={numberValue} 
                        onChange={e => setNumberValue(e.target.value)} 
                        placeholder={gameType === '2-digit' ? 'e.g. 14' : 'e.g. 1'}
                        className={inputClass} 
                        required
                    />
                </div>
                <div>
                    <label className={labelClass}>Max Stake Limit (PKR)</label>
                    <input 
                        type="number" 
                        min="0.01"
                        step="0.01"
                        value={limitAmount} 
                        onChange={e => setLimitAmount(e.target.value)} 
                        className={inputClass} 
                        required
                    />
                </div>
            </div>
            {error && <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold">{error}</div>}
            <button 
                type="submit"
                disabled={isSaving}
                className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-xs"
            >
                {isSaving ? 'Saving...' : 'Authorize Limit'}
            </button>
        </form>
    );
};

const DealerForm: React.FC<{ dealer?: Dealer; onSave: (d: Dealer, originalId?: string) => Promise<void>; onClose: () => void }> = ({ dealer, onSave, onClose }) => {
    const emptyDealer = {
        id: '', name: '', password: '', area: '', contact: '', commissionRate: 10,
        prizeRates: { oneDigitOpen: 90, oneDigitClose: 90, twoDigit: 900 },
        wallet: 0, isRestricted: false, avatarUrl: ''
    };
    const [formData, setFormData] = useState<any>(dealer || emptyDealer);
    const [error, setError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        setFormData(dealer || emptyDealer);
        setError(null);
    }, [dealer?.id]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value, type } = e.target;
        const parsedVal = type === 'number' ? (value === '' ? '' : (Number.isFinite(parseFloat(value)) ? parseFloat(value) : '')) : value;
        if (name.startsWith('prizeRates.')) {
            const key = name.split('.')[1];
            setFormData({ ...formData, prizeRates: { ...formData.prizeRates, [key]: parsedVal } });
        } else {
            setFormData({ ...formData, [name]: parsedVal });
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setIsSaving(true);
        try {
            const payload = {
                ...formData,
                commissionRate: Number(formData.commissionRate) || 0,
                prizeRates: {
                    oneDigitOpen: Number(formData.prizeRates?.oneDigitOpen) || 0,
                    oneDigitClose: Number(formData.prizeRates?.oneDigitClose) || 0,
                    twoDigit: Number(formData.prizeRates?.twoDigit) || 0,
                }
            };
            await onSave(payload, dealer?.id);
            onClose();
        } catch (err: any) {
            setError(err?.message || 'Failed to save dealer profile.');
        } finally {
            setIsSaving(false);
        }
    };

    const inputClass = "w-full bg-slate-950/50 border border-white/5 rounded-2xl p-4 text-white text-sm outline-none";
    const labelClass = "block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 ml-1";

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div><label className={labelClass}>Login ID</label><input name="id" value={formData.id} onChange={handleChange} className={inputClass} disabled={!!dealer} required /></div>
                <div><label className={labelClass}>Display Name</label><input name="name" value={formData.name} onChange={handleChange} className={inputClass} required /></div>
                <div><label className={labelClass}>Password</label><input type="text" name="password" value={formData.password} onChange={handleChange} className={inputClass} required={!dealer} /></div>
                <div><label className={labelClass}>Comm. Rate (%)</label><input type="number" min="0" step="0.1" name="commissionRate" value={formData.commissionRate} onChange={handleChange} className={inputClass} required /></div>
            </div>
            <div className="bg-slate-950/40 p-6 rounded-3xl border border-white/5 space-y-4">
                <p className="text-[10px] font-black text-red-500 uppercase tracking-[0.3em]">Authorized Prize Multipliers</p>
                <div className="grid grid-cols-3 gap-4">
                    <div><label className={labelClass}>2 Digit</label><input type="number" min="0" step="0.1" name="prizeRates.twoDigit" value={formData.prizeRates?.twoDigit ?? 900} onChange={handleChange} className={inputClass} /></div>
                    <div><label className={labelClass}>1D Open</label><input type="number" min="0" step="0.1" name="prizeRates.oneDigitOpen" value={formData.prizeRates?.oneDigitOpen ?? 90} onChange={handleChange} className={inputClass} /></div>
                    <div><label className={labelClass}>1D Close</label><input type="number" min="0" step="0.1" name="prizeRates.oneDigitClose" value={formData.prizeRates?.oneDigitClose ?? 90} onChange={handleChange} className={inputClass} /></div>
                </div>
            </div>
            {error && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold">{error}</div>
            )}
            <div className="flex gap-3">
                <button type="button" disabled={isSaving} onClick={onClose} className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-black py-4 rounded-2xl transition-all uppercase tracking-widest text-xs">
                    Cancel
                </button>
                <button type="submit" disabled={isSaving} className="flex-[2] bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl transition-all uppercase tracking-widest text-xs shadow-xl shadow-red-900/20">
                    {isSaving ? 'Saving...' : dealer ? 'Sync Profile' : 'Authorize Dealer'}
                </button>
            </div>
        </form>
    );
};

const UserForm: React.FC<{ user?: User; onSave: (u: User, originalId?: string) => Promise<void>; onClose: () => void }> = ({ user, onSave, onClose }) => {
    const emptyUser = {
        id: '', name: '', password: '', commissionRate: 5,
        prizeRates: { oneDigitOpen: 80, oneDigitClose: 80, twoDigit: 800 }
    };
    const [formData, setFormData] = useState<any>(user || emptyUser);
    const [error, setError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        setFormData(user || emptyUser);
        setError(null);
    }, [user?.id]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value, type } = e.target;
        const parsedVal = type === 'number' ? (value === '' ? '' : (Number.isFinite(parseFloat(value)) ? parseFloat(value) : '')) : value;
        if (name.startsWith('prizeRates.')) {
            const key = name.split('.')[1];
            setFormData({ ...formData, prizeRates: { ...formData.prizeRates, [key]: parsedVal } });
        } else {
            setFormData({ ...formData, [name]: parsedVal });
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setIsSaving(true);
        try {
            const payload = {
                ...formData,
                commissionRate: Number(formData.commissionRate) || 0,
                prizeRates: {
                    oneDigitOpen: Number(formData.prizeRates?.oneDigitOpen) || 0,
                    oneDigitClose: Number(formData.prizeRates?.oneDigitClose) || 0,
                    twoDigit: Number(formData.prizeRates?.twoDigit) || 0,
                }
            };
            await onSave(payload, user?.id);
            onClose();
        } catch (err: any) {
            setError(err?.message || 'Failed to update user profile.');
        } finally {
            setIsSaving(false);
        }
    };

    const inputClass = "w-full bg-slate-950/50 border border-white/5 rounded-2xl p-4 text-white text-sm outline-none";
    const labelClass = "block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 ml-1";

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div><label className={labelClass}>User ID</label><input name="id" value={formData.id} className={inputClass} disabled /></div>
                <div><label className={labelClass}>Name</label><input name="name" value={formData.name} onChange={handleChange} className={inputClass} required /></div>
                <div><label className={labelClass}>Password</label><input type="text" name="password" value={formData.password || ''} onChange={handleChange} className={inputClass} /></div>
                <div><label className={labelClass}>Comm. Rate (%)</label><input type="number" min="0" step="0.1" name="commissionRate" value={formData.commissionRate} onChange={handleChange} className={inputClass} required /></div>
            </div>
            <div className="bg-slate-950/40 p-6 rounded-3xl border border-white/5 space-y-4">
                <p className="text-[10px] font-black text-amber-500 uppercase tracking-[0.3em]">User Specific Prize Overrides</p>
                <div className="grid grid-cols-3 gap-4">
                    <div><label className={labelClass}>2 Digit</label><input type="number" min="0" step="0.1" name="prizeRates.twoDigit" value={formData.prizeRates?.twoDigit ?? 800} onChange={handleChange} className={inputClass} /></div>
                    <div><label className={labelClass}>1D Open</label><input type="number" min="0" step="0.1" name="prizeRates.oneDigitOpen" value={formData.prizeRates?.oneDigitOpen ?? 80} onChange={handleChange} className={inputClass} /></div>
                    <div><label className={labelClass}>1D Close</label><input type="number" min="0" step="0.1" name="prizeRates.oneDigitClose" value={formData.prizeRates?.oneDigitClose ?? 80} onChange={handleChange} className={inputClass} /></div>
                </div>
            </div>
            {error && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold">{error}</div>
            )}
            <div className="flex gap-3">
                <button type="button" disabled={isSaving} onClick={onClose} className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-black py-4 rounded-2xl transition-all uppercase tracking-widest text-xs">
                    Cancel
                </button>
                <button type="submit" disabled={isSaving} className="flex-[2] bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl transition-all uppercase tracking-widest text-xs">
                    {isSaving ? 'Saving...' : 'Commit Updates'}
                </button>
            </div>
        </form>
    );
};

export default AdminPanel;
