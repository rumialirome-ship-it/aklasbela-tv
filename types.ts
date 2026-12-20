
export enum Role {
  Admin = 'ADMIN',
  Dealer = 'DEALER',
  User = 'USER',
}

export interface PrizeRates {
  oneDigitOpen: number;
  oneDigitClose: number;
  twoDigit: number;
}

export interface LedgerEntry {
  id: string;
  timestamp: Date;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

export type SecondWalletTxType =
  | 'COLLECTION'
  | 'COMMISSION'
  | 'WINNER_PAYOUT'
  | 'UNCLAIMED_RETENTION'
  | 'CARRYOVER_USED'
  | 'REFUND'
  | 'TRANSFER_TO_MAIN';

export type CommissionWalletTxType =
  | 'COMMISSION_EARNED'
  | 'TRANSFER_TO_MAIN';

export interface CommissionWalletTransaction {
  id: string;
  adminId: string;
  gameId?: string | null;
  gameName?: string | null;
  settlementId?: string | null;
  txType: CommissionWalletTxType;
  description: string;
  grossAmount: number;
  debit: number;
  credit: number;
  balance: number;
  timestamp: string | Date;
}

export interface SecondWalletTransaction {
  id: string;
  adminId: string;
  gameId?: string | null;
  gameName?: string | null;
  userId?: string | null;
  userName?: string | null;
  betId?: string | null;
  settlementId?: string | null;
  txType: SecondWalletTxType;
  description: string;
  grossAmount: number;
  debit: number;
  credit: number;
  balance: number;
  timestamp: string | Date;
}

export interface GameSettlement {
  id: string;
  gameId: string;
  gameName: string;
  drawTime?: string;
  cycleKey: string;
  winningNumber: string;
  totalCollection: number;
  dealerCommission?: number;
  netCollection?: number;
  commissionRate: number;
  commissionAmount: number;
  winnerPoolAmount: number;
  totalPaidOut: number;
  unclaimedRetained: number;
  carryoverUsed?: number;
  refundedAmount?: number;
  netRetained?: number;
  winnersCount: number;
  status: string;
  verifiedBy?: string;
  settledAt: string;
}

export interface PayoutRecord {
  id: string;
  settlementId: string;
  gameId: string;
  gameName: string;
  cycleKey: string;
  betId: string;
  userId: string;
  userName?: string;
  subGameType: string;
  matchedNumbers: string[];
  winningStake: number;
  payoutAmount: number;
  winningNumber: string;
  settledAt: string;
}

export interface ActiveGameCollectionRow {
  gameId: string;
  gameName: string;
  drawTime: string;
  isMarketOpen: boolean;
  isManuallyClosed: boolean;
  winningNumber?: string | null;
  payoutsApproved: boolean;
  drawStatus?: string;
  betsCount: number;
  totalCollection: number;
  dealerCommission?: number;
  netCollection?: number;
  projectedCommission: number;
  projectedWinnerPool: number;
}

export interface DrawAudit {
  id: string;
  gameId: string;
  gameName: string;
  cycleKey: string;
  drawStage: 'OPEN_DIGIT' | 'FINAL' | 'NO_RESULT_REFUND';
  winningNumber: string;
  generationMode: string;
  drawSeed: string;
  betsDigest: string;
  proofHash: string;
  participatingBetsCount: number;
  totalCollection: number;
  dealerCommission?: number;
  netCollection?: number;
  commissionAmount: number;
  winnerPoolAmount: number;
  totalPaidOut: number;
  unclaimedRetained: number;
  winnersCount: number;
  secondWalletBalance?: number;
  availablePayoutPool?: number;
  solventCandidatesCount?: number;
  maxEligibleClients?: number;
  eligibleCandidatesCount?: number;
  totalCandidatesCount?: number;
  candidateDigest?: string | null;
  selectedRequiredPayout?: number;
  policyOutcome?: string;
  settlementId?: string | null;
  generatedAt: string;
}

export interface WalletLedgerSummary {
  openingBalance: number;
  totalCredits: number;
  totalDebits: number;
  closingBalance: number;
  totalCollections?: number;
  totalPayouts?: number;
  totalCommissionDebits?: number;
  totalCommissionEarned?: number;
  totalRefundDebits?: number;
  totalRefundCredits?: number;
  totalTransfersToMain?: number;
  totalCarryoverUsed?: number;
  totalUnclaimedInfo?: number;
  fromGameWallet?: number;
  fromCommissionWallet?: number;
  reconciled: boolean;
}

export interface SecondWalletReport {
  secondWalletBalance: number;
  gameCollectionWalletBalance?: number;
  commissionWalletBalance?: number;
  mainWalletBalance: number;
  reservedUnsettledPool: number;
  transferableBalance: number;
  carryoverPool?: number;
  filterDate?: string | null;
  cycleKey?: string | null;
  totals: {
    totalCollected: number;
    totalDealerCommission?: number;
    totalNetCollection?: number;
    totalCommission: number;
    totalWinnerPool?: number;
    totalPaidOut: number;
    totalUnclaimedRetained: number;
    totalUnclaimedPool?: number;
    totalCarryoverUsed?: number;
    netRetained?: number;
    netProfit?: number;
    totalRefunded?: number;
    totalGameWalletTransferred?: number;
    totalCommissionTransferred?: number;
    settledGamesCount: number;
    payoutRecordsCount: number;
  };
  allTimeTotals?: {
    totalCollected: number;
    totalDealerCommission?: number;
    totalNetCollection?: number;
    totalCommission: number;
    totalWinnerPool?: number;
    totalPaidOut: number;
    totalUnclaimedRetained: number;
    totalUnclaimedPool?: number;
    totalCarryoverUsed?: number;
    netRetained?: number;
    netProfit?: number;
    totalRefunded?: number;
    totalGameWalletTransferred?: number;
    totalCommissionTransferred?: number;
    settledGamesCount: number;
  };
  walletLedgers?: {
    gameCollection: WalletLedgerSummary;
    commission: WalletLedgerSummary;
    mainAdmin: WalletLedgerSummary;
  };
  activeGameCollections: ActiveGameCollectionRow[];
  settlements: GameSettlement[];
  payoutRecords: PayoutRecord[];
  transactions: SecondWalletTransaction[];
  commissionTransactions?: CommissionWalletTransaction[];
  drawAudits?: DrawAudit[];
}

export interface BaseAccount {
  id: string;
  name: string;
  password: string;
  area: string;
  contact: string;
  wallet: number;
  commissionRate: number;
  isRestricted: boolean;
  ledger: LedgerEntry[];
  avatarUrl?: string;
}

export interface BetLimits {
  oneDigit: number;
  twoDigit: number;
  perDraw: number;
}

export interface User extends BaseAccount {
  dealerId: string;
  prizeRates: PrizeRates;
  betLimits: BetLimits;
}

export interface Dealer extends BaseAccount {
  prizeRates: PrizeRates;
}

export interface Admin {
  id: string;
  name: string;
  password: string;
  wallet: number;
  secondWallet?: number;
  gameCollectionWallet?: number;
  commissionWallet?: number;
  secretWallet?: number;
  reservedUnsettledPool?: number;
  transferableSecondWallet?: number;
  totalCollectionToday?: number;
  prizeRates: PrizeRates;
  avatarUrl?: string;
  ledger: LedgerEntry[];
  secretLedger?: SecondWalletTransaction[];
  commissionLedger?: CommissionWalletTransaction[];
}

export interface Game {
  id: string;
  name: string;
  logo: string;
  drawTime: string;
  winningNumber?: string;
  payoutsApproved?: boolean;
  isMarketOpen?: boolean;
  isManuallyClosed?: boolean;
  isVisible?: boolean;
  drawStatus?: string;
  totalPool?: number;
  dealerCommissionPool?: number;
  netPool?: number;
  winnerPool?: number;
  commissionPool?: number;
}

export enum SubGameType {
    OneDigitOpen = "1 Digit Open",
    OneDigitClose = "1 Digit Close",
    TwoDigit = "2 Digit",
    Bulk = "Bulk",
    Combo = "Combo",
}

export interface Bet {
  id: string;
  userId: string;
  dealerId: string;
  gameId: string;
  subGameType: SubGameType;
  numbers: string[];
  amountPerNumber: number;
  totalAmount: number;
  dealerCommission?: number;
  userCommission?: number;
  timestamp: Date;
  payout?: number;
  isRefunded?: boolean;
  settlementStatus?: string;
  settlementWinningNumber?: string | null;
}

export interface NumberLimit {
  id: number;
  gameType: '1-open' | '1-close' | '2-digit';
  numberValue: string;
  limitAmount: number;
}

export type UserChangeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface UserChangeRequestPayload {
  id?: string;
  name?: string;
  area?: string;
  contact?: string;
  commissionRate?: number;
  initialDeposit?: number;
  passwordSet?: boolean;
  passwordChanged?: boolean;
  prizeRates?: PrizeRates;
  betLimits?: BetLimits;
  avatarUrl?: string;
}

export interface UserChangeRequest {
  id: string;
  requestType: 'CREATE_USER' | 'UPDATE_USER';
  dealerId: string;
  dealerName?: string | null;
  targetUserId: string;
  payload: UserChangeRequestPayload;
  previousData?: UserChangeRequestPayload | null;
  status: UserChangeRequestStatus;
  adminNote?: string | null;
  reviewedBy?: string | null;
  createdAt: string;
  reviewedAt?: string | null;
}

