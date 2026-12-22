import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, Suspense } from 'react';
import { Role, User, Dealer, Admin, Game, Bet, LedgerEntry, UserChangeRequest } from './types';
import { Icons } from './constants';
import { AuthProvider, useAuth } from './hooks/useAuth';

const LandingPage = React.lazy(() => import('./components/LandingPage'));
const AdminPanel = React.lazy(() => import('./components/AdminPanel'));
const DealerPanel = React.lazy(() => import('./components/DealerPanel'));
const UserPanel = React.lazy(() => import('./components/UserPanel'));

const Header: React.FC = () => {
    const { role, account, logout } = useAuth();
    if (!role || !account) return null;

    const roleStyles: { [key in Role]: string } = {
        [Role.Admin]: 'bg-red-500/10 text-red-400 border-red-500/20 shadow-[0_0_20px_rgba(239,68,68,0.1)]',
        [Role.Dealer]: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 shadow-[0_0_20px_rgba(16,185,129,0.1)]',
        [Role.User]: 'bg-amber-500/10 text-amber-400 border-amber-500/20 shadow-[0_0_20px_rgba(245,158,11,0.1)]',
    };

    const displayName = account.name || account.id || 'Account';

    return (
        <header className="sticky top-0 z-50 glass-panel border-b border-white/5 h-16 sm:h-[72px]">
            <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex justify-between items-center gap-2 sm:gap-4 h-full">
                <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 flex-1">
                    <div className="relative group shrink-0">
                        <div className="absolute -inset-1 bg-amber-500/30 rounded-full blur opacity-0 group-hover:opacity-100 transition duration-500"></div>
                        {role === Role.Admin ? (
                            <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-red-600 border-2 border-amber-500 shadow-[0_0_15px_rgba(239,68,68,0.5)] flex items-center justify-center group-hover:scale-110 transition-transform duration-500">
                                <span className="russo text-[10px] sm:text-xs text-white font-black tracking-tighter">GURU</span>
                            </div>
                        ) : account.avatarUrl ? (
                            <img src={account.avatarUrl} alt={displayName} className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-full object-cover border-2 border-amber-500/40" />
                        ) : (
                            <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-slate-900 border-2 border-amber-500/40 flex items-center justify-center">
                                <span className="russo text-base sm:text-xl text-amber-400">{displayName.charAt(0).toUpperCase()}</span>
                            </div>
                        )}
                    </div>

                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 sm:gap-2">
                            <h1 className="text-sm sm:text-xl font-black russo tracking-tight text-white whitespace-nowrap">
                                AKLASBELA <span className="text-amber-500">TV</span>
                            </h1>
                        </div>
                        <div className="flex items-center gap-1.5 sm:gap-2.5 mt-0.5 min-w-0">
                            <span className={`px-1.5 sm:px-2 py-0.5 rounded text-[8px] sm:text-[9px] font-black uppercase tracking-widest border shrink-0 ${roleStyles[role]}`}>{role}</span>
                            <span className="text-slate-200 sm:text-slate-300 text-[11px] sm:text-xs font-bold uppercase tracking-wider truncate" title={displayName}>
                                {displayName}
                            </span>
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-3 sm:gap-6 shrink-0">
                    {typeof account.wallet === 'number' && (
                        <div className="hidden md:flex flex-col items-end">
                            <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Total Liquidity</p>
                            <div className="flex items-center bg-slate-950/50 px-4 py-1.5 rounded-xl border border-white/5 shadow-inner">
                                <span className="font-black text-amber-500 text-lg font-mono tabular-nums">PKR {account.wallet.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                        </div>
                    )}
                    <button
                        onClick={logout}
                        className="min-h-[40px] bg-slate-900/80 border border-white/10 hover:border-red-500/40 hover:text-red-400 text-slate-300 text-[10px] font-black uppercase tracking-widest py-2 px-3 sm:px-5 rounded-xl transition-all duration-300 whitespace-nowrap"
                    >
                        Disconnect
                    </button>
                </div>
            </div>
        </header>
    );
};

const AppContent: React.FC = () => {
    const { role, account, loading, fetchWithAuth, verifyData, setAccount } = useAuth();
    const [users, setUsers] = useState<User[]>([]);
    const [dealers, setDealers] = useState<Dealer[]>([]);
    const [games, setGames] = useState<Game[]>([]);
    const [bets, setBets] = useState<Bet[]>([]);
    const [userRequests, setUserRequests] = useState<UserChangeRequest[]>([]);
    const [hasInitialFetched, setHasInitialFetched] = useState(false);
    const [apiError, setApiError] = useState<string | null>(null);
    const [isMaintenance, setIsMaintenance] = useState(false);

    const isFetchingPublicRef = useRef(false);
    const isFetchingPrivateRef = useRef(false);
    const lastPublicJsonRef = useRef<string>('');
    const lastPrivateJsonRef = useRef<string>('');

    const parseAllDates = (data: any) => {
        if (!data) return data;
        const parseLedger = (ledger: LedgerEntry[] = []) => ledger.map(e => ({...e, timestamp: new Date(e.timestamp)}));
        if (data.users && Array.isArray(data.users)) data.users = data.users.map((u: User) => u ? ({...u, ledger: parseLedger(u.ledger)}) : null).filter(Boolean);
        if (data.dealers && Array.isArray(data.dealers)) data.dealers = data.dealers.map((d: Dealer) => d ? ({...d, ledger: parseLedger(d.ledger)}) : null).filter(Boolean);
        if (data.bets && Array.isArray(data.bets)) data.bets = data.bets.map((b: Bet) => ({...b, timestamp: new Date(b.timestamp)}));
        if (data.account && data.account.ledger) data.account.ledger = parseLedger(data.account.ledger);
        if (data.account && data.account.secretLedger) data.account.secretLedger = parseLedger(data.account.secretLedger);
        return data;
    };

    const fetchPublicData = useCallback(async (force = false) => {
        if (isFetchingPublicRef.current && !force) return;
        isFetchingPublicRef.current = true;
        try {
            const token = localStorage.getItem('authToken');
            const headers: any = {};
            if (token) headers['Authorization'] = `Bearer ${token}`;

            const gamesResponse = await fetch('/api/games', { headers });
            const rawText = await gamesResponse.text();
            let data: any = null;
            try { data = rawText ? JSON.parse(rawText) : null; } catch (e) {}

            if (gamesResponse.ok && Array.isArray(data)) {
                if (force || rawText !== lastPublicJsonRef.current) {
                    lastPublicJsonRef.current = rawText;
                    setGames(data);
                }
                setApiError(null);
                setIsMaintenance(false);
            } else {
                setApiError(data?.message || `Server error: ${gamesResponse.status}`);
                setIsMaintenance(!!data?.maintenance);
            }
        } catch (e) {
            setApiError("Connection failure. Check node status.");
            setIsMaintenance(false);
        } finally {
            isFetchingPublicRef.current = false;
        }
    }, []);

    const fetchPrivateData = useCallback(async (force = false) => {
        if (!role) return;
        if (isFetchingPrivateRef.current && !force) return;
        isFetchingPrivateRef.current = true;
        try {
            const endpoint = role === Role.Admin ? '/api/admin/data' : (role === Role.Dealer ? '/api/dealer/data' : '/api/user/data');
            const response = await fetchWithAuth(endpoint);
            const rawText = await response.text();
            let data: any = null;
            try { data = rawText ? JSON.parse(rawText) : null; } catch (e) {}

            if (response.ok && data) {
                if (force || rawText !== lastPrivateJsonRef.current) {
                    lastPrivateJsonRef.current = rawText;
                    const parsedData = parseAllDates(data);
                    if (parsedData.account) setAccount(parsedData.account);
                    if (role === Role.Admin) {
                        setUsers(parsedData.users);
                        setDealers(parsedData.dealers);
                        setBets(parsedData.bets);
                        setUserRequests(Array.isArray(parsedData.userRequests) ? parsedData.userRequests : []);
                    } else if (role === Role.Dealer) {
                        setUsers(parsedData.users);
                        setBets(parsedData.bets);
                        setUserRequests(Array.isArray(parsedData.userRequests) ? parsedData.userRequests : []);
                    } else {
                        setBets(parsedData.bets);
                        setUserRequests([]);
                    }
                }
                setHasInitialFetched(true);
            } else if (data) {
                setApiError(data.message);
                setIsMaintenance(!!data.maintenance);
            }
        } catch (error) {
            console.error("Private fetch error", error);
        } finally {
            isFetchingPrivateRef.current = false;
        }
    }, [role, fetchWithAuth, setAccount]);

    useEffect(() => {
        if (!loading && verifyData) {
            const parsed = parseAllDates(verifyData);
            if (parsed.users) setUsers(parsed.users);
            if (parsed.dealers) setDealers(parsed.dealers);
            if (parsed.bets) setBets(parsed.bets);
            if (Array.isArray(parsed.userRequests)) setUserRequests(parsed.userRequests);
            setHasInitialFetched(true);
        }
    }, [loading, verifyData]);

    useEffect(() => {
        fetchPublicData(true);
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') fetchPublicData(false);
        }, 10000);
        const handleVisible = () => {
            if (document.visibilityState === 'visible') fetchPublicData(false);
        };
        document.addEventListener('visibilitychange', handleVisible);
        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', handleVisible);
        };
    }, [fetchPublicData]);

    useEffect(() => {
        if (role) {
            lastPrivateJsonRef.current = '';
            if (!hasInitialFetched) fetchPrivateData(true);
            const interval = setInterval(() => {
                if (document.visibilityState === 'visible') fetchPrivateData(false);
            }, 12000);
            const handleVisible = () => {
                if (document.visibilityState === 'visible') fetchPrivateData(false);
            };
            document.addEventListener('visibilitychange', handleVisible);
            return () => {
                clearInterval(interval);
                document.removeEventListener('visibilitychange', handleVisible);
            };
        } else {
            lastPrivateJsonRef.current = '';
            setHasInitialFetched(false);
            setUsers([]); setBets([]); setDealers([]); setUserRequests([]);
        }
    }, [role, fetchPrivateData]);

    useLayoutEffect(() => {
        if (loading || !role || !account) return;
        const resetToTop = () => {
            if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
            }
            window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
            document.documentElement.scrollTop = 0;
            document.body.scrollTop = 0;
        };
        resetToTop();
        const rafId = window.requestAnimationFrame(resetToTop);
        const timerId = window.setTimeout(resetToTop, 80);
        return () => {
            window.cancelAnimationFrame(rafId);
            window.clearTimeout(timerId);
        };
    }, [loading, role, account?.id]);

    const placeBet = async (d: any) => { 
        await fetchWithAuth('/api/user/bets', { method: 'POST', body: JSON.stringify(d) }); 
        await Promise.all([fetchPublicData(true), fetchPrivateData(true)]);
    };

    const placeBetAsDealer = async (d: any) => { 
        await fetchWithAuth('/api/dealer/bets/bulk', { method: 'POST', body: JSON.stringify(d) }); 
        await Promise.all([fetchPublicData(true), fetchPrivateData(true)]);
    };
    
    const onSaveUser = async (u: any, o: any, i: any) => {
        const method = o ? 'PUT' : 'POST';
        const url = o ? `/api/dealer/users/${o}` : '/api/dealer/users';
        const response = await fetchWithAuth(url, { method, body: JSON.stringify(o ? u : { userData: u, initialDeposit: i }) });
        const payload = await response.json().catch(() => ({}));
        await fetchPrivateData(true);
        return payload;
    };

    const onCancelUserRequest = async (requestId: string) => {
        const response = await fetchWithAuth(`/api/dealer/user-requests/${requestId}/cancel`, { method: 'POST' });
        const payload = await response.json().catch(() => ({}));
        await fetchPrivateData(true);
        return payload;
    };

    const onApproveUserRequest = async (requestId: string, adminNote?: string) => {
        const response = await fetchWithAuth(`/api/admin/user-requests/${requestId}/approve`, {
            method: 'POST',
            body: JSON.stringify({ adminNote: adminNote || '' })
        });
        const payload = await response.json().catch(() => ({}));
        await fetchPrivateData(true);
        return payload;
    };

    const onRejectUserRequest = async (requestId: string, adminNote?: string) => {
        const response = await fetchWithAuth(`/api/admin/user-requests/${requestId}/reject`, {
            method: 'POST',
            body: JSON.stringify({ adminNote: adminNote || '' })
        });
        const payload = await response.json().catch(() => ({}));
        await fetchPrivateData(true);
        return payload;
    };

    if (loading) return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-slate-950">
            <div className="relative w-20 h-20 mb-8">
                <div className="absolute inset-0 border-4 border-amber-500/20 rounded-full"></div>
                <div className="absolute inset-0 border-4 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
            </div>
            <div className="russo text-amber-500 text-lg md:text-xl tracking-[0.4em] animate-pulse uppercase">
                Synchronizing Nodes...
            </div>
        </div>
    );

    return (
        <div className="min-h-screen flex flex-col relative bg-slate-950">
            {apiError && (
                <div className={`fixed top-0 left-0 w-full z-[999] ${isMaintenance ? 'bg-red-600' : 'bg-amber-600'} text-white text-[10px] font-black uppercase tracking-[0.4em] py-2 text-center shadow-2xl`}>
                    <span className="mr-4">{isMaintenance ? 'SYSTEM OFFLINE' : 'NODE STATUS'}</span>
                    <span className="opacity-80">|</span>
                    <span className="ml-4">{apiError}</span>
                </div>
            )}
            
            <Suspense fallback={
                <div className="min-h-screen flex flex-col items-center justify-center bg-slate-950">
                    <div className="w-12 h-12 border-4 border-amber-500/20 border-t-amber-500 rounded-full animate-spin mb-4" />
                    <p className="text-xs font-mono uppercase tracking-[0.25em] text-amber-400">Loading Module...</p>
                </div>
            }>
                {!role || !account ? (
                    <LandingPage games={games} />
                ) : (
                    <>
                        <Header />
                        <main className={`flex-grow pb-8 sm:pb-12 relative ${apiError ? 'pt-10' : ''}`}>
                            {role === Role.User && (
                                <UserPanel
                                    user={account as User}
                                    games={games}
                                    bets={bets}
                                    placeBet={placeBet}
                                    onRefreshData={async () => { await Promise.all([fetchPublicData(true), fetchPrivateData(true)]); }}
                                />
                            )}
                            {role === Role.Dealer && (
                                <DealerPanel 
                                    dealer={account as Dealer} users={users} 
                                    onSaveUser={onSaveUser} 
                                    userRequests={userRequests}
                                    onCancelUserRequest={onCancelUserRequest}
                                    topUpUserWallet={async (id, amt) => { await fetchWithAuth('/api/dealer/topup/user', { method: 'POST', body: JSON.stringify({ userId: id, amount: amt }) }); await fetchPrivateData(true); }} 
                                    withdrawFromUserWallet={async (id, amt) => { await fetchWithAuth('/api/dealer/withdraw/user', { method: 'POST', body: JSON.stringify({ userId: id, amount: amt }) }); await fetchPrivateData(true); }} 
                                    toggleAccountRestriction={async (id) => { await fetchWithAuth(`/api/dealer/users/${id}/toggle-restriction`, { method: 'PUT' }); await fetchPrivateData(true); }} 
                                    bets={bets} games={games} placeBetAsDealer={placeBetAsDealer} isLoaded={hasInitialFetched}
                                    onRefreshData={async () => { await Promise.all([fetchPublicData(true), fetchPrivateData(true)]); }}
                                />
                            )}
                            {role === Role.Admin && (
                                <AdminPanel 
                                    admin={account as Admin} dealers={dealers} 
                                    onSaveDealer={async (d: Dealer, o?: string) => { const url = o ? `/api/admin/dealers/${o}` : '/api/admin/dealers'; await fetchWithAuth(url, { method: o ? 'PUT' : 'POST', body: JSON.stringify(d) }); await fetchPrivateData(true); }} 
                                    users={users} games={games} bets={bets}
                                    userRequests={userRequests}
                                    onApproveUserRequest={onApproveUserRequest}
                                    onRejectUserRequest={onRejectUserRequest}
                                    runAutoDraw={async (id: string) => {
                                        const res = await fetchWithAuth(`/api/admin/games/${id}/auto-draw`, { method: 'POST' });
                                        const data = await res.json();
                                        await Promise.all([fetchPublicData(true), fetchPrivateData(true)]);
                                        return data;
                                    }}
                                    closeMarket={async (id: string) => {
                                        await fetchWithAuth(`/api/admin/games/${id}/close-market`, { method: 'POST' });
                                        await Promise.all([fetchPublicData(true), fetchPrivateData(true)]);
                                    }}
                                    reopenMarket={async (id: string) => {
                                        await fetchWithAuth(`/api/admin/games/${id}/reopen-market`, { method: 'POST' });
                                        await Promise.all([fetchPublicData(true), fetchPrivateData(true)]);
                                    }}
                                    approvePayouts={async (id: string) => { await fetchWithAuth(`/api/admin/games/${id}/approve-payouts`, { method: 'POST' }); await Promise.all([fetchPublicData(true), fetchPrivateData(true)]); }}
                                    toggleGameVisibility={async (id: string) => { await fetchWithAuth(`/api/admin/games/${id}/toggle-visibility`, { method: 'PUT' }); await fetchPublicData(true); }}
                                    topUpDealerWallet={async (id: string, amt: number) => { await fetchWithAuth('/api/admin/topup/dealer', { method: 'POST', body: JSON.stringify({ dealerId: id, amount: amt }) }); await fetchPrivateData(true); }}
                                    withdrawFromDealerWallet={async (id: string, amt: number) => { await fetchWithAuth('/api/admin/withdraw/dealer', { method: 'POST', body: JSON.stringify({ dealerId: id, amount: amt }) }); await fetchPrivateData(true); }}
                                    onRefreshData={async () => { await Promise.all([fetchPublicData(true), fetchPrivateData(true)]); }} 
                                />
                            )}
                        </main>
                    </>
                )}
            </Suspense>
        </div>
    );
};

function App() { return (<AuthProvider><AppContent /></AuthProvider>); }
export default App;