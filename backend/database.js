
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.join(__dirname, 'database.sqlite');
let db;

// --- ROBUST PKT MARKET TIMING ENGINE ---
function getGameCycle(drawTime) {
    if (!drawTime || typeof drawTime !== 'string' || !drawTime.includes(':')) {
        return { nowPKT: new Date(), cycleStartPKT: new Date(0), drawClosePKT: new Date(0) };
    }

    const nowUTC = new Date();
    const pktString = nowUTC.toLocaleString("en-US", { timeZone: "Asia/Karachi" });
    const nowPKT = new Date(pktString);

    const [drawH, drawM] = drawTime.split(':').map(Number);

    // Current market cycle always starts at 4:00 PM PKT
    let cycleStartPKT = new Date(nowPKT);
    cycleStartPKT.setHours(16, 0, 0, 0);

    if (nowPKT.getHours() < 16) {
        cycleStartPKT.setDate(cycleStartPKT.getDate() - 1);
    }

    let drawClosePKT = new Date(cycleStartPKT);
    drawClosePKT.setHours(drawH, drawM, 0, 0);

    if (drawH < 16) {
        drawClosePKT.setDate(drawClosePKT.getDate() + 1);
    }

    return { nowPKT, cycleStartPKT, drawClosePKT };
}

function getCycleKey(drawTime) {
    const { cycleStartPKT } = getGameCycle(drawTime || '18:00');
    const y = cycleStartPKT.getFullYear();
    const m = String(cycleStartPKT.getMonth() + 1).padStart(2, '0');
    const d = String(cycleStartPKT.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function isGameOpen(drawTime) {
    if (!drawTime) return false;
    const { nowPKT, cycleStartPKT, drawClosePKT } = getGameCycle(drawTime);
    return nowPKT >= cycleStartPKT && nowPKT < drawClosePKT;
}

function isGameEffectiveOpen(game) {
    if (!game || !game.drawTime) return false;
    if (game.isManuallyClosed) return false;
    if (game.winningNumber || game.payoutsApproved) return false;
    return isGameOpen(game.drawTime);
}

const connect = () => {
    try {
        db = new Database(DB_PATH, { timeout: 5000 });
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');

        try { db.prepare("ALTER TABLE games ADD COLUMN isVisible INTEGER DEFAULT 1").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE games ADD COLUMN isManuallyClosed INTEGER NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE admins ADD COLUMN secretWallet REAL NOT NULL DEFAULT 0").run(); } catch (e) {}

        let addedSecondWallet = false;
        try {
            db.prepare("ALTER TABLE admins ADD COLUMN secondWallet REAL NOT NULL DEFAULT 0").run();
            addedSecondWallet = true;
        } catch (e) {}

        db.exec(`
            CREATE TABLE IF NOT EXISTS second_wallet_transactions (
                id TEXT PRIMARY KEY,
                adminId TEXT NOT NULL,
                gameId TEXT,
                gameName TEXT,
                userId TEXT,
                userName TEXT,
                betId TEXT,
                settlementId TEXT,
                txType TEXT NOT NULL,
                description TEXT NOT NULL,
                grossAmount REAL NOT NULL DEFAULT 0,
                debit REAL NOT NULL DEFAULT 0,
                credit REAL NOT NULL DEFAULT 0,
                balance REAL NOT NULL,
                timestamp TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS game_settlements (
                id TEXT PRIMARY KEY,
                gameId TEXT NOT NULL,
                gameName TEXT NOT NULL,
                drawTime TEXT,
                cycleKey TEXT NOT NULL,
                winningNumber TEXT NOT NULL,
                totalCollection REAL NOT NULL,
                commissionRate REAL NOT NULL DEFAULT 0.10,
                commissionAmount REAL NOT NULL,
                winnerPoolAmount REAL NOT NULL,
                totalPaidOut REAL NOT NULL,
                unclaimedRetained REAL NOT NULL DEFAULT 0,
                winnersCount INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'SETTLED',
                verifiedBy TEXT,
                settledAt TEXT NOT NULL,
                UNIQUE(gameId, cycleKey)
            );
            CREATE TABLE IF NOT EXISTS payout_records (
                id TEXT PRIMARY KEY,
                settlementId TEXT NOT NULL,
                gameId TEXT NOT NULL,
                gameName TEXT NOT NULL,
                cycleKey TEXT NOT NULL,
                betId TEXT NOT NULL,
                userId TEXT NOT NULL,
                userName TEXT,
                subGameType TEXT NOT NULL,
                matchedNumbers TEXT NOT NULL,
                winningStake REAL NOT NULL,
                payoutAmount REAL NOT NULL,
                winningNumber TEXT NOT NULL,
                settledAt TEXT NOT NULL,
                UNIQUE(betId, cycleKey)
            );
            CREATE TABLE IF NOT EXISTS draw_audits (
                id TEXT PRIMARY KEY,
                gameId TEXT NOT NULL,
                gameName TEXT NOT NULL,
                cycleKey TEXT NOT NULL,
                drawStage TEXT NOT NULL DEFAULT 'FINAL',
                winningNumber TEXT NOT NULL,
                generationMode TEXT NOT NULL DEFAULT 'AUTO_CSPRNG',
                drawSeed TEXT NOT NULL,
                betsDigest TEXT NOT NULL,
                proofHash TEXT NOT NULL,
                participatingBetsCount INTEGER NOT NULL DEFAULT 0,
                totalCollection REAL NOT NULL DEFAULT 0,
                commissionAmount REAL NOT NULL DEFAULT 0,
                winnerPoolAmount REAL NOT NULL DEFAULT 0,
                totalPaidOut REAL NOT NULL DEFAULT 0,
                unclaimedRetained REAL NOT NULL DEFAULT 0,
                winnersCount INTEGER NOT NULL DEFAULT 0,
                settlementId TEXT,
                generatedAt TEXT NOT NULL,
                UNIQUE(gameId, cycleKey, drawStage)
            );
            CREATE TABLE IF NOT EXISTS system_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sw_tx_gameId ON second_wallet_transactions(gameId);
            CREATE INDEX IF NOT EXISTS idx_sw_tx_timestamp ON second_wallet_transactions(timestamp);
            CREATE INDEX IF NOT EXISTS idx_settlements_gameId ON game_settlements(gameId);
            CREATE INDEX IF NOT EXISTS idx_payouts_settlementId ON payout_records(settlementId);
            CREATE INDEX IF NOT EXISTS idx_draw_audits_generatedAt ON draw_audits(generatedAt);
        `);

        // Carry over prior secretWallet balance cleanly if upgrading an existing DB
        if (addedSecondWallet) {
            try {
                db.prepare("UPDATE admins SET secondWallet = COALESCE(secretWallet, 0) WHERE secondWallet = 0 AND COALESCE(secretWallet, 0) > 0").run();
            } catch (e) {}
        }

        console.log('[DB] Database connected.');
        return true;
    } catch (error) {
        console.error('[DB] Connection failed:', error.message);
        return false;
    }
};

const isSchemaValid = () => {
    try {
        if (!db) return false;
        const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='admins'");
        const result = stmt.get();
        return !!result;
    } catch (error) {
        return false;
    }
};

const getReservedUnsettledPool = () => {
    if (!db) return 0;
    const row = db.prepare(`
        SELECT COALESCE(SUM(b.totalAmount), 0) as reserved
        FROM bets b
        JOIN games g ON g.id = b.gameId
        WHERE COALESCE(g.payoutsApproved, 0) = 0
    `).get();
    return Math.round((Number(row?.reserved) || 0) * 100) / 100;
};

const findAccountById = (id, table) => {
    if (!db) return null;
    try {
        const stmt = db.prepare(`SELECT * FROM ${table} WHERE LOWER(id) = LOWER(?)`);
        const account = stmt.get(id);
        if (!account) return null;

        if (table !== 'games') {
            const expectedType = table.slice(0, -1).toUpperCase();
            account.ledger = db.prepare('SELECT * FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND UPPER(accountType) = ? ORDER BY timestamp ASC').all(id, expectedType);
            if (table === 'admins') {
                const swBalance = Number(account.secondWallet ?? account.secretWallet) || 0;
                const reserved = getReservedUnsettledPool();
                account.secondWallet = swBalance;
                account.secretWallet = swBalance;
                account.reservedUnsettledPool = reserved;
                account.transferableSecondWallet = Math.max(0, Math.round((swBalance - reserved) * 100) / 100);
                account.secretLedger = db.prepare("SELECT * FROM second_wallet_transactions WHERE LOWER(adminId) = LOWER(?) ORDER BY timestamp ASC").all(id);
            }
        } else {
            account.isManuallyClosed = !!account.isManuallyClosed;
            account.payoutsApproved = !!account.payoutsApproved;
            account.isMarketOpen = isGameEffectiveOpen(account);
            account.isVisible = account.isVisible !== 0;
            const poolRow = db.prepare('SELECT COALESCE(SUM(totalAmount), 0) as totalPool FROM bets WHERE gameId = ?').get(account.id);
            account.totalPool = Math.round((poolRow ? poolRow.totalPool : 0) * 100) / 100;
            account.commissionPool = Math.round(account.totalPool * 0.10 * 100) / 100;
            account.winnerPool = Math.round((account.totalPool - account.commissionPool) * 100) / 100;
        }

        const defaultPrizeRates = { oneDigitOpen: 90, oneDigitClose: 90, twoDigit: 900 };
        const defaultBetLimits = { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 };

        if (account.prizeRates && typeof account.prizeRates === 'string') {
            try { account.prizeRates = JSON.parse(account.prizeRates); } catch (e) { account.prizeRates = defaultPrizeRates; }
        } else if (!account.prizeRates && table !== 'games') {
            account.prizeRates = defaultPrizeRates;
        }

        if (account.betLimits && typeof account.betLimits === 'string') {
            try { account.betLimits = JSON.parse(account.betLimits); } catch (e) { account.betLimits = defaultBetLimits; }
        } else if (!account.betLimits && table === 'users') {
            account.betLimits = defaultBetLimits;
        }

        if ('isRestricted' in account) account.isRestricted = !!account.isRestricted;

        return account;
    } catch (e) {
        console.error('[DB] findAccountById error:', e);
        return null;
    }
};

const findAccountForLogin = (loginId) => {
    if (!db) return { account: null, role: null };
    const lowerCaseLoginId = loginId.toLowerCase();
    const tables = [{ name: 'users', role: 'USER' }, { name: 'dealers', role: 'DEALER' }, { name: 'admins', role: 'ADMIN' }];
    for (const tableInfo of tables) {
        try {
            const stmt = db.prepare(`SELECT * FROM ${tableInfo.name} WHERE LOWER(id) = ?`);
            const account = stmt.get(lowerCaseLoginId);
            if (account) return { account, role: tableInfo.role };
        } catch (e) {}
    }
    return { account: null, role: null };
};

const updatePassword = (accountId, contact, newPassword) => {
    if (!db) return false;
    const tables = ['users', 'dealers'];
    for (const table of tables) {
        try {
            const result = db.prepare(`UPDATE ${table} SET password = ? WHERE LOWER(id) = LOWER(?) AND contact = ?`).run(newPassword, accountId, contact);
            if (result.changes > 0) return true;
        } catch (e) {}
    }
    return false;
};

const getAllFromTable = (table, withLedger = false) => {
    if (!db) return [];
    try {
        let gamePoolMap = null;
        if (table === 'games') {
            const poolRows = db.prepare('SELECT gameId, COALESCE(SUM(totalAmount), 0) as totalPool FROM bets GROUP BY gameId').all();
            gamePoolMap = new Map(poolRows.map(r => [r.gameId, r.totalPool]));
        }
        return db.prepare(`SELECT * FROM ${table}`).all().map(acc => {
            try {
                if (withLedger && acc.id) {
                    const expectedType = table.slice(0, -1).toUpperCase();
                    acc.ledger = db.prepare('SELECT * FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND UPPER(accountType) = ? ORDER BY timestamp ASC').all(acc.id, expectedType);
                }
                if (table === 'games' && acc.drawTime) {
                    acc.isManuallyClosed = !!acc.isManuallyClosed;
                    acc.payoutsApproved = !!acc.payoutsApproved;
                    acc.isMarketOpen = isGameEffectiveOpen(acc);
                    acc.isVisible = acc.isVisible !== 0;
                    const totalPool = Math.round((gamePoolMap ? (gamePoolMap.get(acc.id) || 0) : 0) * 100) / 100;
                    acc.totalPool = totalPool;
                    acc.commissionPool = Math.round(totalPool * 0.10 * 100) / 100;
                    acc.winnerPool = Math.round((totalPool - acc.commissionPool) * 100) / 100;
                }

                if (acc.prizeRates && typeof acc.prizeRates === 'string') {
                    try { acc.prizeRates = JSON.parse(acc.prizeRates); } catch (e) { acc.prizeRates = { oneDigitOpen: 0, oneDigitClose: 0, twoDigit: 0 }; }
                }
                if (acc.betLimits && typeof acc.betLimits === 'string') {
                    try { acc.betLimits = JSON.parse(acc.betLimits); } catch (e) { acc.betLimits = { oneDigit: 0, twoDigit: 0, perDraw: 0 }; }
                }

                if (table === 'bets' && acc.numbers && typeof acc.numbers === 'string') acc.numbers = JSON.parse(acc.numbers);
                if ('isRestricted' in acc) acc.isRestricted = !!acc.isRestricted;
            } catch (e) { console.error(`[DB] Row parse error in ${table}:`, e); }
            return acc;
        });
    } catch (err) {
        console.error(`[DB] Fetch failed for ${table}:`, err.message);
        return [];
    }
};

const runInTransaction = (fn) => {
    if (!db) throw new Error("Database not connected");
    return db.transaction(fn)();
};

const toggleGameVisibility = (id) => {
    const game = db.prepare('SELECT isVisible FROM games WHERE id = ?').get(id);
    if (!game) return null;
    const newStatus = game.isVisible ? 0 : 1;
    db.prepare('UPDATE games SET isVisible = ? WHERE id = ?').run(newStatus, id);
    return findAccountById(id, 'games');
};

const closeMarketManually = (id) => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!game) throw { status: 404, message: 'Market not found.' };
    if (game.winningNumber || game.payoutsApproved) {
        throw { status: 400, message: 'Result has already been declared for this market.' };
    }
    db.prepare('UPDATE games SET isManuallyClosed = 1 WHERE id = ?').run(id);
    return findAccountById(id, 'games');
};

const reopenMarketManually = (id) => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!game) throw { status: 404, message: 'Market not found.' };
    if (game.winningNumber || game.payoutsApproved) {
        throw { status: 400, message: 'Cannot reopen a market after result declaration or settlement.' };
    }
    if (!isGameOpen(game.drawTime)) {
        throw { status: 400, message: `Draw time (${game.drawTime} PKT) has already closed for this cycle.` };
    }
    db.prepare('UPDATE games SET isManuallyClosed = 0 WHERE id = ?').run(id);
    return findAccountById(id, 'games');
};

const addLedgerEntry = (accountId, accountType, description, debit, credit) => {
    const table = accountType.toLowerCase() + 's';
    const account = db.prepare(`SELECT wallet FROM ${table} WHERE LOWER(id) = LOWER(?)`).get(accountId);
    if (!account) throw { status: 404, message: `Account (${accountType}) not found.` };
    const lastBalance = Number(account.wallet) || 0;
    const debitAmt = Math.round((Number(debit) || 0) * 100) / 100;
    const creditAmt = Math.round((Number(credit) || 0) * 100) / 100;
    if (debitAmt > 0 && accountType !== 'ADMIN' && lastBalance < debitAmt) {
        throw { status: 400, message: `Insufficient funds available.` };
    }
    const newBalance = Math.round((lastBalance - debitAmt + creditAmt) * 100) / 100;
    db.prepare('INSERT INTO ledgers (id, accountId, accountType, timestamp, description, debit, credit, balance) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        uuidv4(), accountId, accountType, new Date().toISOString(), description, debitAmt, creditAmt, newBalance
    );
    db.prepare(`UPDATE ${table} SET wallet = ? WHERE LOWER(id) = LOWER(?)`).run(newBalance, accountId);
};

const transferWalletFunds = ({ fromId, fromType, toId, toType, amount, fromDesc, toDesc }) => {
    const amt = Math.round((Number(amount) || 0) * 100) / 100;
    if (!Number.isFinite(amt) || amt <= 0) {
        throw { status: 400, message: 'Transfer amount must be greater than zero.' };
    }
    runInTransaction(() => {
        addLedgerEntry(fromId, fromType, fromDesc, amt, 0);
        addLedgerEntry(toId, toType, toDesc, 0, amt);
    });
    return { amount: amt };
};

const addSecondWalletTransaction = ({
    adminId = 'Guru',
    gameId = null,
    gameName = null,
    userId = null,
    userName = null,
    betId = null,
    settlementId = null,
    txType,
    description,
    grossAmount = 0,
    debit = 0,
    credit = 0
}) => {
    const adminRow = db.prepare('SELECT id, secondWallet FROM admins WHERE LOWER(id) = LOWER(?)').get(adminId);
    if (!adminRow) throw { status: 404, message: 'Admin account not found.' };
    const lastBalance = Number(adminRow.secondWallet) || 0;
    const debitAmt = Math.round((Number(debit) || 0) * 100) / 100;
    const creditAmt = Math.round((Number(credit) || 0) * 100) / 100;
    const grossAmt = Math.round((Number(grossAmount) || 0) * 100) / 100;

    if (debitAmt > 0 && lastBalance < debitAmt) {
        throw { status: 400, message: 'Insufficient funds in Second Wallet.' };
    }

    const newBalance = Math.round((lastBalance - debitAmt + creditAmt) * 100) / 100;
    const txId = uuidv4();
    db.prepare(`
        INSERT INTO second_wallet_transactions
        (id, adminId, gameId, gameName, userId, userName, betId, settlementId, txType, description, grossAmount, debit, credit, balance, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        txId,
        adminRow.id,
        gameId,
        gameName,
        userId,
        userName,
        betId,
        settlementId,
        txType,
        description,
        grossAmt,
        debitAmt,
        creditAmt,
        newBalance,
        new Date().toISOString()
    );
    db.prepare('UPDATE admins SET secondWallet = ?, secretWallet = ? WHERE id = ?').run(newBalance, newBalance, adminRow.id);
    return { txId, newBalance };
};

const transferFromSecondWallet = (adminId, amount) => {
    const amt = Math.round((Number(amount) || 0) * 100) / 100;
    if (!amt || isNaN(amt) || amt <= 0) {
        throw { status: 400, message: 'Invalid transfer amount.' };
    }
    let updatedAdmin;
    runInTransaction(() => {
        const adminRow = db.prepare('SELECT id, secondWallet FROM admins WHERE LOWER(id) = LOWER(?)').get(adminId);
        if (!adminRow) throw { status: 404, message: 'Admin account not found.' };
        const currentSecondWallet = Number(adminRow.secondWallet) || 0;
        const reserved = getReservedUnsettledPool();
        const transferable = Math.max(0, Math.round((currentSecondWallet - reserved) * 100) / 100);

        if (amt > transferable) {
            throw {
                status: 400,
                message: `Cannot transfer PKR ${amt.toLocaleString()}. Available settled balance is PKR ${transferable.toLocaleString()} (PKR ${reserved.toLocaleString()} reserved for active unsettled games).`
            };
        }

        addSecondWalletTransaction({
            adminId: adminRow.id,
            txType: 'TRANSFER_TO_MAIN',
            description: 'Settled Commission Transfer to Main Admin Wallet',
            grossAmount: amt,
            debit: amt,
            credit: 0
        });
        addLedgerEntry(adminRow.id, 'ADMIN', 'Transfer from Second Wallet (Collection & Commission)', 0, amt);
        updatedAdmin = findAccountById(adminRow.id, 'admins');
    });
    return updatedAdmin;
};

const getMatchingNumbersAndStakeForBet = (bet, game) => {
    if (!game || !game.winningNumber || game.winningNumber.endsWith('_')) {
        return { matchedNumbers: [], winningStake: 0 };
    }
    const nums = Array.isArray(bet.numbers) ? bet.numbers : JSON.parse(bet.numbers);
    const matchedNumbers = nums.filter(n => {
        if (bet.subGameType === "1 Digit Open") {
            return game.winningNumber.length === 2 && n === game.winningNumber[0];
        }
        if (bet.subGameType === "1 Digit Close") {
            return game.name === 'AKC'
                ? n === game.winningNumber
                : (game.winningNumber.length === 2 && n === game.winningNumber[1]);
        }
        return game.winningNumber.length === 2 && n === game.winningNumber;
    });
    return {
        matchedNumbers,
        winningStake: matchedNumbers.length * (Number(bet.amountPerNumber) || 0)
    };
};

const getMatchingStakeForBet = (bet, game) => {
    return getMatchingNumbersAndStakeForBet(bet, game).winningStake;
};

const validateWinningNumberForGame = (game, rawNumber) => {
    const clean = String(rawNumber ?? '').trim();
    if (game.name === 'AK' || game.name === 'AKC') {
        if (!/^\d$/.test(clean)) {
            throw { status: 400, message: `Invalid result for ${game.name}. Enter a single digit (0-9).` };
        }
        return clean;
    }
    if (!/^\d{2}$/.test(clean)) {
        throw { status: 400, message: `Invalid result for ${game.name}. Enter a 2-digit number (00-99).` };
    }
    return clean;
};

const settleGamePayoutsInternal = (gameId, verifiedBy = 'Guru') => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
    if (!game || !game.winningNumber || game.winningNumber.endsWith('_')) {
        return null;
    }
    if (game.payoutsApproved) {
        throw { status: 409, message: `Duplicate settlement blocked: ${game.name} has already been settled.` };
    }

    const cycleKey = getCycleKey(game.drawTime);
    const existingSettlement = db.prepare('SELECT id FROM game_settlements WHERE gameId = ? AND cycleKey = ?').get(gameId, cycleKey);
    if (existingSettlement) {
        throw { status: 409, message: `Duplicate settlement blocked: ${game.name} (${cycleKey}) already has a settlement record.` };
    }

    const gameBets = db.prepare('SELECT * FROM bets WHERE gameId = ? ORDER BY timestamp ASC').all(gameId).map(b => ({
        ...b,
        numbers: JSON.parse(b.numbers)
    }));
    const allUsers = Object.fromEntries(getAllFromTable('users').map(u => [u.id, u]));
    const adminRow = db.prepare("SELECT id, secondWallet FROM admins WHERE LOWER(id) = 'guru'").get();
    if (!adminRow) throw { status: 500, message: 'Admin wallet account unavailable.' };

    const totalCollection = Math.round(gameBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
    const commissionAmount = Math.round(totalCollection * 0.10 * 100) / 100;
    const winnerPoolAmount = Math.round((totalCollection - commissionAmount) * 100) / 100;

    const winningEntries = [];
    gameBets.forEach(bet => {
        const { matchedNumbers, winningStake } = getMatchingNumbersAndStakeForBet(bet, game);
        if (winningStake > 0) {
            winningEntries.push({ bet, matchedNumbers, winningStake });
        }
    });

    const validWinningEntries = winningEntries.filter(({ bet }) => !!allUsers[bet.userId]);
    const totalWinningStake = validWinningEntries.reduce((sum, entry) => sum + entry.winningStake, 0);

    const settledAt = new Date().toISOString();
    const settlementId = uuidv4();

    // Pre-compute exact payouts across all valid winning clients so totalPaidOut equals winnerPoolAmount
    const payoutPlan = [];
    let totalPaidOut = 0;
    if (totalWinningStake > 0 && winnerPoolAmount > 0) {
        let distributed = 0;
        validWinningEntries.forEach(({ bet, matchedNumbers, winningStake }, index) => {
            const user = allUsers[bet.userId];
            const isLast = index === validWinningEntries.length - 1;
            const userPrize = isLast
                ? Math.round((winnerPoolAmount - distributed) * 100) / 100
                : Math.round(((winningStake / totalWinningStake) * winnerPoolAmount) * 100) / 100;
            if (userPrize > 0) {
                distributed = Math.round((distributed + userPrize) * 100) / 100;
                payoutPlan.push({ bet, user, matchedNumbers, winningStake, userPrize });
            }
        });
        totalPaidOut = distributed;
    }

    const unclaimedRetained = Math.round((winnerPoolAmount - totalPaidOut) * 100) / 100;
    const currentSecondWallet = Number(adminRow.secondWallet) || 0;
    if (totalPaidOut > currentSecondWallet) {
        throw {
            status: 400,
            message: `Settlement halted: Second Wallet balance (PKR ${currentSecondWallet.toLocaleString()}) is below required winner payouts (PKR ${totalPaidOut.toLocaleString()}).`
        };
    }

    // Lock settlement in DB first (enforces UNIQUE(gameId, cycleKey))
    db.prepare(`
        INSERT INTO game_settlements
        (id, gameId, gameName, drawTime, cycleKey, winningNumber, totalCollection, commissionRate, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained, winnersCount, status, verifiedBy, settledAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        settlementId,
        game.id,
        game.name,
        game.drawTime,
        cycleKey,
        game.winningNumber,
        totalCollection,
        0.10,
        commissionAmount,
        winnerPoolAmount,
        totalPaidOut,
        unclaimedRetained,
        payoutPlan.length,
        'SETTLED',
        verifiedBy,
        settledAt
    );

    const insertPayoutStmt = db.prepare(`
        INSERT INTO payout_records
        (id, settlementId, gameId, gameName, cycleKey, betId, userId, userName, subGameType, matchedNumbers, winningStake, payoutAmount, winningNumber, settledAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    payoutPlan.forEach(({ bet, user, matchedNumbers, winningStake, userPrize }) => {
        insertPayoutStmt.run(
            uuidv4(),
            settlementId,
            game.id,
            game.name,
            cycleKey,
            bet.id,
            user.id,
            user.name,
            bet.subGameType,
            JSON.stringify(matchedNumbers),
            winningStake,
            userPrize,
            game.winningNumber,
            settledAt
        );
        addLedgerEntry(user.id, 'USER', `Winner Payout (90% Pool): ${game.name} #${game.winningNumber}`, 0, userPrize);
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            userId: user.id,
            userName: user.name,
            betId: bet.id,
            settlementId,
            txType: 'WINNER_PAYOUT',
            description: `90% Winner Payout: ${game.name} #${game.winningNumber} -> ${user.name}`,
            grossAmount: userPrize,
            debit: userPrize,
            credit: 0
        });
    });

    if (commissionAmount > 0) {
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            settlementId,
            txType: 'COMMISSION',
            description: `10% Platform Commission Retained: ${game.name} #${game.winningNumber} (Pool PKR ${totalCollection.toLocaleString()})`,
            grossAmount: commissionAmount,
            debit: 0,
            credit: 0
        });
    }

    if (unclaimedRetained > 0) {
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            settlementId,
            txType: 'UNCLAIMED_RETENTION',
            description: `Unclaimed 90% Pool Retained (No Winners): ${game.name} #${game.winningNumber}`,
            grossAmount: unclaimedRetained,
            debit: 0,
            credit: 0
        });
    }

    db.prepare('UPDATE games SET payoutsApproved = 1, isManuallyClosed = 1 WHERE id = ?').run(gameId);

    return db.prepare('SELECT * FROM game_settlements WHERE id = ?').get(settlementId);
};

const computeBetsDigest = (gameBets) => {
    const canonical = [...(gameBets || [])]
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .map(b => ({
            id: b.id,
            userId: b.userId,
            subGameType: b.subGameType,
            numbers: typeof b.numbers === 'string' ? JSON.parse(b.numbers) : b.numbers,
            amountPerNumber: Number(b.amountPerNumber) || 0,
            totalAmount: Number(b.totalAmount) || 0,
            timestamp: b.timestamp
        }));
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
};

const computeDrawProofHash = ({ gameId, cycleKey, drawStage, drawSeed, winningNumber, betsDigest, generatedAt }) => {
    const payload = `${gameId}|${cycleKey}|${drawStage}|${drawSeed}|${winningNumber}|${betsDigest}|${generatedAt}`;
    return crypto.createHash('sha256').update(payload).digest('hex');
};

const generateIndependentWinningNumber = (gameName) => {
    // Generated strictly via CSPRNG before inspecting any client bets or stakes
    if (gameName === 'AK' || gameName === 'AKC') {
        return String(crypto.randomInt(0, 10));
    }
    return String(crypto.randomInt(0, 100)).padStart(2, '0');
};

const recordDrawAudit = ({
    game,
    cycleKey,
    drawStage = 'FINAL',
    winningNumber,
    generationMode = 'AUTO_CSPRNG',
    drawSeed,
    betsDigest,
    participatingBetsCount = 0,
    totalCollection = 0,
    commissionAmount = 0,
    winnerPoolAmount = 0,
    totalPaidOut = 0,
    unclaimedRetained = 0,
    winnersCount = 0,
    settlementId = null
}) => {
    const generatedAt = new Date().toISOString();
    const proofHash = computeDrawProofHash({
        gameId: game.id,
        cycleKey,
        drawStage,
        drawSeed,
        winningNumber,
        betsDigest,
        generatedAt
    });
    const auditId = uuidv4();
    db.prepare(`
        INSERT INTO draw_audits
        (id, gameId, gameName, cycleKey, drawStage, winningNumber, generationMode, drawSeed, betsDigest, proofHash, participatingBetsCount, totalCollection, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained, winnersCount, settlementId, generatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        auditId,
        game.id,
        game.name,
        cycleKey,
        drawStage,
        winningNumber,
        generationMode,
        drawSeed,
        betsDigest,
        proofHash,
        participatingBetsCount,
        Math.round((Number(totalCollection) || 0) * 100) / 100,
        Math.round((Number(commissionAmount) || 0) * 100) / 100,
        Math.round((Number(winnerPoolAmount) || 0) * 100) / 100,
        Math.round((Number(totalPaidOut) || 0) * 100) / 100,
        Math.round((Number(unclaimedRetained) || 0) * 100) / 100,
        winnersCount,
        settlementId,
        generatedAt
    );
    return db.prepare('SELECT * FROM draw_audits WHERE id = ?').get(auditId);
};

const executeAutomatedDrawForGame = (gameId, triggeredBy = 'AUTO_SCHEDULER') => {
    let finalGame = null;
    let settlement = null;
    let audit = null;

    runInTransaction(() => {
        const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
        if (!game) throw { status: 404, message: 'Market not found.' };

        if (game.payoutsApproved || (game.winningNumber && !game.winningNumber.endsWith('_'))) {
            throw { status: 409, message: `Duplicate draw blocked: ${game.name} already has a verified automated result.` };
        }

        const isPartialAK = game.name === 'AK' && !!game.winningNumber && game.winningNumber.endsWith('_');
        if (!isPartialAK && isGameEffectiveOpen(game)) {
            throw { status: 400, message: `Market "${game.name}" is still open for betting. Automated draw triggers after market close.` };
        }

        const cycleKey = getCycleKey(game.drawTime);

        if (isPartialAK) {
            const akcGame = db.prepare("SELECT * FROM games WHERE name = 'AKC'").get();
            if (!akcGame || !akcGame.winningNumber || !/^\d$/.test(akcGame.winningNumber)) {
                throw { status: 400, message: `AK open digit (${game.winningNumber.slice(0, 1)}) is locked. Waiting for AKC close digit.` };
            }
            const akBets = db.prepare('SELECT * FROM bets WHERE gameId = ? ORDER BY timestamp ASC, id ASC').all(game.id);
            const akBetsDigest = computeBetsDigest(akBets);
            const combined = game.winningNumber.slice(0, 1) + akcGame.winningNumber;
            db.prepare('UPDATE games SET winningNumber = ?, isManuallyClosed = 1 WHERE id = ?').run(combined, game.id);
            settlement = settleGamePayoutsInternal(game.id, triggeredBy);
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'FINAL',
                winningNumber: combined,
                generationMode: 'AUTO_CSPRNG',
                drawSeed: `AK_OPEN(${game.winningNumber.slice(0, 1)})+AKC(${akcGame.winningNumber})`,
                betsDigest: akBetsDigest,
                participatingBetsCount: akBets.length,
                totalCollection: settlement?.totalCollection || 0,
                commissionAmount: settlement?.commissionAmount || 0,
                winnerPoolAmount: settlement?.winnerPoolAmount || 0,
                totalPaidOut: settlement?.totalPaidOut || 0,
                unclaimedRetained: settlement?.unclaimedRetained || 0,
                winnersCount: settlement?.winnersCount || 0,
                settlementId: settlement?.id || null
            });
            finalGame = findAccountById(gameId, 'games');
            return;
        }

        // 1. Independently generate CSPRNG seed & winning number BEFORE reading bets
        const drawSeed = crypto.randomBytes(16).toString('hex');
        const generatedNumber = generateIndependentWinningNumber(game.name);

        // 2. Snapshot participating bets and digest AFTER number generation
        const gameBets = db.prepare('SELECT * FROM bets WHERE gameId = ? ORDER BY timestamp ASC, id ASC').all(gameId);
        const betsDigest = computeBetsDigest(gameBets);
        const totalCollection = Math.round(gameBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
        const projectedCommission = Math.round(totalCollection * 0.10 * 100) / 100;
        const projectedWinnerPool = Math.round((totalCollection - projectedCommission) * 100) / 100;

        if (game.name === 'AK') {
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'OPEN_DIGIT',
                winningNumber: generatedNumber,
                generationMode: 'AUTO_CSPRNG',
                drawSeed,
                betsDigest,
                participatingBetsCount: gameBets.length,
                totalCollection,
                commissionAmount: projectedCommission,
                winnerPoolAmount: projectedWinnerPool,
                totalPaidOut: 0,
                unclaimedRetained: 0,
                winnersCount: 0,
                settlementId: null
            });

            const akcGame = db.prepare("SELECT * FROM games WHERE name = 'AKC'").get();
            if (akcGame && akcGame.winningNumber && /^\d$/.test(akcGame.winningNumber)) {
                const combined = generatedNumber + akcGame.winningNumber;
                db.prepare('UPDATE games SET winningNumber = ?, isManuallyClosed = 1 WHERE id = ?').run(combined, gameId);
                settlement = settleGamePayoutsInternal(gameId, triggeredBy);
                audit = recordDrawAudit({
                    game,
                    cycleKey,
                    drawStage: 'FINAL',
                    winningNumber: combined,
                    generationMode: 'AUTO_CSPRNG',
                    drawSeed: `AK_OPEN(${drawSeed})+AKC(${akcGame.winningNumber})`,
                    betsDigest,
                    participatingBetsCount: gameBets.length,
                    totalCollection: settlement?.totalCollection || 0,
                    commissionAmount: settlement?.commissionAmount || 0,
                    winnerPoolAmount: settlement?.winnerPoolAmount || 0,
                    totalPaidOut: settlement?.totalPaidOut || 0,
                    unclaimedRetained: settlement?.unclaimedRetained || 0,
                    winnersCount: settlement?.winnersCount || 0,
                    settlementId: settlement?.id || null
                });
            } else {
                db.prepare('UPDATE games SET winningNumber = ?, isManuallyClosed = 1 WHERE id = ?').run(`${generatedNumber}_`, gameId);
            }
        } else if (game.name === 'AKC') {
            db.prepare('UPDATE games SET winningNumber = ?, isManuallyClosed = 1 WHERE id = ?').run(generatedNumber, gameId);
            settlement = settleGamePayoutsInternal(gameId, triggeredBy);
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'FINAL',
                winningNumber: generatedNumber,
                generationMode: 'AUTO_CSPRNG',
                drawSeed,
                betsDigest,
                participatingBetsCount: gameBets.length,
                totalCollection: settlement?.totalCollection || 0,
                commissionAmount: settlement?.commissionAmount || 0,
                winnerPoolAmount: settlement?.winnerPoolAmount || 0,
                totalPaidOut: settlement?.totalPaidOut || 0,
                unclaimedRetained: settlement?.unclaimedRetained || 0,
                winnersCount: settlement?.winnersCount || 0,
                settlementId: settlement?.id || null
            });

            const akGame = db.prepare("SELECT * FROM games WHERE name = 'AK'").get();
            if (akGame && akGame.winningNumber && akGame.winningNumber.endsWith('_') && !akGame.payoutsApproved) {
                const akOpenDigit = akGame.winningNumber.slice(0, 1);
                const akCombined = akOpenDigit + generatedNumber;
                const akCycleKey = getCycleKey(akGame.drawTime);
                const akBets = db.prepare('SELECT * FROM bets WHERE gameId = ? ORDER BY timestamp ASC, id ASC').all(akGame.id);
                const akBetsDigest = computeBetsDigest(akBets);
                db.prepare("UPDATE games SET winningNumber = ?, isManuallyClosed = 1 WHERE id = ?").run(akCombined, akGame.id);
                const akSettlement = settleGamePayoutsInternal(akGame.id, triggeredBy);
                recordDrawAudit({
                    game: akGame,
                    cycleKey: akCycleKey,
                    drawStage: 'FINAL',
                    winningNumber: akCombined,
                    generationMode: 'AUTO_CSPRNG',
                    drawSeed: `AK_OPEN(${akOpenDigit})+AKC(${drawSeed})`,
                    betsDigest: akBetsDigest,
                    participatingBetsCount: akBets.length,
                    totalCollection: akSettlement?.totalCollection || 0,
                    commissionAmount: akSettlement?.commissionAmount || 0,
                    winnerPoolAmount: akSettlement?.winnerPoolAmount || 0,
                    totalPaidOut: akSettlement?.totalPaidOut || 0,
                    unclaimedRetained: akSettlement?.unclaimedRetained || 0,
                    winnersCount: akSettlement?.winnersCount || 0,
                    settlementId: akSettlement?.id || null
                });
            }
        } else {
            db.prepare('UPDATE games SET winningNumber = ?, isManuallyClosed = 1 WHERE id = ?').run(generatedNumber, gameId);
            settlement = settleGamePayoutsInternal(gameId, triggeredBy);
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'FINAL',
                winningNumber: generatedNumber,
                generationMode: 'AUTO_CSPRNG',
                drawSeed,
                betsDigest,
                participatingBetsCount: gameBets.length,
                totalCollection: settlement?.totalCollection || 0,
                commissionAmount: settlement?.commissionAmount || 0,
                winnerPoolAmount: settlement?.winnerPoolAmount || 0,
                totalPaidOut: settlement?.totalPaidOut || 0,
                unclaimedRetained: settlement?.unclaimedRetained || 0,
                winnersCount: settlement?.winnersCount || 0,
                settlementId: settlement?.id || null
            });
        }

        finalGame = findAccountById(gameId, 'games');
    });

    return { game: finalGame, settlement, audit };
};

const processAutomatedDraws = () => {
    if (!db || !isSchemaValid()) return [];
    const results = [];
    const games = db.prepare('SELECT * FROM games ORDER BY drawTime ASC').all();
    const akcGame = games.find(g => g.name === 'AKC');

    for (const game of games) {
        if (game.payoutsApproved) continue;
        if (isGameEffectiveOpen(game)) continue;
        if (game.winningNumber && !game.winningNumber.endsWith('_')) continue;
        if (game.winningNumber && game.winningNumber.endsWith('_')) {
            if (!akcGame || !akcGame.winningNumber || !/^\d$/.test(akcGame.winningNumber)) {
                continue;
            }
        }
        try {
            const res = executeAutomatedDrawForGame(game.id, 'AUTO_SCHEDULER');
            if (res) {
                results.push(res);
                console.log(`[AUTO-DRAW] ${game.name} drawn #${res.game?.winningNumber} | Proof: ${res.audit?.proofHash?.slice(0, 12)}...`);
            }
        } catch (err) {
            if (err && err.status !== 409 && err.status !== 400) {
                console.error(`[AUTO-DRAW] Failed for ${game.name}:`, err.message || err);
            }
        }
    }
    return results;
};

const getPublicDrawAudits = (limit = 50) => {
    if (!db) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return db.prepare(`
        SELECT id, gameId, gameName, cycleKey, drawStage, winningNumber, generationMode, drawSeed, betsDigest, proofHash,
               participatingBetsCount, totalCollection, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained,
               winnersCount, settlementId, generatedAt
        FROM draw_audits
        ORDER BY generatedAt DESC
        LIMIT ?
    `).all(safeLimit);
};

const verifyDrawAudit = (auditId) => {
    if (!db) throw { status: 503, message: 'Database unavailable.' };
    const audit = db.prepare('SELECT * FROM draw_audits WHERE id = ?').get(auditId);
    if (!audit) throw { status: 404, message: 'Draw audit record not found.' };
    const expectedProofHash = computeDrawProofHash({
        gameId: audit.gameId,
        cycleKey: audit.cycleKey,
        drawStage: audit.drawStage,
        drawSeed: audit.drawSeed,
        winningNumber: audit.winningNumber,
        betsDigest: audit.betsDigest,
        generatedAt: audit.generatedAt
    });
    return {
        audit,
        expectedProofHash,
        verified: expectedProofHash === audit.proofHash
    };
};

const declareWinnerForGame = (gameId, _winningNumber, verifiedBy = 'Guru') => {
    return executeAutomatedDrawForGame(gameId, verifiedBy);
};

const updateWinningNumber = () => {
    throw { status: 403, message: 'Draw results are generated automatically via audited CSPRNG and cannot be altered.' };
};

const approvePayoutsForGame = (gameId, verifiedBy = 'Guru') => {
    let updatedGame;
    runInTransaction(() => {
        const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
        if (!game || !game.winningNumber || (game.name === 'AK' && game.winningNumber.endsWith('_'))) {
            throw { status: 400, message: "Payout conditions not met: Complete winning number required." };
        }
        if (game.payoutsApproved) {
            throw { status: 409, message: "Duplicate payout blocked: This game is already settled." };
        }
        settleGamePayoutsInternal(gameId, verifiedBy);
        updatedGame = findAccountById(gameId, 'games');
    });
    return updatedGame;
};

const getFinancialSummary = () => {
    if (!db) return null;
    const games = db.prepare('SELECT * FROM games WHERE winningNumber IS NOT NULL').all();
    const allBets = db.prepare('SELECT * FROM bets').all().map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
    const adminRow = db.prepare("SELECT secondWallet, secretWallet, wallet FROM admins WHERE LOWER(id) = 'guru'").get();
    const secondWallet = Number(adminRow?.secondWallet ?? adminRow?.secretWallet) || 0;
    const reserved = getReservedUnsettledPool();
    const transferableBalance = Math.max(0, Math.round((secondWallet - reserved) * 100) / 100);

    const summary = games.map(game => {
        const gameBets = allBets.filter(b => b.gameId === game.id);
        const totalStake = Math.round(gameBets.reduce((s, b) => s + b.totalAmount, 0) * 100) / 100;
        const houseCommission = Math.round(totalStake * 0.10 * 100) / 100;
        const winnerPool = Math.round((totalStake - houseCommission) * 100) / 100;
        let payouts = 0;
        let savedToSecret = 0;
        if (!game.winningNumber.endsWith('_')) {
            let totalWinningStake = 0;
            gameBets.forEach(bet => {
                totalWinningStake += getMatchingStakeForBet(bet, game);
            });
            if (totalWinningStake > 0) {
                payouts = winnerPool;
            } else if (winnerPool > 0) {
                savedToSecret = winnerPool;
            }
        }
        return {
            gameName: game.name,
            winningNumber: game.winningNumber,
            totalStake,
            totalPayouts: payouts,
            savedToSecret,
            totalDealerProfit: 0,
            totalCommissions: houseCommission,
            netProfit: Math.round((houseCommission + savedToSecret) * 100) / 100
        };
    });

    const totals = summary.reduce((t, g) => {
        t.totalStake = Math.round((t.totalStake + g.totalStake) * 100) / 100;
        t.totalPayouts = Math.round((t.totalPayouts + g.totalPayouts) * 100) / 100;
        t.totalSavedToSecret = Math.round((t.totalSavedToSecret + g.savedToSecret) * 100) / 100;
        t.totalDealerProfit = Math.round((t.totalDealerProfit + g.totalDealerProfit) * 100) / 100;
        t.totalCommissions = Math.round((t.totalCommissions + g.totalCommissions) * 100) / 100;
        t.netProfit = Math.round((t.netProfit + g.netProfit) * 100) / 100;
        return t;
    }, {
        totalStake: 0,
        totalPayouts: 0,
        totalSavedToSecret: 0,
        totalDealerProfit: 0,
        totalCommissions: 0,
        netProfit: 0,
        secondWallet,
        secretWallet: secondWallet,
        reservedUnsettledPool: reserved,
        transferableBalance
    });

    return { games: summary.sort((a, b) => a.gameName.localeCompare(b.gameName)), totals, totalBets: allBets.length };
};

const getSecondWalletReport = () => {
    if (!db) return null;
    const adminRow = db.prepare("SELECT wallet, secondWallet, secretWallet FROM admins WHERE LOWER(id) = 'guru'").get();
    const secondWalletBalance = Number(adminRow?.secondWallet ?? adminRow?.secretWallet) || 0;
    const mainWalletBalance = Number(adminRow?.wallet) || 0;
    const reservedUnsettledPool = getReservedUnsettledPool();
    const transferableBalance = Math.max(0, Math.round((secondWalletBalance - reservedUnsettledPool) * 100) / 100);

    const games = db.prepare('SELECT * FROM games ORDER BY drawTime ASC').all();
    const betStatsRows = db.prepare(`
        SELECT gameId, COUNT(*) as betsCount, COALESCE(SUM(totalAmount), 0) as totalCollection
        FROM bets
        GROUP BY gameId
    `).all();
    const betStatsMap = new Map(betStatsRows.map(r => [r.gameId, r]));

    const activeGameCollections = games.map(g => {
        const stats = betStatsMap.get(g.id) || { betsCount: 0, totalCollection: 0 };
        const totalCollection = Math.round((Number(stats.totalCollection) || 0) * 100) / 100;
        const projectedCommission = Math.round(totalCollection * 0.10 * 100) / 100;
        const projectedWinnerPool = Math.round((totalCollection - projectedCommission) * 100) / 100;
        return {
            gameId: g.id,
            gameName: g.name,
            drawTime: g.drawTime,
            isMarketOpen: isGameEffectiveOpen(g),
            isManuallyClosed: !!g.isManuallyClosed,
            winningNumber: g.winningNumber,
            payoutsApproved: !!g.payoutsApproved,
            betsCount: Number(stats.betsCount) || 0,
            totalCollection,
            projectedCommission,
            projectedWinnerPool
        };
    });

    const settlements = db.prepare('SELECT * FROM game_settlements ORDER BY settledAt DESC').all();
    const payoutRecords = db.prepare('SELECT * FROM payout_records ORDER BY settledAt DESC LIMIT 500').all().map(r => {
        let matched = [];
        try { matched = JSON.parse(r.matchedNumbers); } catch (e) {}
        return { ...r, matchedNumbers: matched };
    });
    const transactions = db.prepare('SELECT * FROM second_wallet_transactions ORDER BY timestamp DESC LIMIT 500').all();
    const drawAudits = db.prepare('SELECT * FROM draw_audits ORDER BY generatedAt DESC LIMIT 200').all();

    const totals = settlements.reduce((acc, s) => {
        acc.totalCollected = Math.round((acc.totalCollected + (Number(s.totalCollection) || 0)) * 100) / 100;
        acc.totalCommission = Math.round((acc.totalCommission + (Number(s.commissionAmount) || 0)) * 100) / 100;
        acc.totalPaidOut = Math.round((acc.totalPaidOut + (Number(s.totalPaidOut) || 0)) * 100) / 100;
        acc.totalUnclaimedRetained = Math.round((acc.totalUnclaimedRetained + (Number(s.unclaimedRetained) || 0)) * 100) / 100;
        return acc;
    }, {
        totalCollected: 0,
        totalCommission: 0,
        totalPaidOut: 0,
        totalUnclaimedRetained: 0,
        settledGamesCount: settlements.length,
        payoutRecordsCount: payoutRecords.length
    });

    return {
        secondWalletBalance,
        mainWalletBalance,
        reservedUnsettledPool,
        transferableBalance,
        totals,
        activeGameCollections,
        settlements,
        payoutRecords,
        transactions,
        drawAudits
    };
};

const createDealer = (d) => {
    const existing = findAccountForLogin(d.id);
    if (existing.account) throw { status: 400, message: `Login ID "${d.id}" is already active.` };
    db.prepare('INSERT INTO dealers (id, name, password, area, contact, wallet, commissionRate, isRestricted, prizeRates, avatarUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(d.id, d.name, d.password, d.area, d.contact, d.wallet || 0, d.commissionRate, 0, JSON.stringify(d.prizeRates), d.avatarUrl);
    if (d.wallet > 0) addLedgerEntry(d.id, 'DEALER', 'Initialization Liquidity', 0, d.wallet);
    return findAccountById(d.id, 'dealers');
};

const updateDealer = (d, originalId) => {
    if (d.id.toLowerCase() !== originalId.toLowerCase() && findAccountForLogin(d.id).account) throw { status: 400, message: `New ID "${d.id}" already in use.` };
    db.prepare('UPDATE dealers SET id = ?, name = ?, password = ?, area = ?, contact = ?, commissionRate = ?, prizeRates = ?, avatarUrl = ? WHERE LOWER(id) = LOWER(?)').run(d.id, d.name, d.password, d.area, d.contact, d.commissionRate, JSON.stringify(d.prizeRates), d.avatarUrl, originalId);
    if (d.id !== originalId) {
        db.prepare('UPDATE users SET dealerId = ? WHERE LOWER(dealerId) = LOWER(?)').run(d.id, originalId);
        db.prepare('UPDATE bets SET dealerId = ? WHERE LOWER(dealerId) = LOWER(?)').run(d.id, originalId);
        db.prepare('UPDATE ledgers SET accountId = ? WHERE LOWER(accountId) = LOWER(?) AND accountType = ?').run(d.id, originalId, 'DEALER');
    }
    return findAccountById(d.id, 'dealers');
};

const findUsersByDealerId = (id) => db.prepare('SELECT id FROM users WHERE LOWER(dealerId) = LOWER(?)').all(id).map(u => findAccountById(u.id, 'users'));
const findBetsByDealerId = (id) => db.prepare('SELECT * FROM bets WHERE LOWER(dealerId) = LOWER(?) ORDER BY timestamp DESC').all(id).map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
const findBetsByUserId = (id) => {
    const userBets = db.prepare('SELECT * FROM bets WHERE LOWER(userId) = LOWER(?) ORDER BY timestamp DESC').all(id).map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
    if (userBets.length === 0) return [];
    const gamesById = Object.fromEntries(db.prepare('SELECT * FROM games').all().map(g => [g.id, g]));
    const payoutRows = db.prepare('SELECT betId, payoutAmount FROM payout_records WHERE LOWER(userId) = LOWER(?)').all(id);
    const payoutByBetId = new Map(payoutRows.map(r => [r.betId, Number(r.payoutAmount) || 0]));
    const allBetsByGame = new Map();
    db.prepare('SELECT * FROM bets').all().forEach(b => {
        const parsed = { ...b, numbers: JSON.parse(b.numbers) };
        if (!allBetsByGame.has(b.gameId)) allBetsByGame.set(b.gameId, []);
        allBetsByGame.get(b.gameId).push(parsed);
    });
    return userBets.map(bet => {
        if (payoutByBetId.has(bet.id)) {
            return { ...bet, payout: payoutByBetId.get(bet.id) };
        }
        const game = gamesById[bet.gameId];
        if (!game || !game.winningNumber || game.winningNumber.endsWith('_')) {
            return { ...bet, payout: 0 };
        }
        const gameBets = allBetsByGame.get(bet.gameId) || [];
        const totalPool = gameBets.reduce((s, b) => s + b.totalAmount, 0);
        const winnerPool = Math.round((totalPool - Math.round(totalPool * 0.10 * 100) / 100) * 100) / 100;
        const totalWinningStake = gameBets.reduce((s, b) => s + getMatchingStakeForBet(b, game), 0);
        const betWinningStake = getMatchingStakeForBet(bet, game);
        const payout = (betWinningStake > 0 && totalWinningStake > 0)
            ? Math.round(((betWinningStake / totalWinningStake) * winnerPool) * 100) / 100
            : 0;
        return { ...bet, payout };
    });
};
const findBetsByGameId = (id) => db.prepare('SELECT * FROM bets WHERE gameId = ?').all(id).map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));

const findUserByDealer = (uId, dId) => {
    const stmt = db.prepare('SELECT * FROM users WHERE LOWER(id) = LOWER(?) AND LOWER(dealerId) = LOWER(?)');
    const userRow = stmt.get(uId, dId);
    if (!userRow) return null;
    return findAccountById(userRow.id, 'users');
};

const createUser = (u, dId, dep = 0) => {
    const existing = findAccountForLogin(u.id);
    if (existing.account) throw { status: 400, message: `The member ID "${u.id}" is already registered.` };

    const dealer = findAccountById(dId, 'dealers');
    const depositAmount = Number(dep) || 0;
    if (isNaN(depositAmount) || depositAmount < 0) throw { status: 400, message: 'Invalid funding value.' };
    if (!dealer || dealer.wallet < depositAmount) throw { status: 400, message: 'Dealer liquidity insufficient for allocation.' };

    runInTransaction(() => {
        const betLimits = u.betLimits || { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 };
        db.prepare('INSERT INTO users (id, name, password, dealerId, area, contact, wallet, commissionRate, isRestricted, prizeRates, betLimits, avatarUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(u.id, u.name, u.password, dId, u.area, u.contact, 0, u.commissionRate, 0, JSON.stringify(u.prizeRates), JSON.stringify(betLimits), u.avatarUrl);
        if (depositAmount > 0) {
            addLedgerEntry(dId, 'DEALER', `User Allocation: ${u.name}`, depositAmount, 0);
            addLedgerEntry(u.id, 'USER', `Liquidity From Dealer`, 0, depositAmount);
        }
    });
    return findAccountById(u.id, 'users');
};

const updateUser = (u, uId, dId) => {
    const existing = findUserByDealer(uId, dId);
    if (!existing) throw { status: 404, message: "Member account not found." };
    runInTransaction(() => {
        db.prepare('UPDATE users SET id = ?, name = ?, password = ?, area = ?, contact = ?, commissionRate = ?, prizeRates = ?, betLimits = ?, avatarUrl = ? WHERE LOWER(id) = LOWER(?)').run(u.id, u.name, u.password || existing.password, u.area, u.contact, u.commissionRate, JSON.stringify(u.prizeRates), JSON.stringify(u.betLimits), u.avatarUrl, uId);
        if (u.id.toLowerCase() !== uId.toLowerCase()) {
            db.prepare('UPDATE bets SET userId = ? WHERE LOWER(userId) = LOWER(?)').run(u.id, uId);
            db.prepare('UPDATE ledgers SET accountId = ? WHERE LOWER(accountId) = LOWER(?) AND accountType = ?').run(u.id, uId, 'USER');
        }
    });
    return findAccountById(u.id, 'users');
};

const updateUserByAdmin = (u, uId) => {
    const existing = db.prepare('SELECT * FROM users WHERE LOWER(id) = LOWER(?)').get(uId);
    if (!existing) throw { status: 404, message: "Member account not found." };
    runInTransaction(() => {
        db.prepare('UPDATE users SET name = ?, password = ?, area = ?, contact = ?, commissionRate = ?, prizeRates = ?, betLimits = ?, avatarUrl = ? WHERE LOWER(id) = LOWER(?)').run(u.name, u.password || existing.password, u.area, u.contact, u.commissionRate, JSON.stringify(u.prizeRates), JSON.stringify(u.betLimits), u.avatarUrl, uId);
    });
    return findAccountById(uId, 'users');
};

const deleteUserByDealer = (uId, dId) => {
    const user = findUserByDealer(uId, dId);
    if (!user) throw { status: 404, message: "Member account not found." };
    runInTransaction(() => {
        db.prepare('DELETE FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND accountType = ?').run(uId, 'USER');
        db.prepare('DELETE FROM bets WHERE LOWER(userId) = LOWER(?)').run(uId);
        db.prepare('DELETE FROM users WHERE LOWER(id) = LOWER(?)').run(uId);
    });
    return true;
};

const toggleAccountRestrictionByAdmin = (id, type) => {
    let result;
    runInTransaction(() => {
        const table = type.toLowerCase() + 's';
        const acc = db.prepare(`SELECT isRestricted FROM ${table} WHERE LOWER(id) = LOWER(?)`).get(id);
        if (!acc) throw { status: 404, message: 'Account node offline.' };
        const status = acc.isRestricted ? 0 : 1;
        db.prepare(`UPDATE ${table} SET isRestricted = ? WHERE LOWER(id) = LOWER(?)`).run(status, id);
        if (type.toLowerCase() === 'dealer') db.prepare(`UPDATE users SET isRestricted = ? WHERE LOWER(dealerId) = LOWER(?)`).run(status, id);
        result = findAccountById(id, table);
    });
    return result;
};

const toggleUserRestrictionByDealer = (uId, dId) => {
    const user = db.prepare('SELECT isRestricted FROM users WHERE LOWER(id) = LOWER(?) AND LOWER(dealerId) = LOWER(?)').get(uId, dId);
    if (!user) throw { status: 404, message: 'Member node offline.' };
    db.prepare('UPDATE users SET isRestricted = ? WHERE LOWER(id) = LOWER(?)').run(user.isRestricted ? 0 : 1, uId);
    return findAccountById(uId, 'users');
};

const createBet = (b) => db.prepare('INSERT INTO bets (id, userId, dealerId, gameId, subGameType, numbers, amountPerNumber, totalAmount, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(b.id, b.userId, b.dealerId, b.gameId, b.subGameType, b.numbers, b.amountPerNumber, b.totalAmount, b.timestamp);

const getNumberStakeSummary = ({ gameId, dealerId, date }) => {
    if (!db) return null;
    let query = 'SELECT gameId, subGameType, numbers, amountPerNumber, totalAmount FROM bets';
    const params = [], cond = [];
    if (gameId) { cond.push('gameId = ?'); params.push(gameId); }
    if (dealerId) { cond.push('LOWER(dealerId) = LOWER(?)'); params.push(dealerId); }
    if (date) { cond.push('date(timestamp) = ?'); params.push(date); }
    if (cond.length > 0) query += ' WHERE ' + cond.join(' AND ');
    const bets = db.prepare(query).all(...params);
    const summary = { '2-digit': new Map(), '1-open': new Map(), '1-close': new Map(), 'game-breakdown': new Map() };
    bets.forEach(b => {
        summary['game-breakdown'].set(b.gameId, (summary['game-breakdown'].get(b.gameId) || 0) + b.totalAmount);
        try {
            const nums = typeof b.numbers === 'string' ? JSON.parse(b.numbers) : b.numbers;
            const amt = b.amountPerNumber;
            let target;
            if (b.subGameType === '1 Digit Open') target = summary['1-open'];
            else if (b.subGameType === '1 Digit Close') target = summary['1-close'];
            else target = summary['2-digit'];
            nums.forEach(n => target.set(n, (target.get(n) || 0) + amt));
        } catch (e) {}
    });
    const sort = (m) => Array.from(m.entries()).map(([number, stake]) => ({ number, stake })).sort((a, b) => b.stake - a.stake);
    return { twoDigit: sort(summary['2-digit']), oneDigitOpen: sort(summary['1-open']), oneDigitClose: sort(summary['1-close']), gameBreakdown: Array.from(summary['game-breakdown'].entries()).map(([gameId, stake]) => ({ gameId, stake })) };
};

const placeBulkBets = (uId, gId, groups, placedBy = 'USER') => {
    let result = null;
    runInTransaction(() => {
        if (!Array.isArray(groups) || groups.length === 0) {
            throw { status: 400, message: 'No ticket entries provided.' };
        }

        const user = findAccountById(uId, 'users');
        if (!user || user.isRestricted) throw { status: 403, message: 'Member node access restricted.' };
        const dealer = findAccountById(user.dealerId, 'dealers');
        if (!dealer) throw { status: 400, message: 'Assigned dealer account unavailable.' };
        const rawGame = db.prepare('SELECT * FROM games WHERE id = ?').get(gId);
        if (!rawGame || rawGame.isVisible === 0) throw { status: 404, message: 'Market node unavailable.' };

        if (!isGameEffectiveOpen(rawGame)) {
            throw { status: 400, message: `Market Closed: The entry cycle for ${rawGame.name} has concluded.` };
        }

        const ALLOWED_SUB_TYPES = new Set(['1 Digit Open', '1 Digit Close', '2 Digit']);
        const normalizedGroups = groups.map(g => {
            const subType = String(g.subGameType || '').trim();
            if (!ALLOWED_SUB_TYPES.has(subType)) {
                throw { status: 400, message: `Unsupported game entry type: ${subType || 'unknown'}.` };
            }
            if (rawGame.name === 'AKC' && subType !== '1 Digit Close') {
                throw { status: 400, message: 'AKC only accepts 1 Digit Close (0-9) entries.' };
            }
            if (!Array.isArray(g.numbers) || g.numbers.length === 0) {
                throw { status: 400, message: 'Each ticket group must contain at least one number.' };
            }
            const amt = Math.round((Number(g.amountPerNumber) || 0) * 100) / 100;
            if (!Number.isFinite(amt) || amt <= 0) {
                throw { status: 400, message: 'Ticket stake amount must be greater than zero.' };
            }
            const cleanNumbers = g.numbers.map(raw => String(raw ?? '').trim());
            const isSingle = subType === '1 Digit Open' || subType === '1 Digit Close';
            cleanNumbers.forEach(num => {
                if (isSingle ? !/^\d$/.test(num) : !/^\d{2}$/.test(num)) {
                    throw {
                        status: 400,
                        message: isSingle
                            ? `Invalid single digit "${num}" for ${subType}. Expected 0-9.`
                            : `Invalid 2-digit number "${num}" for ${subType}. Expected 00-99.`
                    };
                }
            });
            return { subGameType: subType, numbers: cleanNumbers, amountPerNumber: amt };
        });

        const admin = db.prepare("SELECT id FROM admins WHERE LOWER(id) = 'guru'").get();
        if (!admin) throw { status: 500, message: 'Platform collection wallet unavailable.' };

        const globalLimits = db.prepare('SELECT * FROM number_limits').all();
        const existingBets = db.prepare('SELECT * FROM bets WHERE gameId = ?').all(gId);
        const userExistingTotal = existingBets.filter(b => b.userId === uId).reduce((s, b) => s + b.totalAmount, 0);
        const requestTotal = Math.round(normalizedGroups.reduce((s, g) => s + g.numbers.length * g.amountPerNumber, 0) * 100) / 100;

        const activeLimits = user.betLimits || { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 };

        if (activeLimits.perDraw > 0 && (userExistingTotal + requestTotal) > activeLimits.perDraw) {
            throw { status: 400, message: `Personal Cap Reached: Max entry for this draw is PKR ${activeLimits.perDraw}.` };
        }

        const numberStakeMap = new Map();
        existingBets.forEach(b => {
            const nums = typeof b.numbers === 'string' ? JSON.parse(b.numbers) : b.numbers;
            const type = b.subGameType;
            nums.forEach(n => {
                const key = `${type}_${n}`;
                numberStakeMap.set(key, (numberStakeMap.get(key) || 0) + b.amountPerNumber);
            });
        });

        normalizedGroups.forEach(g => {
            const stake = g.amountPerNumber;
            const type = g.subGameType;
            const limitType = type === '1 Digit Open' ? '1-open' : type === '1 Digit Close' ? '1-close' : '2-digit';
            const userSingleLimit = limitType === '2-digit' ? activeLimits.twoDigit : activeLimits.oneDigit;

            g.numbers.forEach(n => {
                const key = `${type}_${n}`;
                const currentStake = numberStakeMap.get(key) || 0;
                const newStake = Math.round((currentStake + stake) * 100) / 100;
                const globalLimit = globalLimits.find(l => l.gameType === limitType && l.numberValue === n);
                if (globalLimit && newStake > globalLimit.limitAmount) {
                    throw { status: 400, message: `Market Capacity: Position for '${n}' (${type}) is fully committed.` };
                }
                if (userSingleLimit > 0 && newStake > userSingleLimit) {
                    throw { status: 400, message: `Individual Cap: Position for '${n}' exceeds your personal PKR ${userSingleLimit} limit.` };
                }
                numberStakeMap.set(key, newStake);
            });
        });

        if (user.wallet < requestTotal) throw { status: 400, message: `Insufficient Balance: Node liquidity too low for entry.` };

        // 1. Debit full stake from user's main wallet
        addLedgerEntry(user.id, 'USER', `Ticket Entry: ${rawGame.name}`, requestTotal, 0);

        const created = [];
        normalizedGroups.forEach(g => {
            const betTotal = Math.round(g.numbers.length * g.amountPerNumber * 100) / 100;
            const b = {
                id: uuidv4(),
                userId: uId,
                dealerId: dealer.id,
                gameId: rawGame.id,
                subGameType: g.subGameType,
                numbers: JSON.stringify(g.numbers),
                amountPerNumber: g.amountPerNumber,
                totalAmount: betTotal,
                timestamp: new Date().toISOString()
            };
            createBet(b);
            // 2. Automatically record 100% of collected game amount in Admin Second Wallet
            addSecondWalletTransaction({
                adminId: admin.id,
                gameId: rawGame.id,
                gameName: rawGame.name,
                userId: user.id,
                userName: user.name,
                betId: b.id,
                txType: 'COLLECTION',
                description: `Game Collection: ${rawGame.name} (${user.name} · ${g.subGameType})`,
                grossAmount: betTotal,
                debit: 0,
                credit: betTotal
            });
            created.push({ ...b, numbers: g.numbers });
        });
        result = created;
    });
    return result;
};

const updateGame = (id, data) => {
    if (!db) throw new Error("DB offline.");
    const allowed = ['name', 'drawTime'];
    const sets = [];
    const params = [];
    for (const key of allowed) {
        if (data[key] !== undefined) {
            sets.push(`${key} = ?`);
            params.push(data[key]);
        }
    }
    if (sets.length === 0) return findAccountById(id, 'games');
    params.push(id);
    db.prepare(`UPDATE games SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return findAccountById(id, 'games');
};

const updateGameDrawTime = (id, time) => {
    db.prepare('UPDATE games SET drawTime = ? WHERE id = ?').run(time, id);
    return findAccountById(id, 'games');
};

function getAllNumberLimits() {
    if (!db) return [];
    return db.prepare('SELECT * FROM number_limits').all();
}

function saveNumberLimit(limit) {
    const stmt = db.prepare('INSERT OR REPLACE INTO number_limits (gameType, numberValue, limitAmount) VALUES (?, ?, ?)');
    stmt.run(limit.gameType, limit.numberValue, limit.limitAmount);
    return db.prepare('SELECT * FROM number_limits WHERE gameType = ? AND numberValue = ?').get(limit.gameType, limit.numberValue);
}

function deleteNumberLimit(id) {
    db.prepare('DELETE FROM number_limits WHERE id = ?').run(id);
}

function resetAllGames() {
    try {
        runInTransaction(() => {
            db.prepare('UPDATE games SET winningNumber = NULL, payoutsApproved = 0, isManuallyClosed = 0').run();
            db.prepare('DELETE FROM bets').run();
        });
        console.log('[DB] Market reset for new daily window.');
    } catch (e) {
        console.error('[DB] Automatic reset failed:', e);
    }
}

function ensureCurrentMarketCycle() {
    if (!db || !isSchemaValid()) return false;
    const activeCycleKey = getCycleKey('18:00');
    const row = db.prepare("SELECT value FROM system_meta WHERE key = 'current_cycle_key'").get();

    if (!row) {
        // Initialize cycle tracking; if latest audit/settlement belongs to a prior cycle while games still have winningNumber, reset once
        const latestAudit = db.prepare('SELECT cycleKey FROM draw_audits ORDER BY generatedAt DESC LIMIT 1').get();
        const hasStaleResults = db.prepare('SELECT 1 FROM games WHERE winningNumber IS NOT NULL OR payoutsApproved = 1 LIMIT 1').get();
        runInTransaction(() => {
            if (hasStaleResults && latestAudit && latestAudit.cycleKey !== activeCycleKey) {
                db.prepare('UPDATE games SET winningNumber = NULL, payoutsApproved = 0, isManuallyClosed = 0').run();
                db.prepare('DELETE FROM bets').run();
                console.log(`[DB] Market reset on cycle sync (${latestAudit.cycleKey} -> ${activeCycleKey}).`);
            }
            db.prepare("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('current_cycle_key', ?)").run(activeCycleKey);
        });
        return false;
    }

    if (row.value !== activeCycleKey) {
        runInTransaction(() => {
            db.prepare('UPDATE games SET winningNumber = NULL, payoutsApproved = 0, isManuallyClosed = 0').run();
            db.prepare('DELETE FROM bets').run();
            db.prepare("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('current_cycle_key', ?)").run(activeCycleKey);
        });
        console.log(`[DB] Scheduled Market Reset (${row.value} -> ${activeCycleKey}) complete.`);
        return true;
    }
    return false;
}

module.exports = {
    connect,
    isSchemaValid,
    findAccountById,
    findAccountForLogin,
    updatePassword,
    getAllFromTable,
    runInTransaction,
    addLedgerEntry,
    transferWalletFunds,
    transferFromSecondWallet,
    transferFromSecretWallet: transferFromSecondWallet,
    createDealer,
    updateDealer,
    findUsersByDealerId,
    findUserByDealer,
    findBetsByUserId,
    createUser,
    updateUser,
    updateUserByAdmin,
    deleteUserByDealer,
    toggleAccountRestrictionByAdmin,
    toggleUserRestrictionByDealer,
    declareWinnerForGame,
    executeAutomatedDrawForGame,
    processAutomatedDraws,
    getPublicDrawAudits,
    verifyDrawAudit,
    updateWinningNumber,
    approvePayoutsForGame,
    closeMarketManually,
    reopenMarketManually,
    findBetsByDealerId,
    findBetsByGameId,
    toggleGameVisibility,
    getFinancialSummary,
    getSecondWalletReport,
    getNumberStakeSummary,
    placeBulkBets,
    updateGame,
    updateGameDrawTime,
    resetAllGames,
    ensureCurrentMarketCycle,
    getAllNumberLimits,
    saveNumberLimit,
    deleteNumberLimit
};
