import React, { useState, useEffect, useCallback } from 'react';
import { DrawAudit } from '../types';
import { Icons } from '../constants';

export async function verifyDrawAuditProof(audit: DrawAudit): Promise<{ verified: boolean; computedHash: string; source: 'browser' | 'server' }> {
    const payload = audit.candidateDigest
        ? `${audit.gameId}|${audit.cycleKey}|${audit.drawStage}|${audit.drawSeed}|${audit.winningNumber}|${audit.betsDigest}|${audit.candidateDigest}|${Math.round((Number(audit.availablePayoutPool) || 0) * 100) / 100}|${audit.generatedAt}`
        : `${audit.gameId}|${audit.cycleKey}|${audit.drawStage}|${audit.drawSeed}|${audit.winningNumber}|${audit.betsDigest}|${audit.generatedAt}`;
    if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
        const encoded = new TextEncoder().encode(payload);
        const hashBuffer = await window.crypto.subtle.digest('SHA-256', encoded);
        const computedHash = Array.from(new Uint8Array(hashBuffer))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
        return {
            verified: computedHash === audit.proofHash,
            computedHash,
            source: 'browser'
        };
    }

    const res = await fetch(`/api/draws/audits/${encodeURIComponent(audit.id)}/verify`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Verification failed.');
    return {
        verified: !!data.verified,
        computedHash: data.expectedProofHash || '',
        source: 'server'
    };
}

interface DrawAuditModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const DrawAuditModal: React.FC<DrawAuditModalProps> = ({ isOpen, onClose }) => {
    const [audits, setAudits] = useState<DrawAudit[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [gameFilter, setGameFilter] = useState<string>('ALL');
    const [verificationMap, setVerificationMap] = useState<Record<string, { verified: boolean; computedHash: string; source: 'browser' | 'server' }>>({});
    const [verifyingId, setVerifyingId] = useState<string | null>(null);

    const loadAudits = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/draws/audits?limit=100');
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Failed to load draw audits.');
            setAudits(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(err.message || 'Unable to load cryptographic draw proofs.');
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        if (isOpen) {
            loadAudits();
        }
    }, [isOpen, loadAudits]);

    if (!isOpen) return null;

    const uniqueGames = Array.from(new Set(audits.map(a => a.gameName))).sort();
    const filteredAudits = audits.filter(a => gameFilter === 'ALL' || a.gameName === gameFilter);

    const handleVerify = async (audit: DrawAudit) => {
        setVerifyingId(audit.id);
        try {
            const result = await verifyDrawAuditProof(audit);
            setVerificationMap(prev => ({ ...prev, [audit.id]: result }));
        } catch (err: any) {
            setError(err.message || 'Proof verification failed.');
        } finally {
            setVerifyingId(null);
        }
    };

    return (
        <div
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            className="fixed inset-0 bg-black/90 backdrop-blur-md flex justify-center items-start sm:items-center z-[120] p-3 sm:p-4 overflow-y-auto"
        >
            <div className="bg-slate-900 rounded-[2rem] sm:rounded-[2.5rem] shadow-2xl w-full max-w-5xl border border-white/10 flex flex-col my-auto max-h-[92vh]">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 p-5 sm:p-7 border-b border-white/5">
                    <div>
                        <div className="flex items-center gap-3 mb-1">
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[9px] font-black uppercase tracking-widest">
                                CSPRNG + SHA-256
                            </span>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                                Automated &amp; Auditable Draw Ledger
                            </span>
                        </div>
                        <h3 className="text-xl sm:text-2xl font-black text-amber-400 uppercase tracking-tighter russo">
                            Draw Audits &amp; Proofs
                        </h3>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto">
                        <select
                            value={gameFilter}
                            onChange={e => setGameFilter(e.target.value)}
                            className="bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-[11px] font-bold text-white uppercase focus:outline-none"
                        >
                            <option value="ALL">All Markets</option>
                            {uniqueGames.map(name => (
                                <option key={name} value={name}>{name}</option>
                            ))}
                        </select>
                        <button
                            type="button"
                            onClick={loadAudits}
                            disabled={isLoading}
                            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-black uppercase tracking-widest transition-colors"
                        >
                            {isLoading ? 'Syncing...' : 'Refresh'}
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close modal"
                            className="w-10 h-10 flex items-center justify-center rounded-xl bg-white/5 hover:bg-red-500/20 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
                        >
                            {Icons.close}
                        </button>
                    </div>
                </div>

                <div className="p-6 sm:p-8 overflow-y-auto no-scrollbar space-y-4">
                    <div className="p-4 rounded-2xl bg-slate-950/70 border border-white/5 text-[11px] text-slate-400 leading-relaxed">
                        After booking closes, every possible number is evaluated against all bets and predefined prize rates. Numbers qualify if their total payout fits within today&apos;s <strong className="text-sky-400">90% Winner Pool</strong> plus any remaining unreserved <strong className="text-amber-400">Second Wallet</strong> carryover balance (while strictly protecting today&apos;s <strong className="text-amber-400">10%</strong> platform commission and other open games). Among qualified numbers, the system selects uniformly via server CSPRNG from the tier maximizing eligible winning clients, or issues a <strong className="text-sky-400">No-Result 100% Refund</strong> if none fit. Every draw is sealed with a SHA-256 bets &amp; candidate-solvency digest.
                    </div>

                    {error && (
                        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-bold">
                            {error}
                        </div>
                    )}

                    {isLoading && audits.length === 0 ? (
                        <div className="py-16 text-center text-slate-500 text-xs font-bold uppercase tracking-widest">
                            Loading draw proofs...
                        </div>
                    ) : filteredAudits.length === 0 ? (
                        <div className="py-16 text-center text-slate-500 text-xs font-bold uppercase tracking-widest">
                            No automated draw audits recorded yet
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {filteredAudits.map(audit => {
                                const ver = verificationMap[audit.id];
                                const isNoResultRefund = audit.drawStage === 'NO_RESULT_REFUND' || audit.policyOutcome === 'NO_RESULT_REFUNDED';
                                return (
                                    <div key={audit.id} className="bg-slate-950/60 border border-white/10 rounded-2xl p-5 space-y-4">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                            <div className="flex flex-wrap items-center gap-3">
                                                <span className="text-lg font-black text-white russo uppercase">{audit.gameName}</span>
                                                <span className={`px-3 py-1 rounded-lg font-black russo text-lg border ${
                                                    isNoResultRefund
                                                        ? 'bg-sky-500/10 border-sky-500/30 text-sky-400'
                                                        : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                                                }`}>
                                                    {isNoResultRefund ? 'NO RESULT' : `#${audit.winningNumber}`}
                                                </span>
                                                <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                                                    isNoResultRefund
                                                        ? 'bg-sky-500/10 border-sky-500/20 text-sky-400'
                                                        : audit.drawStage === 'FINAL'
                                                            ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                                                            : 'bg-purple-500/10 border-purple-500/20 text-purple-400'
                                                }`}>
                                                    {audit.drawStage}
                                                </span>
                                                <span className="text-[10px] font-mono text-slate-500">
                                                    Cycle {audit.cycleKey} · {new Date(audit.generatedAt).toLocaleString()}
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
                                                    onClick={() => handleVerify(audit)}
                                                    disabled={verifyingId === audit.id}
                                                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-[10px] font-black uppercase tracking-widest transition-all"
                                                >
                                                    {verifyingId === audit.id ? 'Verifying...' : 'Verify Proof'}
                                                </button>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px] font-mono bg-slate-900/70 p-3 rounded-xl border border-white/5">
                                            <div>
                                                <p className="text-[9px] text-slate-500 uppercase">Bets</p>
                                                <p className="text-white font-bold">{audit.participatingBetsCount}</p>
                                            </div>
                                            <div>
                                                <p className="text-[9px] text-slate-500 uppercase">Collection</p>
                                                <p className="text-white font-bold">PKR {audit.totalCollection.toLocaleString()}</p>
                                            </div>
                                            <div>
                                                <p className="text-[9px] text-slate-500 uppercase">10% Comm</p>
                                                <p className="text-amber-400 font-bold">PKR {audit.commissionAmount.toLocaleString()}</p>
                                            </div>
                                            <div>
                                                <p className="text-[9px] text-slate-500 uppercase">90% Pool</p>
                                                <p className="text-sky-400 font-bold">PKR {audit.winnerPoolAmount.toLocaleString()}</p>
                                            </div>
                                            <div>
                                                <p className="text-[9px] text-slate-500 uppercase">{isNoResultRefund ? 'Refunded' : 'Paid Out'}</p>
                                                <p className={`${isNoResultRefund ? 'text-sky-400' : 'text-emerald-400'} font-bold`}>
                                                    PKR {(isNoResultRefund ? audit.totalCollection : audit.totalPaidOut).toLocaleString()}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-[9px] text-slate-500 uppercase">Winners</p>
                                                <p className="text-white font-bold">{audit.winnersCount}</p>
                                            </div>
                                        </div>

                                        {audit.candidateDigest && (
                                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono bg-slate-900/40 p-3 rounded-xl border border-white/5">
                                                <div>
                                                    <p className="text-[8px] text-slate-500 uppercase">2nd Wallet Bal</p>
                                                    <p className="text-amber-300 font-bold">PKR {(audit.secondWalletBalance ?? 0).toLocaleString()}</p>
                                                </div>
                                                <div>
                                                    <p className="text-[8px] text-slate-500 uppercase">Available Pool (90% + Carryover)</p>
                                                    <p className="text-sky-300 font-bold">PKR {(audit.availablePayoutPool ?? 0).toLocaleString()}</p>
                                                </div>
                                                <div>
                                                    <p className="text-[8px] text-slate-500 uppercase">Solvent Numbers</p>
                                                    <p className="text-sky-300 font-bold">{audit.solventCandidatesCount ?? audit.eligibleCandidatesCount ?? 0} / {audit.totalCandidatesCount ?? 0}</p>
                                                </div>
                                                <div>
                                                    <p className="text-[8px] text-slate-500 uppercase">Max-Winner Fair Pool</p>
                                                    <p className="text-emerald-300 font-bold">{audit.eligibleCandidatesCount ?? 0} ({audit.maxEligibleClients ?? 0} clients)</p>
                                                </div>
                                                <div>
                                                    <p className="text-[8px] text-slate-500 uppercase">Selected Req Payout</p>
                                                    <p className="text-white font-bold">PKR {(audit.selectedRequiredPayout ?? 0).toLocaleString()}</p>
                                                </div>
                                            </div>
                                        )}

                                        <div className={`grid grid-cols-1 ${audit.candidateDigest ? 'md:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'} gap-2 text-[10px] font-mono text-slate-400`}>
                                            <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5 overflow-hidden">
                                                <span className="text-slate-500 block uppercase text-[8px]">Draw Seed</span>
                                                <span className="text-slate-200 break-all">{audit.drawSeed}</span>
                                            </div>
                                            <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5 overflow-hidden">
                                                <span className="text-slate-500 block uppercase text-[8px]">Bets SHA-256 Digest</span>
                                                <span className="text-slate-200 break-all">{audit.betsDigest}</span>
                                            </div>
                                            {audit.candidateDigest && (
                                                <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5 overflow-hidden">
                                                    <span className="text-slate-500 block uppercase text-[8px]">Solvency SHA-256 Digest</span>
                                                    <span className="text-sky-300 break-all">{audit.candidateDigest}</span>
                                                </div>
                                            )}
                                            <div className="bg-slate-900/50 p-2.5 rounded-xl border border-white/5 overflow-hidden">
                                                <span className="text-slate-500 block uppercase text-[8px]">Draw Proof Hash</span>
                                                <span className="text-emerald-400 break-all">{audit.proofHash}</span>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default DrawAuditModal;
