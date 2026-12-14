
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Dealer, User, PrizeRates, LedgerEntry, Bet, Game, SubGameType } from '../types';
import { Icons } from '../constants';
import { useCountdown } from '../hooks/useCountdown';
import { useAuth } from '../hooks/useAuth';

const formatTime12h = (time24: string) => {
    if (!time24) return '';
    const [hours, minutes] = time24.split(':').map(Number);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hours12 = hours % 12 || 12;
    return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${ampm}`;
};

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
        <div className={`fixed top-4 right-4 z-[100] p-4 rounded-lg shadow-2xl border flex items-center gap-3 animate-slide-in max-w-[90vw] sm:max-w-md ${
            type === 'success' ? 'bg-emerald-900 border-emerald-500 text-emerald-50' : 'bg-red-900 border-red-500 text-red-50'
        }`}>
            <span className="text-xl shrink-0">{type === 'success' ? '✅' : '⚠️'}</span>
            <span className="font-semibold text-sm">{message}</span>
            <button onClick={onClose} className="ml-auto opacity-50 hover:opacity-100 p-1">{Icons.close}</button>
        </div>
    );
};

const LedgerTable: React.FC<{
    entries: LedgerEntry[];
    fetchArchive?: (dateQuery: string) => Promise<LedgerEntry[]>;
    resetKey?: string;
}> = ({ entries, fetchArchive, resetKey }) => {
    const [selectedDate, setSelectedDate] = useState('');
    const [archiveEntries, setArchiveEntries] = useState<LedgerEntry[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);

    useEffect(() => {
        setSelectedDate('');
        setArchiveEntries(null);
        setIsLoadingArchive(false);
    }, [resetKey]);

    useEffect(() => {
        let cancelled = false;
        if (!selectedDate || !fetchArchive) {
            setArchiveEntries(null);
            setIsLoadingArchive(false);
            return;
        }
        const load = async () => {
            setIsLoadingArchive(true);
            try {
                const list = await fetchArchive(buildDateQuery(selectedDate));
                if (!cancelled) setArchiveEntries(list);
            } catch (e) {
                if (!cancelled) setArchiveEntries([]);
            } finally {
                if (!cancelled) setIsLoadingArchive(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [selectedDate, fetchArchive]);

    const displayedEntries = useMemo(() => {
        const source = selectedDate ? (archiveEntries || []) : (Array.isArray(entries) ? entries : []);
        return [...source].reverse();
    }, [selectedDate, archiveEntries, entries]);

    return (
        <div className="space-y-3">
            {fetchArchive && (
                <div className="bg-slate-800/50 p-3 rounded-xl border border-slate-700 flex flex-wrap items-center justify-between gap-3">
                    <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border ${
                        selectedDate
                            ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {selectedDate ? `Archive: ${selectedDate}` : 'Current Daily Cycle'}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                        <input
                            type="date"
                            max={getTodayDateString()}
                            value={selectedDate}
                            onChange={e => setSelectedDate(e.target.value)}
                            className="bg-slate-900 text-white px-3 py-1.5 rounded-lg text-xs border border-slate-700 font-bold uppercase tracking-wider"
                            aria-label="Filter ledger by date"
                        />
                        {selectedDate && (
                            <button
                                type="button"
                                onClick={() => setSelectedDate('')}
                                className="bg-slate-700 hover:bg-slate-600 text-white px-3 py-1.5 rounded-lg font-black text-[10px] uppercase tracking-widest transition-all"
                            >
                                Current Cycle
                            </button>
                        )}
                    </div>
                </div>
            )}
            <div className="bg-slate-900/50 rounded-lg overflow-hidden border border-slate-700">
                <div className="overflow-y-auto max-h-[60vh] mobile-scroll-x">
                    <table className="w-full text-left min-w-[600px]">
                        <thead className="bg-slate-800/50 sticky top-0 backdrop-blur-sm">
                            <tr>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Date</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Description</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Debit</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Credit</th>
                                <th className="p-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Balance</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                            {isLoadingArchive ? (
                                <tr>
                                    <td colSpan={5} className="p-8 text-center text-cyan-400 font-bold text-xs uppercase tracking-widest animate-pulse">
                                        Loading entries for {selectedDate}...
                                    </td>
                                </tr>
                            ) : displayedEntries.length > 0 ? displayedEntries.map(entry => (
                                <tr key={entry.id} className="hover:bg-emerald-500/10 text-sm transition-colors">
                                    <td className="p-3 text-slate-400 whitespace-nowrap">{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : 'N/A'}</td>
                                    <td className="p-3 text-white">{entry.description}</td>
                                    <td className="p-3 text-right text-red-400 font-mono">{entry.debit > 0 ? entry.debit.toFixed(2) : '-'}</td>
                                    <td className="p-3 text-right text-green-400 font-mono">{entry.credit > 0 ? entry.credit.toFixed(2) : '-'}</td>
                                    <td className="p-3 text-right font-semibold text-white font-mono">{entry.balance.toFixed(2)}</td>
                                </tr>
                            )) : (
                                <tr>
                                    <td colSpan={5} className="p-8 text-center text-slate-500">
                                        {selectedDate ? `No ledger entries recorded on ${selectedDate}.` : 'No records in current daily cycle yet.'}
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
    onSave: (user: User, originalId?: string, initialDeposit?: number) => Promise<void>; 
    onCancel: () => void; 
    dealerPrizeRates: PrizeRates, 
    dealerId: string;
    showToast: (msg: string, type: 'success' | 'error') => void 
}> = ({ user, users, onSave, onCancel, dealerId, showToast }) => {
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

        const activePass = user ? (password || user.password) : password;
        
        if (!user && !password) { showToast("⚠️ Password is required.", "error"); return; }
        if (password && password !== confirmPassword) { showToast("⚠️ Passwords do not match.", "error"); return; }
        
        const isIdTaken = !user && users.some(u => u.id.toLowerCase() === formData.id.toLowerCase());
        if (isIdTaken) { showToast("⚠️ Username already exists in your managed pool.", "error"); return; }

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

            await onSave(userPayload, user?.id, user ? undefined : Number(formData.wallet) || 0);
            showToast(user ? "✅ User updated successfully!" : "✅ User added successfully!", "success");
            onCancel();
        } catch (err: any) {
            showToast(`⚠️ ${err.message || 'ID might be taken globally. Operation failed.'}`, 'error');
        } finally {
            setIsLoading(false); 
        }
    };

    const inputClass = "w-full bg-slate-800 p-2.5 rounded-md border border-slate-700 focus:ring-2 focus:ring-emerald-500 focus:outline-none text-white text-sm transition-all";
    const labelClass = "block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-widest";

    return (
        <form onSubmit={handleSubmit} className="space-y-5">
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
                    <label className={labelClass}>Comm. Rate (%)</label>
                    <input type="number" name="commissionRate" value={formData.commissionRate} onChange={handleChange} className={inputClass} min="0" step="0.1" />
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
                <button type="submit" disabled={isLoading} className="flex-[2] sm:flex-none px-10 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/30">
                    {isLoading ? <><div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div> Processing...</> : user ? "Update Profile" : "Create User"}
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
    onDelete: () => void;
}> = ({ user, onEdit, onLedger, onToggleStatus, onDelete }) => {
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
            <button onClick={() => setIsOpen(!isOpen)} className="p-2 hover:bg-slate-700/50 rounded-lg transition-all text-slate-400 hover:text-white border border-transparent hover:border-slate-600">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" /></svg>
            </button>
            {isOpen && (
                <div className="absolute right-0 mt-2 w-44 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl z-[60] overflow-hidden animate-fade-in divide-y divide-slate-700/50">
                    <button onClick={() => { onEdit(); setIsOpen(false); }} className={`${btnClass} text-sky-400`}>Edit Account</button>
                    <button onClick={() => { onLedger(); setIsOpen(false); }} className={`${btnClass} text-emerald-400`}>Transaction Ledger</button>
                    <button onClick={() => { onToggleStatus(); setIsOpen(false); }} className={`${btnClass} ${user.isRestricted ? 'text-green-400' : 'text-amber-400'}`}>
                        {user.isRestricted ? 'Unblock Access' : 'Restrict Access'}
                    </button>
                    <button onClick={() => { onDelete(); setIsOpen(false); }} className={`${btnClass} text-red-500 hover:bg-red-950/30`}>Delete Account</button>
                </div>
            )}
        </div>
    );
};

interface DealerPanelProps {
  dealer: Dealer;
  users: User[];
  onSaveUser: (user: User, originalId?: string, initialDeposit?: number) => Promise<void>;
  onDeleteUser: (uId: string) => Promise<void>;
  topUpUserWallet: (userId: string, amount: number) => Promise<void>;
  withdrawFromUserWallet: (userId: string, amount: number) => Promise<void>;
  toggleAccountRestriction: (userId: string, userType: 'user') => Promise<void> | void;
  bets: Bet[];
  games: Game[];
  placeBetAsDealer: (details: { userId: string; gameId: string; betGroups: any[] }) => Promise<void>;
  isLoaded?: boolean;
}

const DealerPanel: React.FC<DealerPanelProps> = ({ dealer, users, onSaveUser, onDeleteUser, topUpUserWallet, withdrawFromUserWallet, toggleAccountRestriction, bets, games, placeBetAsDealer, isLoaded = false }) => {
  const { fetchWithAuth } = useAuth();
  const [activeTab, setActiveTab] = useState('users');
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | undefined>(undefined);
  const [isTopUpModalOpen, setIsTopUpModalOpen] = useState(false);
  const [isWithdrawalModalOpen, setIsWithdrawalModalOpen] = useState(false);
  const [viewingUserLedgerFor, setViewingUserLedgerFor] = useState<User | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [userPendingDelete, setUserPendingDelete] = useState<User | null>(null);
  const [isDeletingUser, setIsDeletingUser] = useState(false);

  const safeUsers = useMemo(() => Array.isArray(users) ? users : [], [users]);
  const safeDealer = dealer || { id: '', name: '', prizeRates: {}, ledger: [] };

  const showToast = (msg: string, type: 'success' | 'error') => setToast({ msg, type });

  const dealerUsers = useMemo(() => {
        return safeUsers
            .filter(user => {
                if (!user) return false;
                const query = searchQuery.toLowerCase();
                return (user.name || '').toLowerCase().includes(query) || (user.id || '').toLowerCase().includes(query) || (user.area || '').toLowerCase().includes(query);
            });
  }, [safeUsers, searchQuery]);

  const tabs = [
    { id: 'users', label: 'Users', icon: Icons.userGroup },
    { id: 'monitor', label: 'Monitor', icon: Icons.eye },
    { id: 'terminal', label: 'Terminal', icon: Icons.clipboardList },
    { id: 'wallet', label: 'Wallet', icon: Icons.wallet },
    { id: 'history', label: 'History', icon: Icons.bookOpen },
  ];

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

  if (!dealer) return <div className="p-8 text-center text-slate-400">Loading dealer profile...</div>;

  return (
    <div className="p-3 sm:p-6 lg:p-8 max-w-7xl mx-auto min-h-[85vh]">
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 sm:mb-8 gap-4">
          <div>
              <h2 className="text-2xl sm:text-3xl font-black text-emerald-400 uppercase tracking-tighter">Dealer Panel</h2>
              <p className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                  Wallet: <strong className="text-emerald-400">PKR {(safeDealer.wallet || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong> · Dealer Comm: <strong className="text-amber-400">{safeDealer.commissionRate ?? 0}%</strong>
              </p>
          </div>
          <div className="bg-slate-800/50 p-1 rounded-lg flex items-center space-x-1 border border-slate-700 w-full md:w-auto overflow-x-auto no-scrollbar">
            {tabs.map(tab => (
                <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={`shrink-0 whitespace-nowrap flex items-center space-x-2 py-2 px-3 sm:px-4 text-[10px] sm:text-xs font-black uppercase tracking-widest rounded-md transition-all ${activeTab === tab.id ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-700 hover:text-white'}`}>
                    {tab.icon} <span>{tab.label}</span>
                </button>
            ))}
          </div>
      </div>
      
      {activeTab === 'users' && (
        <div className="animate-fade-in">
           <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center mb-4 gap-3">
            <h3 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">Managed Users <span className="bg-slate-800 px-2 py-0.5 rounded text-xs text-emerald-400 font-mono">{dealerUsers.length}</span></h3>
            <div className="flex gap-2">
                <div className="relative flex-grow sm:w-64">
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">{Icons.search}</span>
                    <input type="text" placeholder="Search accounts..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="bg-slate-800 p-2 pl-10 rounded-lg border border-slate-700 text-white w-full text-xs focus:ring-1 focus:ring-emerald-500" />
                </div>
                <button onClick={() => { setSelectedUser(undefined); setIsUserModalOpen(true); }} className="bg-emerald-600 hover:bg-emerald-500 text-white p-2 rounded-lg font-black px-4 sm:px-6 transition-all shadow-xl shadow-emerald-900/20 whitespace-nowrap text-xs uppercase tracking-widest">New User</button>
            </div>
          </div>

          <div className="bg-slate-800/40 rounded-xl overflow-hidden border border-slate-700 backdrop-blur-sm shadow-2xl">
            <div className="overflow-x-auto mobile-scroll-x">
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
                        ) : dealerUsers.length === 0 ? (
                            <tr><td colSpan={6} className="p-12 text-center text-slate-500 font-bold text-xs uppercase tracking-widest">No users found in your network.</td></tr>
                        ) : dealerUsers.map(user => {
                            const uStats = userStatsById.get(String(user.id || '').toLowerCase()) || { played: 0, userComm: 0, dealerComm: 0, won: 0, betsCount: 0 };
                            return (
                            <tr key={user.id} className="hover:bg-slate-700/20 transition-all">
                                <td className="p-4">
                                    <div className="font-bold text-white text-sm">{user.name}</div>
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
                                        <span className="bg-red-500/10 text-red-500 text-[9px] px-2 py-0.5 rounded-full border border-red-500/20 font-black uppercase tracking-tighter">Locked</span> : 
                                        <span className="bg-green-500/10 text-green-500 text-[9px] px-2 py-0.5 rounded-full border border-green-500/20 font-black uppercase tracking-tighter">Active</span>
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
                                        onDelete={() => setUserPendingDelete(user)}
                                    />
                                </td>
                            </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button onClick={() => setIsTopUpModalOpen(true)} className="flex-1 sm:flex-none bg-slate-800 hover:bg-emerald-900/30 text-emerald-400 border border-emerald-500/30 p-3 px-6 rounded-xl font-black transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
                    {Icons.plus} Deposit
                </button>
                <button onClick={() => setIsWithdrawalModalOpen(true)} className="flex-1 sm:flex-none bg-slate-800 hover:bg-amber-900/30 text-amber-400 border border-amber-500/30 p-3 px-6 rounded-xl font-black transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
                    {Icons.minus} Withdraw
                </button>
          </div>
        </div>
      )}

      {activeTab === 'monitor' && <div className="animate-fade-in"><DealerMonitorView dealer={safeDealer as Dealer} users={safeUsers} games={games} bets={bets} fetchWithAuth={fetchWithAuth} /></div>}
      {activeTab === 'terminal' && <div className="animate-fade-in"><BettingTerminalView users={safeUsers} games={games} placeBetAsDealer={placeBetAsDealer} showToast={showToast} /></div>}
      {activeTab === 'wallet' && <div className="animate-fade-in"><WalletView dealer={safeDealer as Dealer} fetchWithAuth={fetchWithAuth} /></div>}
      {activeTab === 'history' && <div className="animate-fade-in"><BetHistoryView bets={bets} games={games} users={safeUsers} fetchWithAuth={fetchWithAuth} /></div>}

      <Modal isOpen={isUserModalOpen} onClose={() => setIsUserModalOpen(false)} title={selectedUser ? "Update Profile" : "Onboard New User"} themeColor="emerald">
          <UserForm user={selectedUser} users={safeUsers} onSave={onSaveUser} onCancel={() => setIsUserModalOpen(false)} dealerPrizeRates={safeDealer.prizeRates as PrizeRates} dealerId={safeDealer.id} showToast={showToast} />
      </Modal>

      <Modal isOpen={isTopUpModalOpen} onClose={() => setIsTopUpModalOpen(false)} title="Fund User Account" themeColor="emerald">
          <UserTransactionForm type="Top-Up" users={dealerUsers} onTransaction={async (userId, amount) => { await topUpUserWallet(userId, amount); showToast("✅ Funding completed!", "success"); setIsTopUpModalOpen(false); }} onCancel={() => setIsTopUpModalOpen(false)} showToast={showToast} />
      </Modal>

      <Modal isOpen={isWithdrawalModalOpen} onClose={() => setIsWithdrawalModalOpen(false)} title="Cash Out User Funds" themeColor="amber">
          <UserTransactionForm type="Withdrawal" users={dealerUsers} onTransaction={async (userId, amount) => { await withdrawFromUserWallet(userId, amount); showToast("✅ Payout completed!", "success"); setIsWithdrawalModalOpen(false); }} onCancel={() => setIsWithdrawalModalOpen(false)} showToast={showToast} />
      </Modal>

      {viewingUserLedgerFor && (
        <Modal isOpen={!!viewingUserLedgerFor} onClose={() => setViewingUserLedgerFor(null)} title={`Ledger: ${viewingUserLedgerFor.name}`} size="xl" themeColor="cyan">
            <LedgerTable
                entries={viewingUserLedgerFor.ledger}
                resetKey={viewingUserLedgerFor.id}
                fetchArchive={async (q) => {
                    const res = await fetchWithAuth(`/api/dealer/users/${encodeURIComponent(viewingUserLedgerFor.id)}/ledger?${q}`);
                    const data = await res.json();
                    return (data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) }));
                }}
            />
        </Modal>
      )}

      <Modal isOpen={!!userPendingDelete} onClose={() => { if (!isDeletingUser) setUserPendingDelete(null); }} title="Confirm Account Deletion" themeColor="red">
          <div className="space-y-5">
              <p className="text-sm text-slate-300">
                  Permanently delete <strong className="text-white">{userPendingDelete?.name}</strong> ({userPendingDelete?.id})? All bet history and ledger records for this account will be removed.
              </p>
              <div className="flex gap-3 pt-2">
                  <button type="button" disabled={isDeletingUser} onClick={() => setUserPendingDelete(null)} className="flex-1 bg-slate-700 hover:bg-slate-600 text-white font-bold py-2.5 rounded-lg text-xs uppercase tracking-widest">Cancel</button>
                  <button
                      type="button"
                      disabled={isDeletingUser}
                      onClick={async () => {
                          if (!userPendingDelete) return;
                          setIsDeletingUser(true);
                          try {
                              await onDeleteUser(userPendingDelete.id);
                              showToast("Account deleted successfully.", "success");
                              setUserPendingDelete(null);
                          } catch (e: any) {
                              showToast(e?.message || "Error deleting account.", "error");
                          } finally {
                              setIsDeletingUser(false);
                          }
                      }}
                      className="flex-1 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black py-2.5 rounded-lg text-xs uppercase tracking-widest"
                  >
                      {isDeletingUser ? 'Deleting...' : 'Delete Account'}
                  </button>
              </div>
          </div>
      </Modal>
    </div>
  );
};

const WalletView: React.FC<{ dealer: Dealer; fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response> }> = ({ dealer, fetchWithAuth }) => {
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
                fetchArchive={async (q) => {
                    const res = await fetchWithAuth(`/api/dealer/ledger?${q}`);
                    const data = await res.json();
                    return (data.entries || []).map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) }));
                }}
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

    const handleProcessBets = async () => {
        if (!selectedUserId || !selectedGameId || !bulkInput) return;
        const subType = selectedGame?.name === 'AKC'
            ? SubGameType.OneDigitClose
            : (selectedGame?.name === 'AK' && selectedSubType === SubGameType.OneDigitClose)
                ? SubGameType.TwoDigit
                : selectedSubType;
        const isSingleDigit = subType === SubGameType.OneDigitOpen || subType === SubGameType.OneDigitClose;
        setIsLoading(true);
        try {
            const lines = bulkInput.split('\n').filter(l => l.trim());
            const betGroups: any[] = [];
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const stakeMatch = line.match(/(?:rs|r)\s*(\d+\.?\d*)/i);
                const stake = stakeMatch ? parseFloat(stakeMatch[1]) : 0;
                if (!stakeMatch || !Number.isFinite(stake) || stake <= 0 || stakeMatch.index === undefined) {
                    showToast(`Line ${i + 1} invalid: missing 'rs <amount>' (e.g. '${isSingleDigit ? '4, 7 rs100' : '14, 25 rs100'}').`, "error");
                    return;
                }
                const numbersPart = line.substring(0, stakeMatch.index).trim();
                const numbers = numbersPart.split(/[-.,\s]+/).filter(n => n.length > 0);
                if (numbers.length === 0) {
                    showToast(`Line ${i + 1} invalid: no numbers found before stake.`, "error");
                    return;
                }
                betGroups.push({ subGameType: subType, numbers, amountPerNumber: stake });
            }
            if (betGroups.length === 0) {
                showToast(isSingleDigit ? "Invalid Format: use '4, 7 rs100'" : "Invalid Format: use '14, 25 rs100'", "error");
                return;
            }
            await placeBetAsDealer({ userId: selectedUserId, gameId: selectedGameId, betGroups });
            setBulkInput('');
            showToast("Bets confirmed successfully!", "success");
        } catch (error: any) {
            showToast(error.message || "Terminal processing error.", "error");
        } finally {
            setIsLoading(false);
        }
    };

    const effectiveSubType = selectedGame?.name === 'AKC'
        ? SubGameType.OneDigitClose
        : (selectedGame?.name === 'AK' && selectedSubType === SubGameType.OneDigitClose)
            ? SubGameType.TwoDigit
            : selectedSubType;
    const isSingleMode = effectiveSubType === SubGameType.OneDigitOpen || effectiveSubType === SubGameType.OneDigitClose;

    return (
        <div className="bg-slate-800/50 p-5 sm:p-6 rounded-2xl border border-slate-700 shadow-2xl">
            <h3 className="text-xl font-bold text-white mb-5 flex items-center gap-2">Bulk Entry Terminal {Icons.clipboardList}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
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
                    className="bg-slate-900 text-white p-3 rounded-xl border border-slate-700 text-xs font-bold uppercase tracking-wider disabled:opacity-60"
                >
                    {selectedGame?.name === 'AKC' ? (
                        <option value={SubGameType.OneDigitClose}>1 Digit Close (0-9)</option>
                    ) : selectedGame?.name === 'AK' ? (
                        <>
                            <option value={SubGameType.TwoDigit}>2 Digit (00-99)</option>
                            <option value={SubGameType.OneDigitOpen}>1 Digit Open (0-9)</option>
                        </>
                    ) : (
                        <>
                            <option value={SubGameType.TwoDigit}>2 Digit (00-99)</option>
                            <option value={SubGameType.OneDigitOpen}>1 Digit Open (0-9)</option>
                            <option value={SubGameType.OneDigitClose}>1 Digit Close (0-9)</option>
                        </>
                    )}
                </select>
            </div>
            <textarea rows={8} value={bulkInput} onChange={e => setBulkInput(e.target.value)} placeholder={isSingleMode ? "Entry Format Example (1 Digit):&#10;4, 7 rs50&#10;1, 9 rs100" : "Entry Format Example (2 Digit):&#10;14, 25, 33 rs50&#10;88, 91 rs100"} className="w-full bg-slate-900 text-white p-4 rounded-xl border border-slate-700 font-mono text-xs focus:ring-1 focus:ring-emerald-500" />
            <div className="flex justify-end mt-4">
                <button onClick={handleProcessBets} disabled={!selectedUserId || !selectedGameId || !bulkInput || isLoading} className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-500 text-white font-black py-3 px-10 rounded-xl disabled:opacity-50 transition-all uppercase tracking-widest text-xs shadow-lg shadow-emerald-900/40">
                    {isLoading ? 'PROCESSING...' : 'CONFIRM BULK ENTRIES'}
                </button>
            </div>
        </div>
    );
};

const UserTransactionForm: React.FC<{ users: User[]; onTransaction: (userId: string, amount: number) => Promise<void>; onCancel: () => void; type: 'Top-Up' | 'Withdrawal'; showToast: (msg: string, type: 'success' | 'error') => void }> = ({ users, onTransaction, onCancel, type, showToast }) => {
    const [selectedUserId, setSelectedUserId] = useState('');
    const [amount, setAmount] = useState<number | ''>('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const isTopUp = type === 'Top-Up';
    const inputClass = `w-full bg-slate-800 p-3 rounded-xl border border-slate-700 focus:ring-2 ${isTopUp ? 'focus:ring-emerald-500' : 'focus:ring-amber-500'} text-white text-sm font-bold`;
    const btnClass = `flex-1 font-black py-2.5 rounded-lg text-white text-sm shadow-lg ${isTopUp ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-amber-600 hover:bg-amber-500'} disabled:opacity-50 transition-all uppercase tracking-widest`;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const amt = Number(amount);
        if (!selectedUserId || !Number.isFinite(amt) || amt <= 0) {
            showToast('Enter a valid amount greater than zero.', 'error');
            return;
        }
        setIsSubmitting(true);
        try {
            await onTransaction(selectedUserId, amt);
        } catch (err: any) {
            showToast(err?.message || `${type} failed.`, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <select value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)} className={inputClass} required>
                <option value="">-- Choose User --</option>
                {Array.isArray(users) && users.map(u => (
                    <option key={u.id} value={u.id}>
                        {u.name} ({u.id}) — Balance: PKR {u.wallet.toLocaleString(undefined, {minimumFractionDigits: 2})}
                    </option>
                ))}
            </select>
            <input type="number" value={amount} onChange={(e) => setAmount(e.target.value === '' ? '' : (Number.isFinite(parseFloat(e.target.value)) ? parseFloat(e.target.value) : ''))} placeholder="Amount (PKR)" className={inputClass} min="0.01" required step="0.01" />
            <div className="flex gap-3 pt-2">
                <button type="button" disabled={isSubmitting} onClick={onCancel} className="flex-1 bg-slate-700 hover:bg-slate-600 text-white font-bold py-2.5 rounded-lg text-sm transition-all uppercase tracking-widest">Cancel</button>
                <button type="submit" disabled={isSubmitting} className={btnClass}>{isSubmitting ? 'Processing...' : type}</button>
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
}> = ({ dealer, users, games, bets, fetchWithAuth }) => {
    const [selectedDate, setSelectedDate] = useState('');
    const [gameFilter, setGameFilter] = useState('ALL');
    const [searchTerm, setSearchTerm] = useState('');
    const [archiveBets, setArchiveBets] = useState<Bet[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);

    useEffect(() => {
        let cancelled = false;
        if (!selectedDate) {
            setArchiveBets(null);
            setIsLoadingArchive(false);
            return;
        }
        const load = async () => {
            setIsLoadingArchive(true);
            try {
                const res = await fetchWithAuth(`/api/dealer/bets?${buildDateQuery(selectedDate)}`);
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
    }, [selectedDate, fetchWithAuth]);

    const sourceBets = selectedDate ? (archiveBets || []) : (Array.isArray(bets) ? bets : []);
    const gamesById = useMemo(() => new Map<string, Game>((games || []).map(g => [g.id, g])), [games]);
    const usersById = useMemo(() => new Map<string, User>((users || []).map(u => [String(u.id).toLowerCase(), u])), [users]);
    const q = searchTerm.trim().toLowerCase();

    const scopedBets = useMemo(() => {
        return [...sourceBets]
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
            .filter(b => {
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

    const kpis = useMemo(() => {
        let collection = 0;
        let dealerComm = 0;
        let userComm = 0;
        let prizesWon = 0;
        let winningTickets = 0;
        scopedBets.forEach(b => {
            const g = gamesById.get(b.gameId);
            const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && !selectedDate && g?.drawStatus === 'NO_RESULT_REFUNDED'));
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
    }, [scopedBets, gamesById, selectedDate]);

    const userMonitorRows = useMemo(() => {
        return (users || [])
            .map(u => {
                const uKey = String(u.id).toLowerCase();
                const uBets = scopedBets.filter(b => String(b.userId || '').toLowerCase() === uKey);
                let played = 0;
                let userComm = 0;
                let dealerComm = 0;
                let won = 0;
                uBets.forEach(b => {
                    const g = gamesById.get(b.gameId);
                    const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && !selectedDate && g?.drawStatus === 'NO_RESULT_REFUNDED'));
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
            })
            .sort((a, b) => b.won - a.won || b.played - a.played);
    }, [users, scopedBets, gamesById, selectedDate, q]);

    const marketRows = useMemo(() => {
        return (games || [])
            .filter(g => gameFilter === 'ALL' || g.name === gameFilter)
            .map(g => {
                const gBets = scopedBets.filter(b => b.gameId === g.id);
                let played = 0;
                let dealerComm = 0;
                let userComm = 0;
                let won = 0;
                gBets.forEach(b => {
                    const isRef = Boolean(b.isRefunded || b.settlementStatus === 'NO_RESULT_REFUNDED' || (!b.settlementStatus && !selectedDate && g.drawStatus === 'NO_RESULT_REFUNDED'));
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
    }, [games, gameFilter, scopedBets, selectedDate]);

    return (
        <div className="space-y-6">
            <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                    <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border ${
                        selectedDate
                            ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {selectedDate ? `Archive: ${selectedDate}` : 'Live Dealer Monitor'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                        All clients, commission %, market draws, and winners in one tab
                    </span>
                    {isLoadingArchive && (
                        <span className="text-[10px] font-mono text-amber-400 animate-pulse">Loading date records...</span>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <input
                        type="text"
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        placeholder="Search user, game, #..."
                        className="flex-1 sm:w-44 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                    <select
                        value={gameFilter}
                        onChange={e => setGameFilter(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-bold uppercase tracking-wider focus:outline-none"
                        aria-label="Filter dealer monitor by market"
                    >
                        <option value="ALL">All Markets</option>
                        {(games || []).map(g => (
                            <option key={g.id} value={g.name}>{g.name}</option>
                        ))}
                    </select>
                    <input
                        type="date"
                        max={getTodayDateString()}
                        value={selectedDate}
                        onChange={e => setSelectedDate(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                        aria-label="Filter dealer monitor by date"
                    />
                    {(selectedDate || gameFilter !== 'ALL' || searchTerm) && (
                        <button
                            type="button"
                            onClick={() => { setSelectedDate(''); setGameFilter('ALL'); setSearchTerm(''); }}
                            className="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-[10px] font-black uppercase tracking-widest"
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
                        <span className="text-[10px] font-mono text-slate-400">{userMonitorRows.length} user(s)</span>
                    </div>
                    <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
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
                        <span className="text-[10px] font-mono text-slate-400">{marketRows.length} market(s)</span>
                    </div>
                    <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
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

            <div className="bg-slate-800/40 rounded-2xl border border-slate-700 overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-700 flex flex-wrap justify-between items-center gap-2">
                    <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-widest">All Client Bets &amp; Outcomes (Full Numbers)</h3>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">Showing {Math.min(scopedBets.length, 200)} of {scopedBets.length}</span>
                </div>
                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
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
                                const isRef = Boolean(bet.isRefunded || bet.settlementStatus === 'NO_RESULT_REFUNDED' || (!bet.settlementStatus && !selectedDate && g?.drawStatus === 'NO_RESULT_REFUNDED'));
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

const BetHistoryView: React.FC<{ bets: Bet[], games: Game[], users: User[], fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response> }> = ({ bets, games, users, fetchWithAuth }) => {
    const [selectedDate, setSelectedDate] = useState('');
    const [archiveBets, setArchiveBets] = useState<Bet[] | null>(null);
    const [isLoadingArchive, setIsLoadingArchive] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        let cancelled = false;
        if (!selectedDate) {
            setArchiveBets(null);
            setIsLoadingArchive(false);
            return;
        }
        const load = async () => {
            setIsLoadingArchive(true);
            try {
                const res = await fetchWithAuth(`/api/dealer/bets?${buildDateQuery(selectedDate)}`);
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
    }, [selectedDate, fetchWithAuth]);

    const filteredBets = useMemo(() => {
        const source = selectedDate ? (archiveBets || []) : (Array.isArray(bets) ? bets : []);
        const q = searchTerm.trim().toLowerCase();
        return source.filter(bet => {
            if (q) {
                const user = users.find(u => u.id === bet.userId);
                const game = games.find(g => g.id === bet.gameId);
                return (
                    (user?.name || '').toLowerCase().includes(q) ||
                    (game?.name || '').toLowerCase().includes(q) ||
                    (user?.id || '').toLowerCase().includes(q) ||
                    (bet.numbers || []).some(n => n.toLowerCase().includes(q))
                );
            }
            return true;
        }).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    }, [bets, archiveBets, selectedDate, games, users, searchTerm]);

    return (
        <div className="space-y-4">
            <div className="bg-slate-800/50 p-4 rounded-2xl border border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border self-start lg:self-auto ${
                    selectedDate
                        ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                }`}>
                    {selectedDate ? `Archive: ${selectedDate}` : 'Current Daily Cycle'}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-grow lg:max-w-2xl">
                    <input type="date" max={getTodayDateString()} value={selectedDate} onChange={e => setSelectedDate(e.target.value)} className="bg-slate-900 text-white p-2 rounded-xl text-[10px] border border-slate-700 font-bold uppercase tracking-widest" aria-label="Filter history by date" />
                    <input type="text" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Search user, game, #..." className="bg-slate-900 text-white p-2 rounded-xl text-[10px] border border-slate-700 font-bold uppercase tracking-widest" />
                    <button onClick={() => {setSelectedDate(''); setSearchTerm('');}} className="bg-slate-700 text-white p-2 rounded-xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-600 transition-all">Current Cycle</button>
                </div>
            </div>
            <div className="bg-slate-800/40 rounded-2xl overflow-hidden border border-slate-700 shadow-2xl overflow-x-auto">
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
                        {isLoadingArchive ? (
                            <tr><td colSpan={5} className="p-10 text-center text-cyan-400 font-bold text-xs uppercase tracking-widest animate-pulse">Loading bets for {selectedDate}...</td></tr>
                        ) : filteredBets.length === 0 ? (
                            <tr><td colSpan={5} className="p-10 text-center text-slate-500 text-xs font-bold uppercase tracking-widest">{selectedDate ? `No bets recorded on ${selectedDate}` : 'No bets in current daily cycle yet'}</td></tr>
                        ) : filteredBets.map(bet => {
                            const player = users.find(u => u.id === bet.userId);
                            const game = games.find(g => g.id === bet.gameId);
                            const isRef = Boolean(bet.isRefunded || bet.settlementStatus === 'NO_RESULT_REFUNDED' || (!bet.settlementStatus && !selectedDate && game?.drawStatus === 'NO_RESULT_REFUNDED'));
                            const payout = isRef ? 0 : (Number(bet.payout) || 0);
                            const isPending = !isRef && !bet.settlementStatus && (!game?.winningNumber || game.winningNumber.endsWith('_'));
                            return (
                            <tr key={bet.id} className="hover:bg-slate-700/20">
                                <td className="p-4 text-[10px] text-slate-400 whitespace-nowrap font-mono align-top">{new Date(bet.timestamp).toLocaleString()}</td>
                                <td className="p-4 align-top">
                                    <div className="text-xs font-bold text-white">{player?.name || 'Unknown'}</div>
                                    <div className="text-[10px] text-sky-400 font-mono">{player ? `${player.commissionRate ?? 0}% comm` : bet.userId}</div>
                                </td>
                                <td className="p-4 align-top">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-bold text-sky-400 uppercase">{game?.name || 'Game'}</span>
                                        <span className="text-[10px] font-black text-slate-300 uppercase tracking-tighter">[{bet.subGameType}]</span>
                                    </div>
                                    <div className="text-[11px] text-slate-200 font-mono break-words whitespace-normal max-w-md leading-relaxed mt-1">
                                        {Array.isArray(bet.numbers) ? bet.numbers.join(', ') : ''}
                                    </div>
                                </td>
                                <td className="p-4 text-right font-mono align-top tabular-nums">
                                    <div className="text-white text-xs font-bold">PKR {bet.totalAmount.toLocaleString(undefined, {minimumFractionDigits: 2})}</div>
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
        </div>
    );
};

export default DealerPanel;
