
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.join(__dirname, 'database.sqlite');
let db;
let isRepairing = false;
let lastVerifiedCycleKey = null;

const isCorruptError = (err) => {
    const code = err?.code || '';
    const msg = String(err?.message || '');
    return code === 'SQLITE_CORRUPT' || code === 'SQLITE_NOTADB' || /malformed|corrupt|not a database/i.test(msg);
};

// --- ROBUST PKT MARKET TIMING ENGINE ---
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

function getGameCycle(drawTime) {
    if (!drawTime || typeof drawTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(drawTime.trim())) {
        return { nowPKT: new Date(), cycleStartPKT: new Date(0), drawClosePKT: new Date(0) };
    }

    const nowPKT = new Date(Date.now() + PKT_OFFSET_MS);
    const [drawH, drawM] = drawTime.trim().split(':').map(Number);

    // Current market cycle always starts at 4:00 PM PKT (using UTC fields of PKT-shifted timestamp)
    const cycleStartPKT = new Date(nowPKT.getTime());
    cycleStartPKT.setUTCHours(16, 0, 0, 0);

    if (nowPKT.getUTCHours() < 16) {
        cycleStartPKT.setUTCDate(cycleStartPKT.getUTCDate() - 1);
    }

    const drawClosePKT = new Date(cycleStartPKT.getTime());
    drawClosePKT.setUTCHours(drawH, drawM, 0, 0);

    if (drawH < 16) {
        drawClosePKT.setUTCDate(drawClosePKT.getUTCDate() + 1);
    }

    return { nowPKT, cycleStartPKT, drawClosePKT };
}

function getActiveCycleWindow() {
    const { nowPKT, cycleStartPKT } = getGameCycle('18:00');
    const y = cycleStartPKT.getUTCFullYear();
    const m = String(cycleStartPKT.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cycleStartPKT.getUTCDate()).padStart(2, '0');
    const activeCycleKey = `${y}-${m}-${d}`;
    const cycleStartUTC = new Date(cycleStartPKT.getTime() - PKT_OFFSET_MS);
    const cycleEndUTC = new Date(cycleStartUTC.getTime() + 24 * 60 * 60 * 1000);
    return {
        nowPKT,
        activeCycleKey,
        cycleStartPKT,
        cycleStartISO: cycleStartUTC.toISOString(),
        cycleEndISO: cycleEndUTC.toISOString()
    };
}

function getCycleKey(_drawTime) {
    return getActiveCycleWindow().activeCycleKey;
}

function resolveDateFilter(filter = {}) {
    const rawDate = typeof filter?.date === 'string' ? filter.date.trim() : '';
    const rawFrom = typeof filter?.fromDate === 'string' ? filter.fromDate.trim() : '';
    const rawTo = typeof filter?.toDate === 'string' ? filter.toDate.trim() : '';
    const rawStart = typeof filter?.startIso === 'string' ? filter.startIso.trim() : '';
    const rawEnd = typeof filter?.endIso === 'string' ? filter.endIso.trim() : '';

    const parseYmdToUtc = (ymd, endOfDay = false) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
            throw { status: 400, message: 'Date must be in YYYY-MM-DD format.' };
        }
        const [year, month, day] = ymd.split('-').map(Number);
        return endOfDay
            ? new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - PKT_OFFSET_MS)
            : new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - PKT_OFFSET_MS);
    };

    if (rawFrom || rawTo) {
        let effFrom = rawFrom || rawTo;
        let effTo = rawTo || rawFrom;
        if (effFrom > effTo) {
            [effFrom, effTo] = [effTo, effFrom];
        }
        // Validate format even when custom local startIso/endIso are provided
        const defaultStart = parseYmdToUtc(effFrom, false);
        const defaultEnd = parseYmdToUtc(effTo, true);
        const label = effFrom === effTo ? effFrom : `${effFrom} → ${effTo}`;

        if (rawStart && rawEnd) {
            const s = new Date(rawStart);
            const e = new Date(rawEnd);
            if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && e >= s) {
                return {
                    isArchiveQuery: true,
                    date: label,
                    fromDate: effFrom,
                    toDate: effTo,
                    startIso: s.toISOString(),
                    endIso: e.toISOString()
                };
            }
        }

        return {
            isArchiveQuery: true,
            date: label,
            fromDate: effFrom,
            toDate: effTo,
            startIso: defaultStart.toISOString(),
            endIso: defaultEnd.toISOString()
        };
    }

    if (rawDate) {
        const defaultStart = parseYmdToUtc(rawDate, false);
        const defaultEnd = parseYmdToUtc(rawDate, true);
        if (rawStart && rawEnd) {
            const s = new Date(rawStart);
            const e = new Date(rawEnd);
            if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && e >= s) {
                return {
                    isArchiveQuery: true,
                    date: rawDate,
                    fromDate: rawDate,
                    toDate: rawDate,
                    startIso: s.toISOString(),
                    endIso: e.toISOString()
                };
            }
        }
        return {
            isArchiveQuery: true,
            date: rawDate,
            fromDate: rawDate,
            toDate: rawDate,
            startIso: defaultStart.toISOString(),
            endIso: defaultEnd.toISOString()
        };
    }

    if (rawStart && rawEnd) {
        const s = new Date(rawStart);
        const e = new Date(rawEnd);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) {
            throw { status: 400, message: 'Invalid date range.' };
        }
        return { isArchiveQuery: true, date: null, fromDate: null, toDate: null, startIso: s.toISOString(), endIso: e.toISOString() };
    }

    const win = getActiveCycleWindow();
    return { isArchiveQuery: false, date: null, fromDate: null, toDate: null, startIso: win.cycleStartISO, endIso: null, cycleKey: win.activeCycleKey };
}

function isGameOpen(drawTime) {
    if (!drawTime) return false;
    const { nowPKT, cycleStartPKT, drawClosePKT } = getGameCycle(drawTime);
    return nowPKT >= cycleStartPKT && nowPKT < drawClosePKT;
}

function isGameEffectiveOpen(game) {
    if (!game || !game.drawTime) return false;
    if (game.isManuallyClosed) return false;
    if (game.winningNumber || game.payoutsApproved || game.drawStatus === 'NO_RESULT_REFUNDED') return false;
    return isGameOpen(game.drawTime);
}

const FULL_RECOVERY_DDL = `
    CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        password TEXT NOT NULL,
        wallet REAL NOT NULL,
        secondWallet REAL NOT NULL DEFAULT 0,
        commissionWallet REAL NOT NULL DEFAULT 0,
        secretWallet REAL NOT NULL DEFAULT 0,
        prizeRates TEXT NOT NULL,
        avatarUrl TEXT
    );
    CREATE TABLE IF NOT EXISTS dealers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        password TEXT NOT NULL,
        area TEXT,
        contact TEXT,
        wallet REAL NOT NULL,
        commissionRate REAL NOT NULL,
        isRestricted INTEGER NOT NULL DEFAULT 0,
        prizeRates TEXT NOT NULL,
        avatarUrl TEXT
    );
    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        password TEXT NOT NULL,
        dealerId TEXT NOT NULL,
        area TEXT,
        contact TEXT,
        wallet REAL NOT NULL,
        commissionRate REAL NOT NULL,
        isRestricted INTEGER NOT NULL DEFAULT 0,
        prizeRates TEXT NOT NULL,
        betLimits TEXT,
        avatarUrl TEXT
    );
    CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        drawTime TEXT NOT NULL,
        winningNumber TEXT,
        payoutsApproved INTEGER DEFAULT 0,
        isVisible INTEGER DEFAULT 1,
        isManuallyClosed INTEGER NOT NULL DEFAULT 0,
        drawStatus TEXT NOT NULL DEFAULT 'PENDING'
    );
    CREATE TABLE IF NOT EXISTS bets (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        dealerId TEXT NOT NULL,
        gameId TEXT NOT NULL,
        subGameType TEXT NOT NULL,
        numbers TEXT NOT NULL,
        amountPerNumber REAL NOT NULL,
        totalAmount REAL NOT NULL,
        dealerCommission REAL NOT NULL DEFAULT 0,
        userCommission REAL NOT NULL DEFAULT 0,
        timestamp TEXT NOT NULL,
        cycleKey TEXT
    );
    CREATE TABLE IF NOT EXISTS ledgers (
        id TEXT PRIMARY KEY,
        accountId TEXT NOT NULL,
        accountType TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        description TEXT NOT NULL,
        debit REAL NOT NULL,
        credit REAL NOT NULL,
        balance REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS number_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        gameType TEXT NOT NULL,
        numberValue TEXT NOT NULL,
        limitAmount REAL NOT NULL,
        UNIQUE(gameType, numberValue)
    );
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
    CREATE TABLE IF NOT EXISTS commission_wallet_transactions (
        id TEXT PRIMARY KEY,
        adminId TEXT NOT NULL,
        gameId TEXT,
        gameName TEXT,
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
        dealerCommission REAL NOT NULL DEFAULT 0,
        netCollection REAL NOT NULL DEFAULT 0,
        commissionRate REAL NOT NULL DEFAULT 0.10,
        commissionAmount REAL NOT NULL,
        winnerPoolAmount REAL NOT NULL,
        totalPaidOut REAL NOT NULL,
        unclaimedRetained REAL NOT NULL DEFAULT 0,
        carryoverUsed REAL NOT NULL DEFAULT 0,
        refundedAmount REAL NOT NULL DEFAULT 0,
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
        dealerCommission REAL NOT NULL DEFAULT 0,
        netCollection REAL NOT NULL DEFAULT 0,
        commissionAmount REAL NOT NULL DEFAULT 0,
        winnerPoolAmount REAL NOT NULL DEFAULT 0,
        totalPaidOut REAL NOT NULL DEFAULT 0,
        unclaimedRetained REAL NOT NULL DEFAULT 0,
        winnersCount INTEGER NOT NULL DEFAULT 0,
        secondWalletBalance REAL DEFAULT 0,
        availablePayoutPool REAL DEFAULT 0,
        solventCandidatesCount INTEGER DEFAULT 0,
        maxEligibleClients INTEGER DEFAULT 0,
        eligibleCandidatesCount INTEGER DEFAULT 0,
        totalCandidatesCount INTEGER DEFAULT 0,
        candidateDigest TEXT,
        selectedRequiredPayout REAL DEFAULT 0,
        policyOutcome TEXT DEFAULT 'SETTLED',
        settlementId TEXT,
        generatedAt TEXT NOT NULL,
        UNIQUE(gameId, cycleKey, drawStage)
    );
    CREATE TABLE IF NOT EXISTS system_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_change_requests (
        id TEXT PRIMARY KEY,
        requestType TEXT NOT NULL,
        dealerId TEXT NOT NULL,
        dealerName TEXT,
        targetUserId TEXT NOT NULL,
        payload TEXT NOT NULL,
        previousData TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        adminNote TEXT,
        reviewedBy TEXT,
        createdAt TEXT NOT NULL,
        reviewedAt TEXT
    );
`;

const backupCorruptDatabaseFiles = () => {
    try {
        const backupDir = path.join(__dirname, '.corrupt_backups');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        for (const suffix of ['', '-wal', '-shm']) {
            const src = DB_PATH + suffix;
            if (fs.existsSync(src)) {
                fs.copyFileSync(src, path.join(backupDir, `database.sqlite.${stamp}${suffix}`));
            }
        }
        console.warn(`[DB] Backed up database files before recovery to ${backupDir}`);
    } catch (e) {
        console.error('[DB] Backup before recovery failed:', e.message);
    }
};

const salvageDatabaseFile = () => {
    const tablesToRecover = [
        'admins', 'dealers', 'users', 'games', 'bets', 'ledgers', 'number_limits',
        'second_wallet_transactions', 'commission_wallet_transactions',
        'game_settlements', 'payout_records', 'draw_audits', 'system_meta', 'user_change_requests'
    ];
    const repairedPath = `${DB_PATH}.repaired.${process.pid}`;
    const mainOnlyTemp = `${DB_PATH}.mainonly.${process.pid}`;

    const tryRecoverFromSource = (sourcePath) => {
        if (fs.existsSync(repairedPath)) fs.unlinkSync(repairedPath);
        const srcDb = new Database(sourcePath, { readonly: true, fileMustExist: true });
        const dstDb = new Database(repairedPath);
        try {
            dstDb.pragma('journal_mode = DELETE');
            dstDb.pragma('synchronous = FULL');
            dstDb.exec(FULL_RECOVERY_DDL);

            const copyTable = (tbl) => {
                let dstCols = [];
                try {
                    dstCols = dstDb.prepare(`PRAGMA table_info(${tbl})`).all().map(c => c.name);
                } catch (e) { return 0; }
                if (dstCols.length === 0) return 0;

                let srcCols = [];
                try {
                    srcCols = srcDb.prepare(`PRAGMA table_info(${tbl})`).all().map(c => c.name);
                } catch (e) { return 0; }
                if (srcCols.length === 0) return 0;

                const commonCols = dstCols.filter(c => srcCols.includes(c));
                if (commonCols.length === 0) return 0;

                const colList = commonCols.map(c => `"${c}"`).join(', ');
                const placeholders = commonCols.map(() => '?').join(', ');
                const insertStmt = dstDb.prepare(`INSERT OR IGNORE INTO "${tbl}" (${colList}) VALUES (${placeholders})`);

                let rows = [];
                try {
                    rows = srcDb.prepare(`SELECT ${colList} FROM "${tbl}"`).all();
                } catch (scanErr) {
                    try {
                        const rowids = srcDb.prepare(`SELECT rowid FROM "${tbl}" ORDER BY rowid ASC`).all();
                        for (const r of rowids) {
                            try {
                                const row = srcDb.prepare(`SELECT ${colList} FROM "${tbl}" WHERE rowid = ?`).get(r.rowid);
                                if (row) rows.push(row);
                            } catch (rowErr) {}
                        }
                    } catch (rowidErr) {
                        for (let rid = 1; rid <= 100000; rid++) {
                            try {
                                const row = srcDb.prepare(`SELECT ${colList} FROM "${tbl}" WHERE rowid = ?`).get(rid);
                                if (row) rows.push(row);
                            } catch (e) {}
                        }
                    }
                }

                let copied = 0;
                dstDb.transaction(() => {
                    for (const row of rows) {
                        try {
                            insertStmt.run(...commonCols.map(c => row[c]));
                            copied++;
                        } catch (e) {}
                    }
                })();
                return copied;
            };

            let totalRecovered = 0;
            for (const tbl of tablesToRecover) {
                totalRecovered += copyTable(tbl);
            }

            const check = dstDb.pragma('integrity_check');
            if (check?.[0]?.integrity_check !== 'ok') {
                throw new Error('Recovered database failed integrity check');
            }
            console.warn(`[DB] Salvaged ${totalRecovered} records into clean database.`);
            return true;
        } finally {
            try { srcDb.close(); } catch (e) {}
            try { dstDb.close(); } catch (e) {}
        }
    };

    try {
        let recovered = false;
        try {
            recovered = tryRecoverFromSource(DB_PATH);
        } catch (err) {
            console.warn('[DB] Direct salvage failed, retrying from main file without WAL/SHM:', err.message);
            if (fs.existsSync(DB_PATH)) {
                fs.copyFileSync(DB_PATH, mainOnlyTemp);
                recovered = tryRecoverFromSource(mainOnlyTemp);
            }
        }
        if (recovered && fs.existsSync(repairedPath)) {
            for (const suffix of ['-wal', '-shm']) {
                if (fs.existsSync(DB_PATH + suffix)) fs.unlinkSync(DB_PATH + suffix);
            }
            fs.renameSync(repairedPath, DB_PATH);
            return true;
        }
        return false;
    } finally {
        if (fs.existsSync(repairedPath)) { try { fs.unlinkSync(repairedPath); } catch (e) {} }
        if (fs.existsSync(mainOnlyTemp)) { try { fs.unlinkSync(mainOnlyTemp); } catch (e) {} }
    }
};

const close = () => {
    if (!db) return;
    try {
        if (db.open) {
            try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) {}
            db.close();
        }
    } catch (e) {
        console.error('[DB] Error closing database:', e.message);
    } finally {
        db = null;
        lastVerifiedCycleKey = null;
    }
};

const repairCorruptedDatabase = () => {
    if (isRepairing) return false;
    isRepairing = true;
    try {
        console.error('[DB] Database corruption detected. Starting non-destructive recovery...');
        close();
        backupCorruptDatabaseFiles();

        try {
            const tempDb = new Database(DB_PATH, { timeout: 5000 });
            try {
                try { tempDb.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) {}
                tempDb.pragma('journal_mode = DELETE');
                tempDb.exec('REINDEX');
                const check = tempDb.pragma('integrity_check');
                if (check?.[0]?.integrity_check === 'ok') {
                    console.warn('[DB] REINDEX repaired database integrity cleanly.');
                    tempDb.close();
                    return true;
                }
            } finally {
                if (tempDb.open) tempDb.close();
            }
        } catch (reindexErr) {
            console.warn('[DB] REINDEX did not suffice, running full table salvage:', reindexErr.message);
        }

        return salvageDatabaseFile();
    } catch (e) {
        console.error('[DB] Recovery failed:', e.message);
        return false;
    } finally {
        isRepairing = false;
    }
};

const connect = () => {
    try {
        db = new Database(DB_PATH, { timeout: 5000 });

        // Flush any uncheckpointed WAL pages into the main database file and switch to atomic single-file DELETE mode
        try {
            const mode = db.pragma('journal_mode', { simple: true });
            if (String(mode).toLowerCase() === 'wal') {
                db.pragma('wal_checkpoint(TRUNCATE)');
            }
            db.pragma('journal_mode = DELETE');
            db.pragma('synchronous = FULL');
        } catch (journalErr) {
            if (isCorruptError(journalErr)) {
                if (!repairCorruptedDatabase()) return false;
                db = new Database(DB_PATH, { timeout: 5000 });
                db.pragma('journal_mode = DELETE');
                db.pragma('synchronous = FULL');
            } else {
                throw journalErr;
            }
        }

        // Verify database B-tree/index health on startup; self-heal if malformed
        let integrityOk = false;
        try {
            const qc = db.pragma('quick_check');
            integrityOk = qc?.[0]?.quick_check === 'ok';
        } catch (checkErr) {
            integrityOk = false;
        }
        if (!integrityOk) {
            if (!repairCorruptedDatabase()) return false;
            db = new Database(DB_PATH, { timeout: 5000 });
            db.pragma('journal_mode = DELETE');
            db.pragma('synchronous = FULL');
        }

        db.pragma('foreign_keys = ON');
        db.pragma('temp_store = MEMORY');
        db.pragma('cache_size = -16000');

        try { db.prepare("ALTER TABLE games ADD COLUMN isVisible INTEGER DEFAULT 1").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE games ADD COLUMN isManuallyClosed INTEGER NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE games ADD COLUMN drawStatus TEXT NOT NULL DEFAULT 'PENDING'").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE admins ADD COLUMN secretWallet REAL NOT NULL DEFAULT 0").run(); } catch (e) {}

        let addedSecondWallet = false;
        try {
            db.prepare("ALTER TABLE admins ADD COLUMN secondWallet REAL NOT NULL DEFAULT 0").run();
            addedSecondWallet = true;
        } catch (e) {}

        let addedCommissionWallet = false;
        try {
            db.prepare("ALTER TABLE admins ADD COLUMN commissionWallet REAL NOT NULL DEFAULT 0").run();
            addedCommissionWallet = true;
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
            CREATE TABLE IF NOT EXISTS commission_wallet_transactions (
                id TEXT PRIMARY KEY,
                adminId TEXT NOT NULL,
                gameId TEXT,
                gameName TEXT,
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
            CREATE TABLE IF NOT EXISTS user_change_requests (
                id TEXT PRIMARY KEY,
                requestType TEXT NOT NULL,
                dealerId TEXT NOT NULL,
                dealerName TEXT,
                targetUserId TEXT NOT NULL,
                payload TEXT NOT NULL,
                previousData TEXT,
                status TEXT NOT NULL DEFAULT 'PENDING',
                adminNote TEXT,
                reviewedBy TEXT,
                createdAt TEXT NOT NULL,
                reviewedAt TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_sw_tx_gameId ON second_wallet_transactions(gameId);
            CREATE INDEX IF NOT EXISTS idx_sw_tx_timestamp ON second_wallet_transactions(timestamp);
            CREATE INDEX IF NOT EXISTS idx_comm_tx_gameId ON commission_wallet_transactions(gameId);
            CREATE INDEX IF NOT EXISTS idx_comm_tx_timestamp ON commission_wallet_transactions(timestamp);
            CREATE INDEX IF NOT EXISTS idx_settlements_gameId ON game_settlements(gameId);
            CREATE INDEX IF NOT EXISTS idx_payouts_settlementId ON payout_records(settlementId);
            CREATE INDEX IF NOT EXISTS idx_draw_audits_generatedAt ON draw_audits(generatedAt);
            CREATE INDEX IF NOT EXISTS idx_user_req_status ON user_change_requests(status, createdAt);
            CREATE INDEX IF NOT EXISTS idx_user_req_dealer ON user_change_requests(dealerId, createdAt);
        `);

        // Carry over prior secretWallet balance cleanly if upgrading an existing DB
        if (addedSecondWallet) {
            try {
                db.prepare("UPDATE admins SET secondWallet = COALESCE(secretWallet, 0) WHERE secondWallet = 0 AND COALESCE(secretWallet, 0) > 0").run();
            } catch (e) {}
        }

        // One-time split of previously retained 10% commissions out of secondWallet into dedicated commissionWallet
        if (addedCommissionWallet) {
            try {
                db.transaction(() => {
                    const adminRow = db.prepare("SELECT id, secondWallet FROM admins WHERE LOWER(id) = 'guru'").get();
                    const existingCommTxCount = db.prepare("SELECT COUNT(*) as c FROM commission_wallet_transactions").get()?.c || 0;
                    if (adminRow && existingCommTxCount === 0) {
                        const settledCommRow = db.prepare("SELECT COALESCE(SUM(commissionAmount), 0) as totalComm FROM game_settlements WHERE status = 'SETTLED'").get();
                        const priorTransfersRow = db.prepare("SELECT COALESCE(SUM(debit), 0) as totalMoved FROM second_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN'").get();
                        const totalSettledComm = Math.round((Number(settledCommRow?.totalComm) || 0) * 100) / 100;
                        const totalPriorMoved = Math.round((Number(priorTransfersRow?.totalMoved) || 0) * 100) / 100;
                        const unallocatedComm = Math.max(0, Math.round((totalSettledComm - totalPriorMoved) * 100) / 100);
                        const swBal = Math.round((Number(adminRow.secondWallet) || 0) * 100) / 100;
                        const reservedRow = db.prepare(`
                            SELECT COALESCE(SUM(b.totalAmount), 0) as reserved
                            FROM bets b JOIN games g ON g.id = b.gameId
                            WHERE COALESCE(g.payoutsApproved, 0) = 0
                        `).get();
                        const reserved = Math.round((Number(reservedRow?.reserved) || 0) * 100) / 100;
                        const movable = Math.min(unallocatedComm, Math.max(0, Math.round((swBal - reserved) * 100) / 100));
                        if (movable > 0) {
                            const newSw = Math.round((swBal - movable) * 100) / 100;
                            const ts = new Date().toISOString();
                            db.prepare("UPDATE admins SET secondWallet = ?, secretWallet = ?, commissionWallet = ? WHERE id = ?").run(newSw, newSw, movable, adminRow.id);
                            db.prepare(`
                                INSERT INTO second_wallet_transactions (id, adminId, txType, description, grossAmount, debit, credit, balance, timestamp)
                                VALUES (?, ?, 'COMMISSION', ?, ?, ?, 0, ?, ?)
                            `).run(uuidv4(), adminRow.id, '10% Settled Commission Separated to Commission Wallet', movable, movable, newSw, ts);
                            db.prepare(`
                                INSERT INTO commission_wallet_transactions (id, adminId, txType, description, grossAmount, debit, credit, balance, timestamp)
                                VALUES (?, ?, 'COMMISSION_EARNED', ?, ?, 0, ?, ?, ?)
                            `).run(uuidv4(), adminRow.id, 'Opening Balance: Prior Settled 10% Commissions', movable, movable, movable, ts);
                        }
                    }
                })();
            } catch (e) {}
        }

        // Additive schema upgrades for solvency evaluation & refund policy
        try { db.prepare("ALTER TABLE game_settlements ADD COLUMN dealerCommission REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE game_settlements ADD COLUMN netCollection REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE game_settlements ADD COLUMN refundedAmount REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE game_settlements ADD COLUMN carryoverUsed REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN dealerCommission REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN netCollection REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN secondWalletBalance REAL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN availablePayoutPool REAL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN solventCandidatesCount INTEGER DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN maxEligibleClients INTEGER DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN eligibleCandidatesCount INTEGER DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN totalCandidatesCount INTEGER DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN candidateDigest TEXT").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN selectedRequiredPayout REAL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE draw_audits ADD COLUMN policyOutcome TEXT DEFAULT 'SETTLED'").run(); } catch (e) {}

        try { db.prepare("ALTER TABLE bets ADD COLUMN cycleKey TEXT").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE bets ADD COLUMN dealerCommission REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("ALTER TABLE bets ADD COLUMN userCommission REAL NOT NULL DEFAULT 0").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_ledgers_account_ts ON ledgers(accountId, accountType, timestamp)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_ledgers_lower_account_ts ON ledgers(LOWER(accountId), UPPER(accountType), timestamp)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_users_dealerId ON users(LOWER(dealerId))").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_bets_cycleKey ON bets(cycleKey)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_bets_timestamp ON bets(timestamp)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_bets_dealer_cycle ON bets(LOWER(dealerId), cycleKey, timestamp)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_bets_user_cycle ON bets(LOWER(userId), cycleKey, timestamp)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_bets_game_cycle ON bets(gameId, cycleKey)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_payouts_betId ON payout_records(betId)").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_payouts_userId ON payout_records(LOWER(userId))").run(); } catch (e) {}
        try { db.prepare("CREATE INDEX IF NOT EXISTS idx_settlements_cycle ON game_settlements(cycleKey, gameId)").run(); } catch (e) {}
        try {
            const metaRow = db.prepare("SELECT value FROM system_meta WHERE key = 'current_cycle_key'").get();
            const fallbackCycleKey = metaRow?.value || getActiveCycleWindow().activeCycleKey;
            db.prepare("UPDATE bets SET cycleKey = ? WHERE cycleKey IS NULL").run(fallbackCycleKey);
        } catch (e) {}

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

const getReservedUnsettledPool = (excludeGameId = null) => {
    if (!db) return 0;
    const { activeCycleKey } = getActiveCycleWindow();
    const row = excludeGameId
        ? db.prepare(`
            SELECT COALESCE(SUM(CASE WHEN b.totalAmount > COALESCE(b.dealerCommission, 0) THEN b.totalAmount - COALESCE(b.dealerCommission, 0) ELSE 0 END), 0) as reserved
            FROM bets b
            JOIN games g ON g.id = b.gameId
            WHERE COALESCE(g.payoutsApproved, 0) = 0 AND b.cycleKey = ? AND g.id != ?
        `).get(activeCycleKey, excludeGameId)
        : db.prepare(`
            SELECT COALESCE(SUM(CASE WHEN b.totalAmount > COALESCE(b.dealerCommission, 0) THEN b.totalAmount - COALESCE(b.dealerCommission, 0) ELSE 0 END), 0) as reserved
            FROM bets b
            JOIN games g ON g.id = b.gameId
            WHERE COALESCE(g.payoutsApproved, 0) = 0 AND b.cycleKey = ?
        `).get(activeCycleKey);
    return Math.round((Number(row?.reserved) || 0) * 100) / 100;
};

const getAccountLedgerEntries = (id, accountType, filter = {}) => {
    if (!db) return [];
    const expectedType = String(accountType || '').toUpperCase();
    const range = resolveDateFilter(filter);
    if (range.endIso) {
        return db.prepare(
            'SELECT * FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND UPPER(accountType) = ? AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp ASC, rowid ASC'
        ).all(id, expectedType, range.startIso, range.endIso);
    }
    return db.prepare(
        'SELECT * FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND UPPER(accountType) = ? AND timestamp >= ? ORDER BY timestamp ASC, rowid ASC'
    ).all(id, expectedType, range.startIso);
};

const findAccountById = (id, table, options = {}) => {
    if (!db) return null;
    try {
        const stmt = db.prepare(`SELECT * FROM ${table} WHERE LOWER(id) = LOWER(?)`);
        const account = stmt.get(id);
        if (!account) return null;

        const { activeCycleKey, cycleStartISO } = getActiveCycleWindow();
        const includeLedger = options.includeLedger !== false;

        if (table !== 'games') {
            const expectedType = table.slice(0, -1).toUpperCase();
            account.ledger = includeLedger
                ? db.prepare('SELECT * FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND UPPER(accountType) = ? AND timestamp >= ? ORDER BY timestamp ASC, rowid ASC').all(id, expectedType, cycleStartISO)
                : [];
            if (table === 'admins') {
                const swBalance = Number(account.secondWallet ?? account.secretWallet) || 0;
                const commBalance = Number(account.commissionWallet) || 0;
                const reserved = getReservedUnsettledPool();
                const collectionRow = db.prepare('SELECT COALESCE(SUM(totalAmount), 0) as totalCollection FROM bets WHERE cycleKey = ?').get(activeCycleKey);
                account.secondWallet = swBalance;
                account.gameCollectionWallet = swBalance;
                account.commissionWallet = commBalance;
                account.secretWallet = swBalance;
                account.reservedUnsettledPool = reserved;
                account.transferableSecondWallet = Math.max(0, Math.round((swBalance - reserved) * 100) / 100);
                account.totalCollectionToday = Math.round((Number(collectionRow?.totalCollection) || 0) * 100) / 100;
                account.secretLedger = includeLedger
                    ? db.prepare("SELECT * FROM second_wallet_transactions WHERE LOWER(adminId) = LOWER(?) AND timestamp >= ? ORDER BY timestamp ASC, rowid ASC").all(id, cycleStartISO)
                    : [];
                account.commissionLedger = includeLedger
                    ? db.prepare("SELECT * FROM commission_wallet_transactions WHERE LOWER(adminId) = LOWER(?) AND timestamp >= ? ORDER BY timestamp ASC, rowid ASC").all(id, cycleStartISO)
                    : [];
            }
        } else {
            account.isManuallyClosed = !!account.isManuallyClosed;
            account.payoutsApproved = !!account.payoutsApproved;
            account.drawStatus = account.drawStatus || (account.payoutsApproved ? 'SETTLED' : 'PENDING');
            account.isMarketOpen = isGameEffectiveOpen(account);
            account.isVisible = account.isVisible !== 0;
            const poolRow = db.prepare('SELECT COALESCE(SUM(totalAmount), 0) as totalPool, COALESCE(SUM(dealerCommission), 0) as dealerCommissionPool FROM bets WHERE gameId = ? AND cycleKey = ?').get(account.id, activeCycleKey);
            account.totalPool = Math.round((poolRow ? poolRow.totalPool : 0) * 100) / 100;
            account.dealerCommissionPool = Math.round((poolRow ? poolRow.dealerCommissionPool : 0) * 100) / 100;
            account.netPool = Math.max(0, Math.round((account.totalPool - account.dealerCommissionPool) * 100) / 100);
            account.commissionPool = Math.round(account.netPool * 0.10 * 100) / 100;
            account.winnerPool = Math.round((account.netPool - account.commissionPool) * 100) / 100;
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
        const { activeCycleKey, cycleStartISO } = getActiveCycleWindow();
        let gamePoolMap = null;
        if (table === 'games') {
            const poolRows = db.prepare('SELECT gameId, COALESCE(SUM(totalAmount), 0) as totalPool, COALESCE(SUM(dealerCommission), 0) as dealerCommissionPool FROM bets WHERE cycleKey = ? GROUP BY gameId').all(activeCycleKey);
            gamePoolMap = new Map(poolRows.map(r => [r.gameId, r]));
        }
        const rows = table === 'bets'
            ? db.prepare('SELECT * FROM bets WHERE cycleKey = ? ORDER BY timestamp ASC').all(activeCycleKey)
            : db.prepare(`SELECT * FROM ${table}`).all();

        let ledgerMap = null;
        if (withLedger && table !== 'games' && table !== 'bets') {
            const expectedType = table.slice(0, -1).toUpperCase();
            const currentLedgers = db.prepare(
                'SELECT * FROM ledgers WHERE UPPER(accountType) = ? AND timestamp >= ? ORDER BY timestamp ASC, rowid ASC'
            ).all(expectedType, cycleStartISO);
            ledgerMap = new Map();
            currentLedgers.forEach(entry => {
                const key = String(entry.accountId || '').toLowerCase();
                if (!ledgerMap.has(key)) ledgerMap.set(key, []);
                ledgerMap.get(key).push(entry);
            });
        }

        return rows.map(acc => {
            try {
                if (withLedger && acc.id && table !== 'games' && table !== 'bets') {
                    acc.ledger = ledgerMap?.get(String(acc.id).toLowerCase()) || [];
                }
                if (table === 'games' && acc.drawTime) {
                    acc.isManuallyClosed = !!acc.isManuallyClosed;
                    acc.payoutsApproved = !!acc.payoutsApproved;
                    acc.drawStatus = acc.drawStatus || (acc.payoutsApproved ? 'SETTLED' : 'PENDING');
                    acc.isMarketOpen = isGameEffectiveOpen(acc);
                    acc.isVisible = acc.isVisible !== 0;
                    const rowStats = gamePoolMap ? gamePoolMap.get(acc.id) : null;
                    const totalPool = Math.round((rowStats ? rowStats.totalPool : 0) * 100) / 100;
                    const dealerCommissionPool = Math.round((rowStats ? rowStats.dealerCommissionPool : 0) * 100) / 100;
                    const netPool = Math.max(0, Math.round((totalPool - dealerCommissionPool) * 100) / 100);
                    acc.totalPool = totalPool;
                    acc.dealerCommissionPool = dealerCommissionPool;
                    acc.netPool = netPool;
                    acc.commissionPool = Math.round(netPool * 0.10 * 100) / 100;
                    acc.winnerPool = Math.round((netPool - acc.commissionPool) * 100) / 100;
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
        if (isCorruptError(err) && !isRepairing) {
            if (repairCorruptedDatabase() && connect()) {
                return getAllFromTable(table, withLedger);
            }
        }
        return [];
    }
};

const runInTransaction = (fn) => {
    if (!db) throw new Error("Database not connected");
    return db.transaction(fn)();
};

const toggleGameVisibility = (id) => {
    const game = db.prepare('SELECT isVisible FROM games WHERE id = ?').get(id);
    if (!game) throw { status: 404, message: 'Market not found.' };
    const newStatus = game.isVisible ? 0 : 1;
    db.prepare('UPDATE games SET isVisible = ? WHERE id = ?').run(newStatus, id);
    return findAccountById(id, 'games');
};

const closeMarketManually = (id) => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!game) throw { status: 404, message: 'Market not found.' };
    if (game.winningNumber || game.payoutsApproved || game.drawStatus === 'NO_RESULT_REFUNDED') {
        throw { status: 400, message: 'Result or refund has already been finalized for this market.' };
    }
    db.prepare('UPDATE games SET isManuallyClosed = 1 WHERE id = ?').run(id);
    return findAccountById(id, 'games');
};

const reopenMarketManually = (id) => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!game) throw { status: 404, message: 'Market not found.' };
    if (game.winningNumber || game.payoutsApproved || game.drawStatus === 'NO_RESULT_REFUNDED') {
        throw { status: 400, message: 'Cannot reopen a market after result declaration, settlement, or refund.' };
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
        const label = accountType === 'DEALER' ? 'dealer' : accountType === 'USER' ? 'user' : accountType.toLowerCase();
        throw {
            status: 400,
            message: `Insufficient ${label} balance: PKR ${debitAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} requested, but only PKR ${lastBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} is available.`
        };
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
            description: 'Manual Transfer from Game Collection Wallet to Main Admin Wallet',
            grossAmount: amt,
            debit: amt,
            credit: 0
        });
        addLedgerEntry(adminRow.id, 'ADMIN', 'Manual Transfer from Game Collection Wallet', 0, amt);
        updatedAdmin = findAccountById(adminRow.id, 'admins');
    });
    return updatedAdmin;
};

const addCommissionWalletTransaction = ({
    adminId = 'Guru',
    gameId = null,
    gameName = null,
    settlementId = null,
    txType,
    description,
    grossAmount = 0,
    debit = 0,
    credit = 0
}) => {
    const adminRow = db.prepare('SELECT id, commissionWallet FROM admins WHERE LOWER(id) = LOWER(?)').get(adminId);
    if (!adminRow) throw { status: 404, message: 'Admin account not found.' };
    const lastBalance = Number(adminRow.commissionWallet) || 0;
    const debitAmt = Math.round((Number(debit) || 0) * 100) / 100;
    const creditAmt = Math.round((Number(credit) || 0) * 100) / 100;
    const grossAmt = Math.round((Number(grossAmount) || 0) * 100) / 100;

    if (debitAmt > 0 && lastBalance < debitAmt) {
        throw { status: 400, message: 'Insufficient funds in Commission Wallet.' };
    }

    const newBalance = Math.round((lastBalance - debitAmt + creditAmt) * 100) / 100;
    const txId = uuidv4();
    db.prepare(`
        INSERT INTO commission_wallet_transactions
        (id, adminId, gameId, gameName, settlementId, txType, description, grossAmount, debit, credit, balance, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        txId,
        adminRow.id,
        gameId,
        gameName,
        settlementId,
        txType,
        description,
        grossAmt,
        debitAmt,
        creditAmt,
        newBalance,
        new Date().toISOString()
    );
    db.prepare('UPDATE admins SET commissionWallet = ? WHERE id = ?').run(newBalance, adminRow.id);
    return { txId, newBalance };
};

const transferFromCommissionWallet = (adminId, amount) => {
    const amt = Math.round((Number(amount) || 0) * 100) / 100;
    if (!Number.isFinite(amt) || amt <= 0) {
        throw { status: 400, message: 'Invalid transfer amount.' };
    }
    let updatedAdmin;
    runInTransaction(() => {
        const adminRow = db.prepare('SELECT id, commissionWallet FROM admins WHERE LOWER(id) = LOWER(?)').get(adminId);
        if (!adminRow) throw { status: 404, message: 'Admin account not found.' };
        const currentCommissionWallet = Math.round((Number(adminRow.commissionWallet) || 0) * 100) / 100;

        if (amt > currentCommissionWallet) {
            throw {
                status: 400,
                message: `Cannot transfer PKR ${amt.toLocaleString()}. Available Commission Wallet balance is PKR ${currentCommissionWallet.toLocaleString()}.`
            };
        }

        addCommissionWalletTransaction({
            adminId: adminRow.id,
            txType: 'TRANSFER_TO_MAIN',
            description: 'Manual Transfer from Commission Wallet to Main Admin Wallet',
            grossAmount: amt,
            debit: amt,
            credit: 0
        });
        addLedgerEntry(adminRow.id, 'ADMIN', 'Manual Transfer from Commission Wallet (10% Commission)', 0, amt);
        updatedAdmin = findAccountById(adminRow.id, 'admins');
    });
    return updatedAdmin;
};

const getCommissionWalletTransactions = (filter = {}) => {
    if (!db) return [];
    const range = resolveDateFilter(filter);
    return range.isArchiveQuery
        ? db.prepare('SELECT * FROM commission_wallet_transactions WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC, rowid DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM commission_wallet_transactions WHERE timestamp >= ? ORDER BY timestamp DESC, rowid DESC').all(range.startIso);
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

const DEFAULT_PRIZE_RATES = { oneDigitOpen: 90, oneDigitClose: 90, twoDigit: 900 };

const getEffectiveMultiplier = (subGameType, userPrizeRates) => {
    const rates = userPrizeRates || DEFAULT_PRIZE_RATES;
    let rawRate;
    if (subGameType === '1 Digit Open') {
        rawRate = Number(rates.oneDigitOpen ?? DEFAULT_PRIZE_RATES.oneDigitOpen);
    } else if (subGameType === '1 Digit Close') {
        rawRate = Number(rates.oneDigitClose ?? DEFAULT_PRIZE_RATES.oneDigitClose);
    } else {
        rawRate = Number(rates.twoDigit ?? DEFAULT_PRIZE_RATES.twoDigit);
    }
    if (!Number.isFinite(rawRate) || rawRate <= 0) return 0;
    // Prize rates in Aklasbela are expressed per PKR 10 unit (e.g. 900 => 90x, 90 => 9x)
    return rawRate / 10;
};

const getGamePayoutBudget = (game) => {
    const adminRow = db.prepare("SELECT id, secondWallet FROM admins WHERE LOWER(id) = 'guru'").get();
    if (!adminRow) throw { status: 500, message: 'Admin Second Wallet unavailable.' };
    const { activeCycleKey } = getActiveCycleWindow();
    const gameBets = db.prepare('SELECT * FROM bets WHERE gameId = ? AND cycleKey = ? ORDER BY timestamp ASC, id ASC').all(game.id, activeCycleKey).map(b => ({
        ...b,
        numbers: typeof b.numbers === 'string' ? JSON.parse(b.numbers) : b.numbers
    }));
    const totalCollection = Math.round(gameBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
    const dealerCommission = Math.round(gameBets.reduce((s, b) => s + (Number(b.dealerCommission) || 0), 0) * 100) / 100;
    const netCollection = Math.max(0, Math.round((totalCollection - dealerCommission) * 100) / 100);
    // Deduct dealer commission first; allocate 10% of remaining balance to Admin profit and 90% to winner pool
    const commissionAmount = Math.round(netCollection * 0.10 * 100) / 100;
    const winnerPoolAmount = Math.round((netCollection - commissionAmount) * 100) / 100;
    const secondWalletBalance = Math.round((Number(adminRow.secondWallet) || 0) * 100) / 100;
    const otherUnsettledReserved = getReservedUnsettledPool(game.id);
    const secondWalletAvailableForGame = Math.max(0, Math.round((secondWalletBalance - otherUnsettledReserved - commissionAmount) * 100) / 100);
    const carryoverPool = Math.max(0, Math.round((secondWalletAvailableForGame - winnerPoolAmount) * 100) / 100);
    // Include any remaining unreserved balance in the Game Collection Wallet as carryover alongside today's 90% winner pool,
    // while strictly protecting this game's 10% Admin profit and other unsettled games' reserves.
    const availablePayoutPool = secondWalletAvailableForGame;

    return {
        adminRow,
        gameBets,
        totalCollection,
        dealerCommission,
        netCollection,
        commissionAmount,
        winnerPoolAmount,
        secondWalletBalance,
        otherUnsettledReserved,
        secondWalletAvailableForGame,
        carryoverPool,
        availablePayoutPool
    };
};

const buildUsersLookup = () => {
    const map = {};
    getAllFromTable('users').forEach(u => {
        map[u.id] = u;
        map[String(u.id).toLowerCase()] = u;
    });
    return map;
};

const computeCandidatePayoutForGame = (gameName, candidateWinningNumber, gameBets, allUsers) => {
    const virtualGame = { name: gameName, winningNumber: candidateWinningNumber };
    const payoutPlan = [];
    const winningUserIds = new Set();
    let totalRequiredPayout = 0;
    let totalWinningStake = 0;

    gameBets.forEach(bet => {
        const user = allUsers[bet.userId] || allUsers[String(bet.userId || '').toLowerCase()];
        if (!user) return;
        const { matchedNumbers, winningStake } = getMatchingNumbersAndStakeForBet(bet, virtualGame);
        if (winningStake <= 0) return;
        const multiplier = getEffectiveMultiplier(bet.subGameType, user.prizeRates);
        const userPrize = Math.round(winningStake * multiplier * 100) / 100;
        totalWinningStake = Math.round((totalWinningStake + winningStake) * 100) / 100;
        if (userPrize > 0) {
            totalRequiredPayout = Math.round((totalRequiredPayout + userPrize) * 100) / 100;
            winningUserIds.add(String(user.id).toLowerCase());
            payoutPlan.push({ bet, user, matchedNumbers, winningStake, multiplier, userPrize });
        }
    });

    return {
        totalRequiredPayout,
        totalWinningStake,
        winnersCount: payoutPlan.length,
        eligibleClientsCount: winningUserIds.size,
        payoutPlan
    };
};

const evaluateCandidatesSolvency = (gameName, gameBets, allUsers, availablePayoutPool, candidateNumbers) => {
    const baseEvaluations = candidateNumbers.map(candidateNumber => {
        const { totalRequiredPayout, winnersCount, eligibleClientsCount } = computeCandidatePayoutForGame(gameName, candidateNumber, gameBets, allUsers);
        const solvent = totalRequiredPayout <= availablePayoutPool;
        return {
            number: candidateNumber,
            requiredPayout: totalRequiredPayout,
            winnersCount,
            eligibleClientsCount,
            solvent
        };
    });

    const solventCandidates = baseEvaluations.filter(e => e.solvent);
    const maxEligibleClients = solventCandidates.length > 0
        ? Math.max(...solventCandidates.map(e => e.eligibleClientsCount))
        : 0;

    // Maximize eligible winning clients within the 90% / Second Wallet pool,
    // while keeping every tied maximum-winner solvent number in a fair uniform CSPRNG pool.
    const evaluations = baseEvaluations.map(e => ({
        ...e,
        eligible: e.solvent && e.eligibleClientsCount === maxEligibleClients
    }));
    const eligibleCandidates = evaluations.filter(e => e.eligible);

    const candidateDigest = crypto
        .createHash('sha256')
        .update(JSON.stringify(evaluations.map(e => ({
            n: e.number,
            p: e.requiredPayout,
            w: e.winnersCount,
            c: e.eligibleClientsCount,
            ok: e.solvent,
            top: e.eligible
        }))))
        .digest('hex');

    return {
        evaluations,
        solventCandidates,
        solventCandidatesCount: solventCandidates.length,
        maxEligibleClients,
        eligibleCandidates,
        eligibleCandidatesCount: eligibleCandidates.length,
        totalCandidatesCount: evaluations.length,
        candidateDigest
    };
};

const settleGamePayoutsInternal = (gameId, verifiedBy = 'Guru') => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
    if (!game || !game.winningNumber || game.winningNumber.endsWith('_')) {
        return null;
    }
    if (game.payoutsApproved || game.drawStatus === 'NO_RESULT_REFUNDED') {
        throw { status: 409, message: `Duplicate settlement blocked: ${game.name} has already been settled or refunded.` };
    }

    const cycleKey = getCycleKey(game.drawTime);
    const existingSettlement = db.prepare('SELECT id FROM game_settlements WHERE gameId = ? AND cycleKey = ?').get(gameId, cycleKey);
    if (existingSettlement) {
        throw { status: 409, message: `Duplicate settlement blocked: ${game.name} (${cycleKey}) already has a settlement record.` };
    }

    const allUsers = buildUsersLookup();
    const budget = getGamePayoutBudget(game);
    const {
        adminRow,
        gameBets,
        totalCollection,
        dealerCommission,
        netCollection,
        commissionAmount,
        winnerPoolAmount,
        secondWalletBalance,
        availablePayoutPool
    } = budget;

    const { totalRequiredPayout, payoutPlan } = computeCandidatePayoutForGame(game.name, game.winningNumber, gameBets, allUsers);

    if (totalRequiredPayout > availablePayoutPool || totalRequiredPayout > secondWalletBalance) {
        throw {
            status: 400,
            message: `Settlement halted: Required payout (PKR ${totalRequiredPayout.toLocaleString()}) exceeds available winner pool (PKR ${availablePayoutPool.toLocaleString()}).`
        };
    }

    const totalPaidOut = Math.round(totalRequiredPayout * 100) / 100;
    const unclaimedRetained = Math.max(0, Math.round((winnerPoolAmount - totalPaidOut) * 100) / 100);
    const carryoverUsed = Math.max(0, Math.round((totalPaidOut - winnerPoolAmount) * 100) / 100);
    const settledAt = new Date().toISOString();
    const settlementId = uuidv4();

    db.prepare(`
        INSERT INTO game_settlements
        (id, gameId, gameName, drawTime, cycleKey, winningNumber, totalCollection, dealerCommission, netCollection, commissionRate, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained, carryoverUsed, refundedAmount, winnersCount, status, verifiedBy, settledAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        settlementId,
        game.id,
        game.name,
        game.drawTime,
        cycleKey,
        game.winningNumber,
        totalCollection,
        dealerCommission,
        netCollection,
        0.10,
        commissionAmount,
        winnerPoolAmount,
        totalPaidOut,
        unclaimedRetained,
        carryoverUsed,
        0,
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
        addLedgerEntry(user.id, 'USER', `Winner Payout (${game.name} #${game.winningNumber})`, 0, userPrize);
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            userId: user.id,
            userName: user.name,
            betId: bet.id,
            settlementId,
            txType: 'WINNER_PAYOUT',
            description: `Winner Payout: ${game.name} #${game.winningNumber} -> ${user.name}`,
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
            description: `10% Admin Profit Allocated to Commission Wallet: ${game.name} #${game.winningNumber} (Remaining PKR ${netCollection.toLocaleString()} after Dealer Comm)`,
            grossAmount: commissionAmount,
            debit: commissionAmount,
            credit: 0
        });
        addCommissionWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            settlementId,
            txType: 'COMMISSION_EARNED',
            description: `10% Admin Profit Earned: ${game.name} #${game.winningNumber} (Remaining PKR ${netCollection.toLocaleString()})`,
            grossAmount: commissionAmount,
            debit: 0,
            credit: commissionAmount
        });
    }

    if (unclaimedRetained > 0) {
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            settlementId,
            txType: 'UNCLAIMED_RETENTION',
            description: `Unclaimed Winner Pool Retained (Already in Wallet): ${game.name} #${game.winningNumber}`,
            grossAmount: unclaimedRetained,
            debit: 0,
            credit: 0
        });
    }

    if (carryoverUsed > 0) {
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            settlementId,
            txType: 'CARRYOVER_USED',
            description: `Carryover Liquidity Used for Payout: ${game.name} #${game.winningNumber} (PKR ${carryoverUsed.toLocaleString()} beyond 90% pool)`,
            grossAmount: carryoverUsed,
            debit: 0,
            credit: 0
        });
    }

    db.prepare("UPDATE games SET payoutsApproved = 1, isManuallyClosed = 1, drawStatus = 'SETTLED' WHERE id = ?").run(gameId);

    return db.prepare('SELECT * FROM game_settlements WHERE id = ?').get(settlementId);
};

const refundGameNoResultInternal = ({ game, gameBets, allUsers, adminRow, triggeredBy, totalCollection, dealerCommission = 0, netCollection = 0 }) => {
    const cycleKey = getCycleKey(game.drawTime);
    const existingSettlement = db.prepare('SELECT id FROM game_settlements WHERE gameId = ? AND cycleKey = ?').get(game.id, cycleKey);
    if (existingSettlement) {
        throw { status: 409, message: `Duplicate settlement blocked: ${game.name} (${cycleKey}) already finalized.` };
    }

    const settledAt = new Date().toISOString();
    const settlementId = uuidv4();
    const refundedTotal = Math.round(totalCollection * 100) / 100;

    db.prepare(`
        INSERT INTO game_settlements
        (id, gameId, gameName, drawTime, cycleKey, winningNumber, totalCollection, dealerCommission, netCollection, commissionRate, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained, refundedAmount, winnersCount, status, verifiedBy, settledAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        settlementId,
        game.id,
        game.name,
        game.drawTime,
        cycleKey,
        'NO_RESULT',
        refundedTotal,
        Math.round((Number(dealerCommission) || 0) * 100) / 100,
        Math.round((Number(netCollection) || 0) * 100) / 100,
        0.10,
        0,
        0,
        0,
        0,
        refundedTotal,
        0,
        'NO_RESULT_REFUNDED',
        triggeredBy,
        settledAt
    );

    gameBets.forEach(bet => {
        const user = allUsers[bet.userId] || allUsers[String(bet.userId || '').toLowerCase()];
        const refundAmt = Math.round((Number(bet.totalAmount) || 0) * 100) / 100;
        if (!user || refundAmt <= 0) return;

        const betUserComm = Math.round((Number(bet.userCommission) || 0) * 100) / 100;
        const betDealerComm = Math.round((Number(bet.dealerCommission) || 0) * 100) / 100;
        const dealerRow = bet.dealerId
            ? db.prepare('SELECT id, name, wallet FROM dealers WHERE LOWER(id) = LOWER(?)').get(bet.dealerId)
            : null;

        // First reverse assigned dealer commission back into the Game Collection Wallet pool before refunding user
        if (betDealerComm > 0 && dealerRow) {
            const freshDealer = db.prepare('SELECT wallet FROM dealers WHERE LOWER(id) = LOWER(?)').get(dealerRow.id);
            const revDealerComm = Math.min(betDealerComm, Math.max(0, Math.round((Number(freshDealer?.wallet) || 0) * 100) / 100));
            if (revDealerComm > 0) {
                addLedgerEntry(dealerRow.id, 'DEALER', `No-Result Commission Reversal (${game.name} · ${user.name})`, revDealerComm, 0);
                addSecondWalletTransaction({
                    adminId: adminRow.id,
                    gameId: game.id,
                    gameName: game.name,
                    userId: user.id,
                    userName: user.name,
                    betId: bet.id,
                    settlementId,
                    txType: 'REFUND',
                    description: `No-Result Dealer Commission Reversal (${game.name}): ${dealerRow.name}`,
                    grossAmount: betDealerComm,
                    debit: 0,
                    credit: revDealerComm
                });
            }
        }

        addLedgerEntry(user.id, 'USER', `No-Result Refund: ${game.name} (Insufficient Solvency Pool)`, 0, refundAmt);
        const latestSw = db.prepare('SELECT secondWallet FROM admins WHERE id = ?').get(adminRow.id);
        const swBal = Number(latestSw?.secondWallet) || 0;
        const swDebit = Math.min(refundAmt, swBal);
        addSecondWalletTransaction({
            adminId: adminRow.id,
            gameId: game.id,
            gameName: game.name,
            userId: user.id,
            userName: user.name,
            betId: bet.id,
            settlementId,
            txType: 'REFUND',
            description: `No-Result Refund (${game.name}): ${user.name} (${bet.subGameType})`,
            grossAmount: refundAmt,
            debit: swDebit,
            credit: 0
        });

        if (betUserComm > 0 && dealerRow) {
            const freshUser = db.prepare('SELECT wallet FROM users WHERE LOWER(id) = LOWER(?)').get(user.id);
            const revUserComm = Math.min(betUserComm, Math.max(0, Math.round((Number(freshUser?.wallet) || 0) * 100) / 100));
            if (revUserComm > 0) {
                addLedgerEntry(user.id, 'USER', `No-Result Commission Reversal: ${game.name}`, revUserComm, 0);
                addLedgerEntry(dealerRow.id, 'DEALER', `No-Result User Commission Reversal (${game.name} · ${user.name})`, 0, revUserComm);
            }
        }
    });

    db.prepare("UPDATE games SET winningNumber = NULL, payoutsApproved = 1, isManuallyClosed = 1, drawStatus = 'NO_RESULT_REFUNDED' WHERE id = ?").run(game.id);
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

const computeDrawProofHash = ({ gameId, cycleKey, drawStage, drawSeed, winningNumber, betsDigest, candidateDigest = null, availablePayoutPool = 0, generatedAt }) => {
    const payload = candidateDigest
        ? `${gameId}|${cycleKey}|${drawStage}|${drawSeed}|${winningNumber}|${betsDigest}|${candidateDigest}|${Math.round((Number(availablePayoutPool) || 0) * 100) / 100}|${generatedAt}`
        : `${gameId}|${cycleKey}|${drawStage}|${drawSeed}|${winningNumber}|${betsDigest}|${generatedAt}`;
    return crypto.createHash('sha256').update(payload).digest('hex');
};

const recordDrawAudit = ({
    game,
    cycleKey,
    drawStage = 'FINAL',
    winningNumber,
    generationMode = 'AUTO_CSPRNG_SOLVENCY',
    drawSeed,
    betsDigest,
    participatingBetsCount = 0,
    totalCollection = 0,
    dealerCommission = 0,
    netCollection = 0,
    commissionAmount = 0,
    winnerPoolAmount = 0,
    totalPaidOut = 0,
    unclaimedRetained = 0,
    winnersCount = 0,
    secondWalletBalance = 0,
    availablePayoutPool = 0,
    solventCandidatesCount = 0,
    maxEligibleClients = 0,
    eligibleCandidatesCount = 0,
    totalCandidatesCount = 0,
    candidateDigest = null,
    selectedRequiredPayout = 0,
    policyOutcome = 'SETTLED',
    settlementId = null
}) => {
    const generatedAt = new Date().toISOString();
    const roundedAvailablePool = Math.round((Number(availablePayoutPool) || 0) * 100) / 100;
    const proofHash = computeDrawProofHash({
        gameId: game.id,
        cycleKey,
        drawStage,
        drawSeed,
        winningNumber,
        betsDigest,
        candidateDigest,
        availablePayoutPool: roundedAvailablePool,
        generatedAt
    });
    const auditId = uuidv4();
    db.prepare(`
        INSERT INTO draw_audits
        (id, gameId, gameName, cycleKey, drawStage, winningNumber, generationMode, drawSeed, betsDigest, proofHash, participatingBetsCount, totalCollection, dealerCommission, netCollection, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained, winnersCount, secondWalletBalance, availablePayoutPool, solventCandidatesCount, maxEligibleClients, eligibleCandidatesCount, totalCandidatesCount, candidateDigest, selectedRequiredPayout, policyOutcome, settlementId, generatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        Math.round((Number(dealerCommission) || 0) * 100) / 100,
        Math.round((Number(netCollection) || 0) * 100) / 100,
        Math.round((Number(commissionAmount) || 0) * 100) / 100,
        Math.round((Number(winnerPoolAmount) || 0) * 100) / 100,
        Math.round((Number(totalPaidOut) || 0) * 100) / 100,
        Math.round((Number(unclaimedRetained) || 0) * 100) / 100,
        winnersCount,
        Math.round((Number(secondWalletBalance) || 0) * 100) / 100,
        roundedAvailablePool,
        solventCandidatesCount,
        maxEligibleClients,
        eligibleCandidatesCount,
        totalCandidatesCount,
        candidateDigest,
        Math.round((Number(selectedRequiredPayout) || 0) * 100) / 100,
        policyOutcome,
        settlementId,
        generatedAt
    );
    return db.prepare('SELECT * FROM draw_audits WHERE id = ?').get(auditId);
};

const ALL_TWO_DIGIT_NUMBERS = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0'));
const ALL_SINGLE_DIGITS = Array.from({ length: 10 }, (_, i) => String(i));

const executeAutomatedDrawForGame = (gameId, triggeredBy = 'AUTO_SCHEDULER') => {
    let finalGame = null;
    let settlement = null;
    let audit = null;

    runInTransaction(() => {
        const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
        if (!game) throw { status: 404, message: 'Market not found.' };

        if (game.payoutsApproved || game.drawStatus === 'NO_RESULT_REFUNDED' || (game.winningNumber && !game.winningNumber.endsWith('_'))) {
            throw { status: 409, message: `Duplicate draw blocked: ${game.name} already has a finalized draw or refund.` };
        }

        const isPartialAK = game.name === 'AK' && !!game.winningNumber && game.winningNumber.endsWith('_');
        if (!isPartialAK && isGameEffectiveOpen(game)) {
            throw { status: 400, message: `Market "${game.name}" is still open for betting. Automated draw triggers after market close.` };
        }

        const allUsers = buildUsersLookup();
        const cycleKey = getCycleKey(game.drawTime);
        const budget = getGamePayoutBudget(game);
        const betsDigest = computeBetsDigest(budget.gameBets);
        const drawSeed = crypto.randomBytes(16).toString('hex');

        // Helper to resolve AK when both open digit & AKC close digit are known
        const resolveCombinedAK = (akGameRow, openDigit, closeDigit, seedContext) => {
            const akCycleKey = getCycleKey(akGameRow.drawTime);
            const akBudget = getGamePayoutBudget(akGameRow);
            const akBetsDigest = computeBetsDigest(akBudget.gameBets);
            const combined = `${openDigit}${closeDigit}`;
            const akSolvency = evaluateCandidatesSolvency(akGameRow.name, akBudget.gameBets, allUsers, akBudget.availablePayoutPool, ALL_TWO_DIGIT_NUMBERS);
            const payoutInfo = computeCandidatePayoutForGame(akGameRow.name, combined, akBudget.gameBets, allUsers);

            if (payoutInfo.totalRequiredPayout <= akBudget.availablePayoutPool) {
                db.prepare("UPDATE games SET winningNumber = ?, isManuallyClosed = 1, drawStatus = 'SETTLED' WHERE id = ?").run(combined, akGameRow.id);
                const akSettlement = settleGamePayoutsInternal(akGameRow.id, triggeredBy);
                const akAudit = recordDrawAudit({
                    game: akGameRow,
                    cycleKey: akCycleKey,
                    drawStage: 'FINAL',
                    winningNumber: combined,
                    generationMode: 'AUTO_CSPRNG_SOLVENCY',
                    drawSeed: seedContext,
                    betsDigest: akBetsDigest,
                    participatingBetsCount: akBudget.gameBets.length,
                    totalCollection: akSettlement?.totalCollection || 0,
                    dealerCommission: akSettlement?.dealerCommission || akBudget.dealerCommission,
                    netCollection: akSettlement?.netCollection || akBudget.netCollection,
                    commissionAmount: akSettlement?.commissionAmount || 0,
                    winnerPoolAmount: akSettlement?.winnerPoolAmount || 0,
                    totalPaidOut: akSettlement?.totalPaidOut || 0,
                    unclaimedRetained: akSettlement?.unclaimedRetained || 0,
                    winnersCount: akSettlement?.winnersCount || 0,
                    secondWalletBalance: akBudget.secondWalletBalance,
                    availablePayoutPool: akBudget.availablePayoutPool,
                    solventCandidatesCount: akSolvency.solventCandidatesCount,
                    maxEligibleClients: payoutInfo.eligibleClientsCount,
                    eligibleCandidatesCount: akSolvency.eligibleCandidatesCount,
                    totalCandidatesCount: akSolvency.totalCandidatesCount,
                    candidateDigest: akSolvency.candidateDigest,
                    selectedRequiredPayout: payoutInfo.totalRequiredPayout,
                    policyOutcome: 'SETTLED',
                    settlementId: akSettlement?.id || null
                });
                return { akSettlement, akAudit };
            }

            // Combined number exceeds AK's available 90% / Second Wallet pool -> Refund AK under No-Result policy
            const akRefund = refundGameNoResultInternal({
                game: akGameRow,
                gameBets: akBudget.gameBets,
                allUsers,
                adminRow: akBudget.adminRow,
                triggeredBy,
                totalCollection: akBudget.totalCollection,
                dealerCommission: akBudget.dealerCommission,
                netCollection: akBudget.netCollection
            });
            const akAudit = recordDrawAudit({
                game: akGameRow,
                cycleKey: akCycleKey,
                drawStage: 'NO_RESULT_REFUND',
                winningNumber: 'REFUNDED',
                generationMode: 'SOLVENCY_NO_RESULT_REFUND',
                drawSeed: seedContext,
                betsDigest: akBetsDigest,
                participatingBetsCount: akBudget.gameBets.length,
                totalCollection: akBudget.totalCollection,
                dealerCommission: akBudget.dealerCommission,
                netCollection: akBudget.netCollection,
                commissionAmount: 0,
                winnerPoolAmount: 0,
                totalPaidOut: 0,
                unclaimedRetained: 0,
                winnersCount: 0,
                secondWalletBalance: akBudget.secondWalletBalance,
                availablePayoutPool: akBudget.availablePayoutPool,
                solventCandidatesCount: akSolvency.solventCandidatesCount,
                maxEligibleClients: 0,
                eligibleCandidatesCount: 0,
                totalCandidatesCount: akSolvency.totalCandidatesCount,
                candidateDigest: akSolvency.candidateDigest,
                selectedRequiredPayout: payoutInfo.totalRequiredPayout,
                policyOutcome: 'NO_RESULT_REFUNDED',
                settlementId: akRefund?.id || null
            });
            return { akSettlement: akRefund, akAudit };
        };

        if (isPartialAK) {
            const akcGame = db.prepare("SELECT * FROM games WHERE name = 'AKC'").get();
            if (!akcGame || !akcGame.winningNumber || !/^\d$/.test(akcGame.winningNumber)) {
                if (akcGame && akcGame.drawStatus === 'NO_RESULT_REFUNDED') {
                    // AKC ended in NO_RESULT_REFUNDED; complete AK independently across solvent close digits maximizing eligible winners
                    const openDigit = game.winningNumber.slice(0, 1);
                    const akCloseAll = ALL_SINGLE_DIGITS.map(c => {
                        const evalResult = computeCandidatePayoutForGame(game.name, `${openDigit}${c}`, budget.gameBets, allUsers);
                        return {
                            c,
                            payout: evalResult.totalRequiredPayout,
                            eligibleClientsCount: evalResult.eligibleClientsCount
                        };
                    });
                    const akCloseSolvent = akCloseAll.filter(x => x.payout <= budget.availablePayoutPool);
                    const maxCloseClients = akCloseSolvent.length > 0 ? Math.max(...akCloseSolvent.map(x => x.eligibleClientsCount)) : 0;
                    const akClosePool = akCloseSolvent.filter(x => x.eligibleClientsCount === maxCloseClients);
                    const akCandidateDigest = crypto.createHash('sha256').update(JSON.stringify(akCloseAll)).digest('hex');
                    if (akClosePool.length === 0) {
                        settlement = refundGameNoResultInternal({
                            game,
                            gameBets: budget.gameBets,
                            allUsers,
                            adminRow: budget.adminRow,
                            triggeredBy,
                            totalCollection: budget.totalCollection,
                            dealerCommission: budget.dealerCommission,
                            netCollection: budget.netCollection
                        });
                        audit = recordDrawAudit({
                            game,
                            cycleKey,
                            drawStage: 'NO_RESULT_REFUND',
                            winningNumber: 'REFUNDED',
                            generationMode: 'SOLVENCY_NO_RESULT_REFUND',
                            drawSeed,
                            betsDigest,
                            participatingBetsCount: budget.gameBets.length,
                            totalCollection: budget.totalCollection,
                            dealerCommission: budget.dealerCommission,
                            netCollection: budget.netCollection,
                            commissionAmount: 0,
                            winnerPoolAmount: 0,
                            totalPaidOut: 0,
                            unclaimedRetained: 0,
                            winnersCount: 0,
                            secondWalletBalance: budget.secondWalletBalance,
                            availablePayoutPool: budget.availablePayoutPool,
                            solventCandidatesCount: 0,
                            maxEligibleClients: 0,
                            eligibleCandidatesCount: 0,
                            totalCandidatesCount: 10,
                            candidateDigest: akCandidateDigest,
                            selectedRequiredPayout: 0,
                            policyOutcome: 'NO_RESULT_REFUNDED',
                            settlementId: settlement?.id || null
                        });
                    } else {
                        const chosen = akClosePool[crypto.randomInt(0, akClosePool.length)].c;
                        const resolved = resolveCombinedAK(game, openDigit, chosen, `AK_OPEN(${openDigit})+SOLVENT_CLOSE(${drawSeed})`);
                        settlement = resolved.akSettlement;
                        audit = resolved.akAudit;
                    }
                    finalGame = findAccountById(gameId, 'games');
                    return;
                }
                throw { status: 400, message: `AK open digit (${game.winningNumber.slice(0, 1)}) is locked. Waiting for AKC close digit.` };
            }
            const resolved = resolveCombinedAK(game, game.winningNumber.slice(0, 1), akcGame.winningNumber, `AK_OPEN(${game.winningNumber.slice(0, 1)})+AKC(${akcGame.winningNumber})`);
            settlement = resolved.akSettlement;
            audit = resolved.akAudit;
            finalGame = findAccountById(gameId, 'games');
            return;
        }

        if (game.name === 'AK') {
            const akcGame = db.prepare("SELECT * FROM games WHERE name = 'AKC'").get();
            const hasFixedAKC = akcGame && akcGame.winningNumber && /^\d$/.test(akcGame.winningNumber);

            const openBaseEvaluations = ALL_SINGLE_DIGITS.map(openDigit => {
                const candidatePairs = hasFixedAKC
                    ? [`${openDigit}${akcGame.winningNumber}`]
                    : ALL_SINGLE_DIGITS.map(c => `${openDigit}${c}`);
                const pairStats = candidatePairs.map(pair => {
                    const res = computeCandidatePayoutForGame(game.name, pair, budget.gameBets, allUsers);
                    return {
                        pair,
                        payout: res.totalRequiredPayout,
                        clients: res.eligibleClientsCount,
                        solvent: res.totalRequiredPayout <= budget.availablePayoutPool
                    };
                });
                const solventPairs = pairStats.filter(p => p.solvent);
                const maxClientsForDigit = solventPairs.length > 0 ? Math.max(...solventPairs.map(p => p.clients)) : 0;
                const bestPairPayout = solventPairs.length > 0
                    ? Math.min(...solventPairs.filter(p => p.clients === maxClientsForDigit).map(p => p.payout))
                    : Math.min(...pairStats.map(p => p.payout));
                return {
                    number: openDigit,
                    requiredPayout: bestPairPayout,
                    maxClients: maxClientsForDigit,
                    solventPairCount: solventPairs.length,
                    solvent: solventPairs.length > 0
                };
            });
            const solventOpenDigits = openBaseEvaluations.filter(e => e.solvent);
            const globalMaxOpenClients = solventOpenDigits.length > 0
                ? Math.max(...solventOpenDigits.map(e => e.maxClients))
                : 0;
            const openEvaluations = openBaseEvaluations.map(e => ({
                ...e,
                eligible: e.solvent && e.maxClients === globalMaxOpenClients
            }));
            const eligibleOpenDigits = openEvaluations.filter(e => e.eligible);
            const candidateDigest = crypto
                .createHash('sha256')
                .update(JSON.stringify(openEvaluations))
                .digest('hex');

            if (eligibleOpenDigits.length === 0) {
                settlement = refundGameNoResultInternal({
                    game,
                    gameBets: budget.gameBets,
                    allUsers,
                    adminRow: budget.adminRow,
                    triggeredBy,
                    totalCollection: budget.totalCollection,
                    dealerCommission: budget.dealerCommission,
                    netCollection: budget.netCollection
                });
                audit = recordDrawAudit({
                    game,
                    cycleKey,
                    drawStage: 'NO_RESULT_REFUND',
                    winningNumber: 'REFUNDED',
                    generationMode: 'SOLVENCY_NO_RESULT_REFUND',
                    drawSeed,
                    betsDigest,
                    participatingBetsCount: budget.gameBets.length,
                    totalCollection: budget.totalCollection,
                    dealerCommission: budget.dealerCommission,
                    netCollection: budget.netCollection,
                    commissionAmount: 0,
                    winnerPoolAmount: 0,
                    totalPaidOut: 0,
                    unclaimedRetained: 0,
                    winnersCount: 0,
                    secondWalletBalance: budget.secondWalletBalance,
                    availablePayoutPool: budget.availablePayoutPool,
                    solventCandidatesCount: 0,
                    maxEligibleClients: 0,
                    eligibleCandidatesCount: 0,
                    totalCandidatesCount: 10,
                    candidateDigest,
                    selectedRequiredPayout: 0,
                    policyOutcome: 'NO_RESULT_REFUNDED',
                    settlementId: settlement?.id || null
                });
                finalGame = findAccountById(gameId, 'games');
                return;
            }

            const chosenOpen = eligibleOpenDigits[crypto.randomInt(0, eligibleOpenDigits.length)];
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'OPEN_DIGIT',
                winningNumber: chosenOpen.number,
                generationMode: 'AUTO_CSPRNG_SOLVENCY',
                drawSeed,
                betsDigest,
                participatingBetsCount: budget.gameBets.length,
                totalCollection: budget.totalCollection,
                dealerCommission: budget.dealerCommission,
                netCollection: budget.netCollection,
                commissionAmount: budget.commissionAmount,
                winnerPoolAmount: budget.winnerPoolAmount,
                totalPaidOut: 0,
                unclaimedRetained: 0,
                winnersCount: 0,
                secondWalletBalance: budget.secondWalletBalance,
                availablePayoutPool: budget.availablePayoutPool,
                solventCandidatesCount: solventOpenDigits.length,
                maxEligibleClients: globalMaxOpenClients,
                eligibleCandidatesCount: eligibleOpenDigits.length,
                totalCandidatesCount: 10,
                candidateDigest,
                selectedRequiredPayout: chosenOpen.requiredPayout,
                policyOutcome: 'OPEN_DIGIT_DRAWN',
                settlementId: null
            });

            if (hasFixedAKC) {
                const resolved = resolveCombinedAK(game, chosenOpen.number, akcGame.winningNumber, `AK_OPEN(${drawSeed})+AKC(${akcGame.winningNumber})`);
                settlement = resolved.akSettlement;
                audit = resolved.akAudit;
            } else {
                db.prepare("UPDATE games SET winningNumber = ?, isManuallyClosed = 1, drawStatus = 'OPEN_DIGIT_DRAWN' WHERE id = ?").run(`${chosenOpen.number}_`, gameId);
            }
        } else if (game.name === 'AKC') {
            const solvency = evaluateCandidatesSolvency(game.name, budget.gameBets, allUsers, budget.availablePayoutPool, ALL_SINGLE_DIGITS);
            const akGame = db.prepare("SELECT * FROM games WHERE name = 'AK'").get();
            const isAKWaiting = !!(akGame && akGame.winningNumber && akGame.winningNumber.endsWith('_') && !akGame.payoutsApproved);

            if (solvency.solventCandidatesCount === 0) {
                settlement = refundGameNoResultInternal({
                    game,
                    gameBets: budget.gameBets,
                    allUsers,
                    adminRow: budget.adminRow,
                    triggeredBy,
                    totalCollection: budget.totalCollection,
                    dealerCommission: budget.dealerCommission,
                    netCollection: budget.netCollection
                });
                audit = recordDrawAudit({
                    game,
                    cycleKey,
                    drawStage: 'NO_RESULT_REFUND',
                    winningNumber: 'REFUNDED',
                    generationMode: 'SOLVENCY_NO_RESULT_REFUND',
                    drawSeed,
                    betsDigest,
                    participatingBetsCount: budget.gameBets.length,
                    totalCollection: budget.totalCollection,
                    dealerCommission: budget.dealerCommission,
                    netCollection: budget.netCollection,
                    commissionAmount: 0,
                    winnerPoolAmount: 0,
                    totalPaidOut: 0,
                    unclaimedRetained: 0,
                    winnersCount: 0,
                    secondWalletBalance: budget.secondWalletBalance,
                    availablePayoutPool: budget.availablePayoutPool,
                    solventCandidatesCount: 0,
                    maxEligibleClients: 0,
                    eligibleCandidatesCount: 0,
                    totalCandidatesCount: solvency.totalCandidatesCount,
                    candidateDigest: solvency.candidateDigest,
                    selectedRequiredPayout: 0,
                    policyOutcome: 'NO_RESULT_REFUNDED',
                    settlementId: settlement?.id || null
                });
                finalGame = findAccountById(gameId, 'games');
                return;
            }

            let candidatePool = solvency.eligibleCandidates;
            let poolMaxClients = solvency.maxEligibleClients;
            let solventPoolSize = solvency.solventCandidatesCount;
            if (isAKWaiting) {
                const akBudget = getGamePayoutBudget(akGame);
                const akOpenDigit = akGame.winningNumber.slice(0, 1);
                const otherReservedWithoutAKAndAKC = Math.max(0, Math.round((getReservedUnsettledPool(game.id) - akBudget.netCollection) * 100) / 100);
                const sharedHeadroom = Math.max(0, Math.round((budget.secondWalletBalance - otherReservedWithoutAKAndAKC - budget.commissionAmount - akBudget.commissionAmount) * 100) / 100);
                const jointSolvent = solvency.solventCandidates
                    .map(cand => {
                        const akEval = computeCandidatePayoutForGame(akGame.name, `${akOpenDigit}${cand.number}`, akBudget.gameBets, allUsers);
                        const combinedNeed = Math.round((cand.requiredPayout + akEval.totalRequiredPayout) * 100) / 100;
                        const akPostAkcAvailable = Math.max(0, Math.round((sharedHeadroom - cand.requiredPayout) * 100) / 100);
                        return {
                            cand,
                            akSolvent: combinedNeed <= sharedHeadroom && akEval.totalRequiredPayout <= akPostAkcAvailable,
                            combinedClients: cand.eligibleClientsCount + akEval.eligibleClientsCount
                        };
                    })
                    .filter(x => x.akSolvent);
                if (jointSolvent.length > 0) {
                    const maxJointClients = Math.max(...jointSolvent.map(x => x.combinedClients));
                    candidatePool = jointSolvent.filter(x => x.combinedClients === maxJointClients).map(x => x.cand);
                    poolMaxClients = candidatePool[0].eligibleClientsCount;
                    solventPoolSize = jointSolvent.length;
                }
            }

            const chosen = candidatePool[crypto.randomInt(0, candidatePool.length)];
            db.prepare("UPDATE games SET winningNumber = ?, isManuallyClosed = 1, drawStatus = 'SETTLED' WHERE id = ?").run(chosen.number, gameId);
            settlement = settleGamePayoutsInternal(gameId, triggeredBy);
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'FINAL',
                winningNumber: chosen.number,
                generationMode: 'AUTO_CSPRNG_SOLVENCY',
                drawSeed,
                betsDigest,
                participatingBetsCount: budget.gameBets.length,
                totalCollection: settlement?.totalCollection || 0,
                dealerCommission: settlement?.dealerCommission ?? budget.dealerCommission,
                netCollection: settlement?.netCollection ?? budget.netCollection,
                commissionAmount: settlement?.commissionAmount || 0,
                winnerPoolAmount: settlement?.winnerPoolAmount || 0,
                totalPaidOut: settlement?.totalPaidOut || 0,
                unclaimedRetained: settlement?.unclaimedRetained || 0,
                winnersCount: settlement?.winnersCount || 0,
                secondWalletBalance: budget.secondWalletBalance,
                availablePayoutPool: budget.availablePayoutPool,
                solventCandidatesCount: solventPoolSize,
                maxEligibleClients: poolMaxClients,
                eligibleCandidatesCount: candidatePool.length,
                totalCandidatesCount: solvency.totalCandidatesCount,
                candidateDigest: solvency.candidateDigest,
                selectedRequiredPayout: chosen.requiredPayout,
                policyOutcome: 'SETTLED',
                settlementId: settlement?.id || null
            });

            if (isAKWaiting) {
                const freshAkGame = db.prepare("SELECT * FROM games WHERE id = ?").get(akGame.id);
                resolveCombinedAK(freshAkGame, freshAkGame.winningNumber.slice(0, 1), chosen.number, `AK_OPEN(${freshAkGame.winningNumber.slice(0, 1)})+AKC(${drawSeed})`);
            }
        } else {
            const solvency = evaluateCandidatesSolvency(game.name, budget.gameBets, allUsers, budget.availablePayoutPool, ALL_TWO_DIGIT_NUMBERS);

            if (solvency.eligibleCandidatesCount === 0) {
                settlement = refundGameNoResultInternal({
                    game,
                    gameBets: budget.gameBets,
                    allUsers,
                    adminRow: budget.adminRow,
                    triggeredBy,
                    totalCollection: budget.totalCollection,
                    dealerCommission: budget.dealerCommission,
                    netCollection: budget.netCollection
                });
                audit = recordDrawAudit({
                    game,
                    cycleKey,
                    drawStage: 'NO_RESULT_REFUND',
                    winningNumber: 'REFUNDED',
                    generationMode: 'SOLVENCY_NO_RESULT_REFUND',
                    drawSeed,
                    betsDigest,
                    participatingBetsCount: budget.gameBets.length,
                    totalCollection: budget.totalCollection,
                    dealerCommission: budget.dealerCommission,
                    netCollection: budget.netCollection,
                    commissionAmount: 0,
                    winnerPoolAmount: 0,
                    totalPaidOut: 0,
                    unclaimedRetained: 0,
                    winnersCount: 0,
                    secondWalletBalance: budget.secondWalletBalance,
                    availablePayoutPool: budget.availablePayoutPool,
                    solventCandidatesCount: 0,
                    maxEligibleClients: 0,
                    eligibleCandidatesCount: 0,
                    totalCandidatesCount: solvency.totalCandidatesCount,
                    candidateDigest: solvency.candidateDigest,
                    selectedRequiredPayout: 0,
                    policyOutcome: 'NO_RESULT_REFUNDED',
                    settlementId: settlement?.id || null
                });
                finalGame = findAccountById(gameId, 'games');
                return;
            }

            const chosen = solvency.eligibleCandidates[crypto.randomInt(0, solvency.eligibleCandidates.length)];
            db.prepare("UPDATE games SET winningNumber = ?, isManuallyClosed = 1, drawStatus = 'SETTLED' WHERE id = ?").run(chosen.number, gameId);
            settlement = settleGamePayoutsInternal(gameId, triggeredBy);
            audit = recordDrawAudit({
                game,
                cycleKey,
                drawStage: 'FINAL',
                winningNumber: chosen.number,
                generationMode: 'AUTO_CSPRNG_SOLVENCY',
                drawSeed,
                betsDigest,
                participatingBetsCount: budget.gameBets.length,
                totalCollection: settlement?.totalCollection || 0,
                dealerCommission: settlement?.dealerCommission ?? budget.dealerCommission,
                netCollection: settlement?.netCollection ?? budget.netCollection,
                commissionAmount: settlement?.commissionAmount || 0,
                winnerPoolAmount: settlement?.winnerPoolAmount || 0,
                totalPaidOut: settlement?.totalPaidOut || 0,
                unclaimedRetained: settlement?.unclaimedRetained || 0,
                winnersCount: settlement?.winnersCount || 0,
                secondWalletBalance: budget.secondWalletBalance,
                availablePayoutPool: budget.availablePayoutPool,
                solventCandidatesCount: solvency.solventCandidatesCount,
                maxEligibleClients: solvency.maxEligibleClients,
                eligibleCandidatesCount: solvency.eligibleCandidatesCount,
                totalCandidatesCount: solvency.totalCandidatesCount,
                candidateDigest: solvency.candidateDigest,
                selectedRequiredPayout: chosen.requiredPayout,
                policyOutcome: 'SETTLED',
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
    // Sort by actual market-cycle draw time (16:00 PKT -> 15:59 PKT next day) so AK (21:55) always precedes AKC (00:55)
    const games = db.prepare('SELECT * FROM games').all().sort((a, b) => {
        const ta = getGameCycle(a.drawTime).drawClosePKT.getTime();
        const tb = getGameCycle(b.drawTime).drawClosePKT.getTime();
        return ta - tb;
    });

    for (const game of games) {
        if (game.payoutsApproved || game.drawStatus === 'NO_RESULT_REFUNDED') continue;
        if (isGameEffectiveOpen(game)) continue;
        if (game.winningNumber && !game.winningNumber.endsWith('_')) continue;
        if (game.winningNumber && game.winningNumber.endsWith('_')) {
            const freshAkc = db.prepare("SELECT * FROM games WHERE name = 'AKC'").get();
            const akcReady = freshAkc && ((freshAkc.winningNumber && /^\d$/.test(freshAkc.winningNumber)) || freshAkc.drawStatus === 'NO_RESULT_REFUNDED');
            if (!akcReady) {
                continue;
            }
        }
        try {
            const res = executeAutomatedDrawForGame(game.id, 'AUTO_SCHEDULER');
            if (res) {
                results.push(res);
                console.log(`[AUTO-DRAW] ${game.name} outcome=${res.audit?.policyOutcome || 'SETTLED'} #${res.game?.winningNumber || 'REFUNDED'} | Proof: ${res.audit?.proofHash?.slice(0, 12)}...`);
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
               participatingBetsCount, totalCollection, dealerCommission, netCollection, commissionAmount, winnerPoolAmount, totalPaidOut, unclaimedRetained,
               winnersCount, secondWalletBalance, availablePayoutPool, eligibleCandidatesCount, totalCandidatesCount,
               candidateDigest, selectedRequiredPayout, policyOutcome, settlementId, generatedAt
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
        candidateDigest: audit.candidateDigest || null,
        availablePayoutPool: audit.availablePayoutPool || 0,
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
        if (!game || game.drawStatus === 'NO_RESULT_REFUNDED' || !game.winningNumber || (game.name === 'AK' && game.winningNumber.endsWith('_'))) {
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

const buildSettledRowMetrics = (settlement) => {
    const totalStake = Math.round((Number(settlement.totalCollection) || 0) * 100) / 100;
    const dealerCommission = Math.round((Number(settlement.dealerCommission) || 0) * 100) / 100;
    const netCollection = Number(settlement.netCollection) > 0 || dealerCommission > 0
        ? Math.max(0, Math.round((totalStake - dealerCommission) * 100) / 100)
        : totalStake;
    const isRefunded = settlement.status === 'NO_RESULT_REFUNDED';
    if (isRefunded) {
        return {
            gameName: settlement.gameName,
            winningNumber: 'REFUNDED',
            status: 'NO_RESULT_REFUNDED',
            isSettled: true,
            totalStake,
            dealerCommission,
            netCollection,
            winnerPoolAmount: 0,
            totalPayouts: 0,
            savedToSecret: 0,
            unclaimedWinnerPool: 0,
            carryoverUsed: 0,
            refundedAmount: Math.round((Number(settlement.refundedAmount) || totalStake) * 100) / 100,
            totalDealerProfit: dealerCommission,
            totalCommissions: 0,
            projectedCommission: 0,
            projectedWinnerPool: 0,
            winnersCount: 0,
            netProfit: 0,
            netRetained: 0
        };
    }
    const totalCommissions = Math.round((Number(settlement.commissionAmount) || 0) * 100) / 100;
    const rawWinnerPool = Number(settlement.winnerPoolAmount);
    const winnerPoolAmount = Number.isFinite(rawWinnerPool) && (rawWinnerPool > 0 || netCollection === 0)
        ? Math.round(rawWinnerPool * 100) / 100
        : Math.max(0, Math.round((netCollection - totalCommissions) * 100) / 100);
    const totalPayouts = Math.round((Number(settlement.totalPaidOut) || 0) * 100) / 100;
    const unclaimedWinnerPool = Math.max(0, Math.round((winnerPoolAmount - totalPayouts) * 100) / 100);
    const carryoverUsed = Math.max(0, Math.round((totalPayouts - winnerPoolAmount) * 100) / 100);
    const netRetained = Math.round((totalCommissions + unclaimedWinnerPool) * 100) / 100;

    return {
        gameName: settlement.gameName,
        winningNumber: settlement.winningNumber,
        status: settlement.status || 'SETTLED',
        isSettled: true,
        totalStake,
        dealerCommission,
        netCollection,
        winnerPoolAmount,
        totalPayouts,
        savedToSecret: unclaimedWinnerPool,
        unclaimedWinnerPool,
        carryoverUsed,
        refundedAmount: 0,
        totalDealerProfit: dealerCommission,
        totalCommissions,
        projectedCommission: totalCommissions,
        projectedWinnerPool: winnerPoolAmount,
        winnersCount: Number(settlement.winnersCount) || 0,
        netProfit: netRetained,
        netRetained
    };
};

const aggregateSettlementPoolTotals = (settlementRows) => {
    const settled = (settlementRows || []).filter(s => (s.status || 'SETTLED') === 'SETTLED');
    const refunded = (settlementRows || []).filter(s => s.status === 'NO_RESULT_REFUNDED');
    const totalCollected = Math.round((settlementRows || []).reduce((sum, s) => sum + (Number(s.totalCollection) || 0), 0) * 100) / 100;
    const totalDealerCommission = Math.round((settlementRows || []).reduce((sum, s) => sum + (Number(s.dealerCommission) || 0), 0) * 100) / 100;
    const totalNetCollection = Math.round((settlementRows || []).reduce((sum, s) => {
        const sTotal = Number(s.totalCollection) || 0;
        const sDealer = Number(s.dealerCommission) || 0;
        const sNet = Number(s.netCollection) > 0 || sDealer > 0 ? Math.max(0, Math.round((sTotal - sDealer) * 100) / 100) : sTotal;
        return sum + sNet;
    }, 0) * 100) / 100;
    const totalCommission = Math.round(settled.reduce((sum, s) => sum + (Number(s.commissionAmount) || 0), 0) * 100) / 100;
    const totalWinnerPool = Math.round(settled.reduce((sum, s) => {
        const sTotal = Number(s.totalCollection) || 0;
        const sDealer = Number(s.dealerCommission) || 0;
        const sNet = Number(s.netCollection) > 0 || sDealer > 0 ? Math.max(0, Math.round((sTotal - sDealer) * 100) / 100) : sTotal;
        const sComm = Number(s.commissionAmount) || 0;
        const wp = Number(s.winnerPoolAmount) > 0 || sNet === 0 ? (Number(s.winnerPoolAmount) || 0) : Math.max(0, Math.round((sNet - sComm) * 100) / 100);
        return sum + wp;
    }, 0) * 100) / 100;
    const totalPaidOut = Math.round(settled.reduce((sum, s) => sum + (Number(s.totalPaidOut) || 0), 0) * 100) / 100;
    const totalCarryoverUsed = Math.round(settled.reduce((sum, s) => {
        const sTotal = Number(s.totalCollection) || 0;
        const sDealer = Number(s.dealerCommission) || 0;
        const sNet = Number(s.netCollection) > 0 || sDealer > 0 ? Math.max(0, Math.round((sTotal - sDealer) * 100) / 100) : sTotal;
        const sComm = Number(s.commissionAmount) || 0;
        const wp = Number(s.winnerPoolAmount) > 0 || sNet === 0 ? (Number(s.winnerPoolAmount) || 0) : Math.max(0, Math.round((sNet - sComm) * 100) / 100);
        const paid = Number(s.totalPaidOut) || 0;
        return sum + Math.max(0, Math.round((paid - wp) * 100) / 100);
    }, 0) * 100) / 100;
    // Actual Unclaimed Winner Pool = Winner Pool (90% of Net Collection) - Total Paid Out.
    // Subtracting aggregate payouts ensures carryover paid out from earlier games is never double-counted.
    const totalUnclaimedRetained = Math.max(0, Math.round((totalWinnerPool - totalPaidOut) * 100) / 100);
    const netRetained = Math.round((totalCommission + totalUnclaimedRetained) * 100) / 100;
    const totalRefunded = Math.round(refunded.reduce((sum, s) => sum + (Number(s.refundedAmount) || Number(s.totalCollection) || 0), 0) * 100) / 100;

    return {
        totalCollected,
        totalDealerCommission,
        totalNetCollection,
        totalCommission,
        totalWinnerPool,
        totalPaidOut,
        totalUnclaimedRetained,
        totalUnclaimedPool: totalUnclaimedRetained,
        totalCarryoverUsed,
        netRetained,
        netProfit: netRetained,
        totalRefunded,
        settledGamesCount: (settlementRows || []).length
    };
};

const getFinancialSummary = (filter = {}) => {
    if (!db) return null;
    const range = resolveDateFilter(filter);
    const { activeCycleKey } = getActiveCycleWindow();
    const adminRow = db.prepare("SELECT secondWallet, secretWallet, commissionWallet, wallet FROM admins WHERE LOWER(id) = 'guru'").get();
    const mainWalletBalance = Math.round((Number(adminRow?.wallet) || 0) * 100) / 100;
    const secondWallet = Math.round((Number(adminRow?.secondWallet ?? adminRow?.secretWallet) || 0) * 100) / 100;
    const commissionWallet = Math.round((Number(adminRow?.commissionWallet) || 0) * 100) / 100;
    const reserved = getReservedUnsettledPool();
    const transferableBalance = Math.max(0, Math.round((secondWallet - reserved) * 100) / 100);
    const gameWalletTransferRow = range.isArchiveQuery
        ? db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM second_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ? AND timestamp <= ?").get(range.startIso, range.endIso)
        : db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM second_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ?").get(range.startIso);
    const commWalletTransferRow = range.isArchiveQuery
        ? db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM commission_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ? AND timestamp <= ?").get(range.startIso, range.endIso)
        : db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM commission_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ?").get(range.startIso);
    const totalGameWalletTransferred = Math.round((Number(gameWalletTransferRow?.total) || 0) * 100) / 100;
    const totalCommissionTransferred = Math.round((Number(commWalletTransferRow?.total) || 0) * 100) / 100;

    let summary = [];
    let settlementRowsForTotals = [];
    let totalBetsCount = 0;
    let totalPlayedAmount = 0;
    let totalDealerCommissions = 0;
    let totalUserCommissions = 0;

    if (range.isArchiveQuery) {
        const archivedSettlements = db.prepare(
            'SELECT * FROM game_settlements WHERE settledAt >= ? AND settledAt <= ? ORDER BY settledAt DESC'
        ).all(range.startIso, range.endIso);
        const archivedBets = db.prepare(
            'SELECT b.*, g.name as gameName FROM bets b LEFT JOIN games g ON g.id = b.gameId WHERE b.timestamp >= ? AND b.timestamp <= ?'
        ).all(range.startIso, range.endIso);
        totalBetsCount = archivedBets.length;
        totalPlayedAmount = Math.round(archivedBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
        totalDealerCommissions = Math.round(archivedBets.reduce((s, b) => s + (Number(b.dealerCommission) || 0), 0) * 100) / 100;
        totalUserCommissions = Math.round(archivedBets.reduce((s, b) => s + (Number(b.userCommission) || 0), 0) * 100) / 100;

        settlementRowsForTotals = archivedSettlements;
        const settledGameIds = new Set(archivedSettlements.map(s => s.gameId));
        const settledGameCycleKeys = new Set(archivedSettlements.filter(s => s.cycleKey).map(s => `${s.gameId}|${s.cycleKey}`));
        summary = archivedSettlements.map(buildSettledRowMetrics);

        // Also reflect any unsettled played bets in the archived window without inflating realized profit/unclaimed
        const pendingArchiveByGame = new Map();
        archivedBets.forEach(b => {
            if (b.cycleKey ? settledGameCycleKeys.has(`${b.gameId}|${b.cycleKey}`) : settledGameIds.has(b.gameId)) return;
            const prev = pendingArchiveByGame.get(b.gameId) || { gameName: b.gameName || b.gameId, totalStake: 0, dealerCommission: 0 };
            prev.totalStake = Math.round((prev.totalStake + (Number(b.totalAmount) || 0)) * 100) / 100;
            prev.dealerCommission = Math.round((prev.dealerCommission + (Number(b.dealerCommission) || 0)) * 100) / 100;
            pendingArchiveByGame.set(b.gameId, prev);
        });
        pendingArchiveByGame.forEach(entry => {
            const netColl = Math.max(0, Math.round((entry.totalStake - entry.dealerCommission) * 100) / 100);
            const projCommission = Math.round(netColl * 0.10 * 100) / 100;
            const projWinnerPool = Math.round((netColl - projCommission) * 100) / 100;
            summary.push({
                gameName: entry.gameName,
                winningNumber: 'PENDING',
                status: 'PENDING',
                isSettled: false,
                totalStake: entry.totalStake,
                dealerCommission: entry.dealerCommission,
                netCollection: netColl,
                winnerPoolAmount: 0,
                totalPayouts: 0,
                savedToSecret: 0,
                unclaimedWinnerPool: 0,
                carryoverUsed: 0,
                refundedAmount: 0,
                totalDealerProfit: entry.dealerCommission,
                totalCommissions: 0,
                projectedCommission: projCommission,
                projectedWinnerPool: projWinnerPool,
                winnersCount: 0,
                netProfit: 0,
                netRetained: 0
            });
        });
    } else {
        const allGames = db.prepare('SELECT * FROM games').all();
        const currentBets = db.prepare('SELECT * FROM bets WHERE cycleKey = ?').all(activeCycleKey).map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
        totalBetsCount = currentBets.length;
        totalPlayedAmount = Math.round(currentBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
        totalDealerCommissions = Math.round(currentBets.reduce((s, b) => s + (Number(b.dealerCommission) || 0), 0) * 100) / 100;
        totalUserCommissions = Math.round(currentBets.reduce((s, b) => s + (Number(b.userCommission) || 0), 0) * 100) / 100;

        const gamesWithBets = new Set(currentBets.map(b => b.gameId));
        const activeOrSettledGames = allGames.filter(g =>
            g.winningNumber !== null ||
            g.drawStatus === 'NO_RESULT_REFUNDED' ||
            gamesWithBets.has(g.id)
        );

        const settlementsByGame = new Map(
            db.prepare('SELECT * FROM game_settlements WHERE cycleKey = ?').all(activeCycleKey).map(s => [s.gameId, s])
        );

        summary = activeOrSettledGames.map(game => {
            const settlement = settlementsByGame.get(game.id);
            if (settlement) {
                settlementRowsForTotals.push(settlement);
                return buildSettledRowMetrics(settlement);
            }

            const gameBets = currentBets.filter(b => b.gameId === game.id);
            const totalStake = Math.round(gameBets.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0) * 100) / 100;
            const dComm = Math.round(gameBets.reduce((s, b) => s + (Number(b.dealerCommission) || 0), 0) * 100) / 100;
            const netColl = Math.max(0, Math.round((totalStake - dComm) * 100) / 100);
            const projCommission = Math.round(netColl * 0.10 * 100) / 100;
            const projWinnerPool = Math.round((netColl - projCommission) * 100) / 100;
            return {
                gameName: game.name,
                winningNumber: game.winningNumber || 'PENDING',
                status: game.drawStatus || 'PENDING',
                isSettled: false,
                totalStake,
                dealerCommission: dComm,
                netCollection: netColl,
                winnerPoolAmount: 0,
                totalPayouts: 0,
                savedToSecret: 0,
                unclaimedWinnerPool: 0,
                carryoverUsed: 0,
                refundedAmount: 0,
                totalDealerProfit: dComm,
                totalCommissions: 0,
                projectedCommission: projCommission,
                projectedWinnerPool: projWinnerPool,
                winnersCount: 0,
                netProfit: 0,
                netRetained: 0
            };
        });
    }

    const settlementAgg = aggregateSettlementPoolTotals(settlementRowsForTotals);
    const totalStake = Math.round(summary.reduce((sum, g) => sum + (Number(g.totalStake) || 0), 0) * 100) / 100;
    const totalDealerProfit = Math.round(summary.reduce((sum, g) => sum + (Number(g.dealerCommission) || 0), 0) * 100) / 100;
    const totalNetCollection = Math.round(summary.reduce((sum, g) => sum + (Number(g.netCollection) || 0), 0) * 100) / 100;
    const totalProjectedCommission = Math.round(summary.reduce((sum, g) => sum + (g.isSettled ? 0 : (Number(g.projectedCommission) || 0)), 0) * 100) / 100;
    const totalProjectedWinnerPool = Math.round(summary.reduce((sum, g) => sum + (g.isSettled ? 0 : (Number(g.projectedWinnerPool) || 0)), 0) * 100) / 100;

    const totals = {
        totalStake: Math.max(totalStake, totalPlayedAmount),
        totalPlayedAmount,
        totalPayouts: settlementAgg.totalPaidOut,
        totalWinnerPool: settlementAgg.totalWinnerPool,
        totalSavedToSecret: settlementAgg.totalUnclaimedRetained,
        totalUnclaimedPool: settlementAgg.totalUnclaimedRetained,
        totalCarryoverUsed: settlementAgg.totalCarryoverUsed,
        totalRefunded: settlementAgg.totalRefunded,
        totalDealerProfit,
        totalDealerCommissions: Math.max(totalDealerProfit, totalDealerCommissions),
        totalNetCollection,
        totalCommissions: settlementAgg.totalCommission,
        totalProjectedCommission,
        totalProjectedWinnerPool,
        totalUserCommissions,
        netProfit: settlementAgg.netRetained,
        netRetained: settlementAgg.netRetained,
        settledGamesCount: settlementAgg.settledGamesCount,
        mainWalletBalance,
        secondWallet,
        gameCollectionWallet: secondWallet,
        commissionWallet,
        secretWallet: secondWallet,
        reservedUnsettledPool: reserved,
        transferableBalance,
        totalGameWalletTransferred,
        totalCommissionTransferred
    };

    return {
        games: summary.sort((a, b) => a.gameName.localeCompare(b.gameName)),
        totals,
        totalBets: totalBetsCount,
        filterDate: range.date || null,
        cycleKey: range.cycleKey || null
    };
};

const getSecondWalletReport = (filter = {}) => {
    if (!db) return null;
    const range = resolveDateFilter(filter);
    const { activeCycleKey } = getActiveCycleWindow();

    const adminRow = db.prepare("SELECT wallet, secondWallet, secretWallet, commissionWallet FROM admins WHERE LOWER(id) = 'guru'").get();
    const secondWalletBalance = Math.round((Number(adminRow?.secondWallet ?? adminRow?.secretWallet) || 0) * 100) / 100;
    const commissionWalletBalance = Math.round((Number(adminRow?.commissionWallet) || 0) * 100) / 100;
    const mainWalletBalance = Math.round((Number(adminRow?.wallet) || 0) * 100) / 100;
    const reservedUnsettledPool = getReservedUnsettledPool();
    const transferableBalance = Math.max(0, Math.round((secondWalletBalance - reservedUnsettledPool) * 100) / 100);

    const games = db.prepare('SELECT * FROM games ORDER BY drawTime ASC').all();
    const betStatsRows = db.prepare(`
        SELECT gameId, COUNT(*) as betsCount, COALESCE(SUM(totalAmount), 0) as totalCollection, COALESCE(SUM(dealerCommission), 0) as dealerCommission
        FROM bets
        WHERE cycleKey = ?
        GROUP BY gameId
    `).all(activeCycleKey);
    const betStatsMap = new Map(betStatsRows.map(r => [r.gameId, r]));

    const activeGameCollections = games.map(g => {
        const stats = betStatsMap.get(g.id) || { betsCount: 0, totalCollection: 0, dealerCommission: 0 };
        const totalCollection = Math.round((Number(stats.totalCollection) || 0) * 100) / 100;
        const dealerCommission = Math.round((Number(stats.dealerCommission) || 0) * 100) / 100;
        const netCollection = Math.max(0, Math.round((totalCollection - dealerCommission) * 100) / 100);
        const projectedCommission = Math.round(netCollection * 0.10 * 100) / 100;
        const projectedWinnerPool = Math.round((netCollection - projectedCommission) * 100) / 100;
        return {
            gameId: g.id,
            gameName: g.name,
            drawTime: g.drawTime,
            isMarketOpen: isGameEffectiveOpen(g),
            isManuallyClosed: !!g.isManuallyClosed,
            winningNumber: g.winningNumber,
            payoutsApproved: !!g.payoutsApproved,
            drawStatus: g.drawStatus || (g.payoutsApproved ? 'SETTLED' : 'PENDING'),
            betsCount: Number(stats.betsCount) || 0,
            totalCollection,
            dealerCommission,
            netCollection,
            projectedCommission,
            projectedWinnerPool
        };
    });

    const rawSettlements = range.isArchiveQuery
        ? db.prepare('SELECT * FROM game_settlements WHERE settledAt >= ? AND settledAt <= ? ORDER BY settledAt DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM game_settlements WHERE cycleKey = ? ORDER BY settledAt DESC').all(activeCycleKey);

    const settlements = rawSettlements.map(s => {
        const metrics = buildSettledRowMetrics(s);
        return {
            ...s,
            totalCollection: metrics.totalStake,
            dealerCommission: metrics.dealerCommission,
            netCollection: metrics.netCollection,
            commissionAmount: metrics.totalCommissions,
            winnerPoolAmount: metrics.winnerPoolAmount,
            totalPaidOut: metrics.totalPayouts,
            unclaimedRetained: metrics.unclaimedWinnerPool,
            carryoverUsed: metrics.carryoverUsed,
            refundedAmount: metrics.refundedAmount,
            netRetained: metrics.netRetained
        };
    });

    const payoutRecords = (range.isArchiveQuery
        ? db.prepare('SELECT * FROM payout_records WHERE settledAt >= ? AND settledAt <= ? ORDER BY settledAt DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM payout_records WHERE cycleKey = ? ORDER BY settledAt DESC').all(activeCycleKey)
    ).map(r => {
        let matched = [];
        try { matched = JSON.parse(r.matchedNumbers); } catch (e) {}
        return { ...r, matchedNumbers: matched };
    });

    const transactions = range.isArchiveQuery
        ? db.prepare('SELECT * FROM second_wallet_transactions WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC, rowid DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM second_wallet_transactions WHERE timestamp >= ? ORDER BY timestamp DESC, rowid DESC').all(range.startIso);

    const commissionTransactions = range.isArchiveQuery
        ? db.prepare('SELECT * FROM commission_wallet_transactions WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC, rowid DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM commission_wallet_transactions WHERE timestamp >= ? ORDER BY timestamp DESC, rowid DESC').all(range.startIso);

    const mainAdminTransactions = range.isArchiveQuery
        ? db.prepare("SELECT * FROM ledgers WHERE UPPER(accountType) = 'ADMIN' AND LOWER(accountId) = 'guru' AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC, rowid DESC").all(range.startIso, range.endIso)
        : db.prepare("SELECT * FROM ledgers WHERE UPPER(accountType) = 'ADMIN' AND LOWER(accountId) = 'guru' AND timestamp >= ? ORDER BY timestamp DESC, rowid DESC").all(range.startIso);

    const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const resolvePeriodBalances = (rowsDesc, currentLiveBal, priorQuerySql, priorParams, firstEverQuerySql, firstEverParams = []) => {
        const totalCredits = round2(rowsDesc.reduce((sum, r) => sum + (Number(r.credit) || 0), 0));
        const totalDebits = round2(rowsDesc.reduce((sum, r) => sum + (Number(r.debit) || 0), 0));
        let openingBalance;
        let closingBalance;
        if (rowsDesc.length > 0) {
            const oldest = rowsDesc[rowsDesc.length - 1];
            const newest = rowsDesc[0];
            openingBalance = round2((Number(oldest.balance) || 0) + (Number(oldest.debit) || 0) - (Number(oldest.credit) || 0));
            closingBalance = round2(Number(newest.balance) || 0);
        } else {
            const prior = db.prepare(priorQuerySql).get(...priorParams);
            if (prior && prior.balance !== undefined) {
                openingBalance = round2(prior.balance);
            } else {
                const firstEver = db.prepare(firstEverQuerySql).get(...firstEverParams);
                openingBalance = firstEver
                    ? round2((Number(firstEver.balance) || 0) + (Number(firstEver.debit) || 0) - (Number(firstEver.credit) || 0))
                    : round2(currentLiveBal);
            }
            closingBalance = openingBalance;
        }
        const expectedClosing = round2(openingBalance + totalCredits - totalDebits);
        const reconciled = Math.abs(expectedClosing - closingBalance) < 0.01;
        return { openingBalance, totalCredits, totalDebits, closingBalance, reconciled };
    };

    const swBase = resolvePeriodBalances(
        transactions,
        secondWalletBalance,
        'SELECT balance FROM second_wallet_transactions WHERE timestamp < ? ORDER BY timestamp DESC, rowid DESC LIMIT 1',
        [range.startIso],
        'SELECT balance, debit, credit FROM second_wallet_transactions ORDER BY timestamp ASC, rowid ASC LIMIT 1'
    );
    const commBase = resolvePeriodBalances(
        commissionTransactions,
        commissionWalletBalance,
        'SELECT balance FROM commission_wallet_transactions WHERE timestamp < ? ORDER BY timestamp DESC, rowid DESC LIMIT 1',
        [range.startIso],
        'SELECT balance, debit, credit FROM commission_wallet_transactions ORDER BY timestamp ASC, rowid ASC LIMIT 1'
    );
    const mainBase = resolvePeriodBalances(
        mainAdminTransactions,
        mainWalletBalance,
        "SELECT balance FROM ledgers WHERE UPPER(accountType) = 'ADMIN' AND LOWER(accountId) = 'guru' AND timestamp < ? ORDER BY timestamp DESC, rowid DESC LIMIT 1",
        [range.startIso],
        "SELECT balance, debit, credit FROM ledgers WHERE UPPER(accountType) = 'ADMIN' AND LOWER(accountId) = 'guru' ORDER BY timestamp ASC, rowid ASC LIMIT 1"
    );

    const walletLedgers = {
        gameCollection: {
            ...swBase,
            totalCollections: round2(transactions.filter(t => t.txType === 'COLLECTION').reduce((s, t) => s + (Number(t.credit) || 0), 0)),
            totalPayouts: round2(transactions.filter(t => t.txType === 'WINNER_PAYOUT').reduce((s, t) => s + (Number(t.debit) || 0), 0)),
            totalCommissionDebits: round2(transactions.filter(t => t.txType === 'COMMISSION').reduce((s, t) => s + (Number(t.debit) || 0), 0)),
            totalRefundDebits: round2(transactions.filter(t => t.txType === 'REFUND').reduce((s, t) => s + (Number(t.debit) || 0), 0)),
            totalRefundCredits: round2(transactions.filter(t => t.txType === 'REFUND').reduce((s, t) => s + (Number(t.credit) || 0), 0)),
            totalTransfersToMain: round2(transactions.filter(t => t.txType === 'TRANSFER_TO_MAIN').reduce((s, t) => s + (Number(t.debit) || 0), 0)),
            totalCarryoverUsed: round2(transactions.filter(t => t.txType === 'CARRYOVER_USED').reduce((s, t) => s + (Number(t.grossAmount) || 0), 0)),
            totalUnclaimedInfo: round2(transactions.filter(t => t.txType === 'UNCLAIMED_RETENTION').reduce((s, t) => s + (Number(t.grossAmount) || 0), 0))
        },
        commission: {
            ...commBase,
            totalCommissionEarned: round2(commissionTransactions.filter(t => t.txType === 'COMMISSION_EARNED').reduce((s, t) => s + (Number(t.credit) || 0), 0)),
            totalTransfersToMain: round2(commissionTransactions.filter(t => t.txType === 'TRANSFER_TO_MAIN').reduce((s, t) => s + (Number(t.debit) || 0), 0))
        },
        mainAdmin: {
            ...mainBase,
            fromGameWallet: round2(mainAdminTransactions.filter(t => String(t.description || '').toLowerCase().includes('game collection wallet') || String(t.description || '').toLowerCase().includes('second wallet')).reduce((s, t) => s + (Number(t.credit) || 0), 0)),
            fromCommissionWallet: round2(mainAdminTransactions.filter(t => String(t.description || '').toLowerCase().includes('commission wallet')).reduce((s, t) => s + (Number(t.credit) || 0), 0))
        }
    };

    const gameTransfersRange = range.isArchiveQuery
        ? db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM second_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ? AND timestamp <= ?").get(range.startIso, range.endIso)
        : db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM second_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ?").get(range.startIso);

    const commTransfersRange = range.isArchiveQuery
        ? db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM commission_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ? AND timestamp <= ?").get(range.startIso, range.endIso)
        : db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM commission_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN' AND timestamp >= ?").get(range.startIso);

    const allTimeGameTransferred = db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM second_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN'").get();
    const allTimeCommTransferred = db.prepare("SELECT COALESCE(SUM(debit), 0) as total FROM commission_wallet_transactions WHERE txType = 'TRANSFER_TO_MAIN'").get();

    const drawAudits = range.isArchiveQuery
        ? db.prepare('SELECT * FROM draw_audits WHERE generatedAt >= ? AND generatedAt <= ? ORDER BY generatedAt DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM draw_audits WHERE cycleKey = ? ORDER BY generatedAt DESC').all(activeCycleKey);

    const periodAgg = aggregateSettlementPoolTotals(settlements);
    const totals = {
        ...periodAgg,
        totalGameWalletTransferred: Math.round((Number(gameTransfersRange?.total) || 0) * 100) / 100,
        totalCommissionTransferred: Math.round((Number(commTransfersRange?.total) || 0) * 100) / 100,
        payoutRecordsCount: payoutRecords.length
    };

    const allSettlements = db.prepare('SELECT * FROM game_settlements').all();
    const allTimeAgg = aggregateSettlementPoolTotals(allSettlements);

    return {
        secondWalletBalance,
        gameCollectionWalletBalance: secondWalletBalance,
        commissionWalletBalance,
        mainWalletBalance,
        reservedUnsettledPool,
        transferableBalance,
        carryoverPool: transferableBalance,
        filterDate: range.date || null,
        cycleKey: range.cycleKey || null,
        totals,
        allTimeTotals: {
            ...allTimeAgg,
            totalGameWalletTransferred: Math.round((Number(allTimeGameTransferred?.total) || 0) * 100) / 100,
            totalCommissionTransferred: Math.round((Number(allTimeCommTransferred?.total) || 0) * 100) / 100
        },
        walletLedgers,
        activeGameCollections,
        settlements,
        payoutRecords,
        transactions,
        commissionTransactions,
        drawAudits
    };
};

const sanitizeNumber = (val, fallback = 0) => {
    const num = Number(val);
    return Number.isFinite(num) ? num : fallback;
};

const createDealer = (d) => {
    if (!d || typeof d.id !== 'string' || !d.id.trim()) throw { status: 400, message: 'Dealer Login ID is required.' };
    if (typeof d.name !== 'string' || !d.name.trim()) throw { status: 400, message: 'Dealer display name is required.' };
    if (typeof d.password !== 'string' || !d.password.trim()) throw { status: 400, message: 'Dealer password is required.' };
    const cleanId = d.id.trim();
    const initialWallet = Math.round(sanitizeNumber(d.wallet, 0) * 100) / 100;
    const commRate = sanitizeNumber(d.commissionRate, 10);
    if (initialWallet < 0) throw { status: 400, message: 'Initial wallet balance cannot be negative.' };
    if (commRate < 0 || commRate > 100) throw { status: 400, message: 'Commission rate must be between 0% and 100%.' };

    const existing = findAccountForLogin(cleanId);
    if (existing.account) throw { status: 400, message: `Login ID "${cleanId}" is already active.` };

    const prizeRates = {
        oneDigitOpen: sanitizeNumber(d.prizeRates?.oneDigitOpen, 90),
        oneDigitClose: sanitizeNumber(d.prizeRates?.oneDigitClose, 90),
        twoDigit: sanitizeNumber(d.prizeRates?.twoDigit, 900)
    };

    runInTransaction(() => {
        db.prepare('INSERT INTO dealers (id, name, password, area, contact, wallet, commissionRate, isRestricted, prizeRates, avatarUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
            cleanId,
            d.name.trim(),
            d.password,
            d.area || '',
            d.contact || '',
            0,
            commRate,
            0,
            JSON.stringify(prizeRates),
            d.avatarUrl || ''
        );
        if (initialWallet > 0) {
            addLedgerEntry(cleanId, 'DEALER', 'Initialization Liquidity', 0, initialWallet);
        }
    });
    return findAccountById(cleanId, 'dealers');
};

const updateDealer = (d, originalId) => {
    const existing = db.prepare('SELECT * FROM dealers WHERE LOWER(id) = LOWER(?)').get(originalId);
    if (!existing) throw { status: 404, message: 'Dealer node not found.' };
    const nextId = typeof d?.id === 'string' && d.id.trim() ? d.id.trim() : existing.id;
    if (nextId.toLowerCase() !== existing.id.toLowerCase()) {
        if (findAccountForLogin(nextId).account) throw { status: 400, message: `New ID "${nextId}" already in use.` };
        const hasRefs = db.prepare('SELECT 1 FROM users WHERE LOWER(dealerId) = LOWER(?) LIMIT 1').get(existing.id)
            || db.prepare('SELECT 1 FROM bets WHERE LOWER(dealerId) = LOWER(?) LIMIT 1').get(existing.id);
        if (hasRefs) throw { status: 400, message: 'Cannot change Dealer ID while users or bets are linked to it.' };
    }
    const existingRates = typeof existing.prizeRates === 'string' ? JSON.parse(existing.prizeRates) : (existing.prizeRates || {});
    const prizeRates = {
        oneDigitOpen: sanitizeNumber(d?.prizeRates?.oneDigitOpen, existingRates.oneDigitOpen ?? 90),
        oneDigitClose: sanitizeNumber(d?.prizeRates?.oneDigitClose, existingRates.oneDigitClose ?? 90),
        twoDigit: sanitizeNumber(d?.prizeRates?.twoDigit, existingRates.twoDigit ?? 900)
    };
    const commRate = sanitizeNumber(d?.commissionRate, existing.commissionRate);
    if (commRate < 0 || commRate > 100) throw { status: 400, message: 'Commission rate must be between 0% and 100%.' };
    const highestUser = db.prepare(
        'SELECT id, name, commissionRate FROM users WHERE LOWER(dealerId) = LOWER(?) AND commissionRate > ? ORDER BY commissionRate DESC LIMIT 1'
    ).get(existing.id, commRate);
    if (highestUser) {
        throw {
            status: 400,
            message: `Cannot lower dealer commission to ${commRate}% while member "${highestUser.name}" (${highestUser.id}) has ${highestUser.commissionRate}%. Lower the user's commission first.`
        };
    }
    const nextName = typeof d?.name === 'string' && d.name.trim() ? d.name.trim() : existing.name;

    runInTransaction(() => {
        db.prepare('UPDATE dealers SET id = ?, name = ?, password = ?, area = ?, contact = ?, commissionRate = ?, prizeRates = ?, avatarUrl = ? WHERE id = ?').run(
            nextId,
            nextName,
            d?.password || existing.password,
            d?.area ?? existing.area ?? '',
            d?.contact ?? existing.contact ?? '',
            commRate,
            JSON.stringify(prizeRates),
            d?.avatarUrl ?? existing.avatarUrl ?? '',
            existing.id
        );
        if (nextId !== existing.id) {
            db.prepare('UPDATE ledgers SET accountId = ? WHERE LOWER(accountId) = LOWER(?) AND accountType = ?').run(nextId, existing.id, 'DEALER');
        }
    });
    return findAccountById(nextId, 'dealers');
};

const hydrateAccountRow = (row, table, ledgerEntries = []) => {
    const defaultPrizeRates = { oneDigitOpen: 90, oneDigitClose: 90, twoDigit: 900 };
    const defaultBetLimits = { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 };
    const acc = { ...row };
    acc.ledger = ledgerEntries;
    if (acc.prizeRates && typeof acc.prizeRates === 'string') {
        try { acc.prizeRates = JSON.parse(acc.prizeRates); } catch (e) { acc.prizeRates = defaultPrizeRates; }
    } else if (!acc.prizeRates && table !== 'games') {
        acc.prizeRates = defaultPrizeRates;
    }
    if (acc.betLimits && typeof acc.betLimits === 'string') {
        try { acc.betLimits = JSON.parse(acc.betLimits); } catch (e) { acc.betLimits = defaultBetLimits; }
    } else if (!acc.betLimits && table === 'users') {
        acc.betLimits = defaultBetLimits;
    }
    if ('isRestricted' in acc) acc.isRestricted = !!acc.isRestricted;
    return acc;
};

const findUsersByDealerId = (id, options = {}) => {
    if (!db) return [];
    const includeLedger = options.includeLedger !== false;
    const rows = db.prepare('SELECT * FROM users WHERE LOWER(dealerId) = LOWER(?)').all(id);
    if (rows.length === 0) return [];
    let ledgerMap = null;
    if (includeLedger) {
        const { cycleStartISO } = getActiveCycleWindow();
        const userIds = rows.map(r => String(r.id).toLowerCase());
        const placeholders = userIds.map(() => '?').join(',');
        const entries = db.prepare(
            `SELECT * FROM ledgers WHERE UPPER(accountType) = 'USER' AND LOWER(accountId) IN (${placeholders}) AND timestamp >= ? ORDER BY timestamp ASC, rowid ASC`
        ).all(...userIds, cycleStartISO);
        ledgerMap = new Map();
        entries.forEach(entry => {
            const key = String(entry.accountId || '').toLowerCase();
            if (!ledgerMap.has(key)) ledgerMap.set(key, []);
            ledgerMap.get(key).push(entry);
        });
    }
    return rows.map(r => hydrateAccountRow(r, 'users', ledgerMap?.get(String(r.id).toLowerCase()) || []));
};

const parsePagination = (rawPage, rawPageSize, defaultSize = 10, maxSize = 100) => {
    const pageSize = Math.max(1, Math.min(maxSize, parseInt(rawPageSize, 10) || defaultSize));
    const page = Math.max(1, parseInt(rawPage, 10) || 1);
    return { page, pageSize };
};

const buildOrderClause = (sortKey, sortDir, allowedColumns, defaultCol = 'name ASC') => {
    const col = allowedColumns[sortKey];
    if (!col) return defaultCol;
    const dir = String(sortDir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    return `${col} ${dir}`;
};

const queryAdminDealers = ({ search = '', status = 'ALL', sortKey = 'name', sortDir = 'asc', page = 1, pageSize = 10 } = {}) => {
    if (!db) return { items: [], total: 0, page: 1, pageSize: 10, totalPages: 1 };
    const { page: p, pageSize: ps } = parsePagination(page, pageSize, 10, 100);
    const cond = [];
    const params = [];
    const q = String(search || '').trim().toLowerCase();
    if (q) {
        const like = `%${q}%`;
        cond.push('(LOWER(id) LIKE ? OR LOWER(name) LIKE ? OR LOWER(area) LIKE ?)');
        params.push(like, like, like);
    }
    const st = String(status || 'ALL').toUpperCase();
    if (st === 'ACTIVE') cond.push('COALESCE(isRestricted, 0) = 0');
    else if (st === 'RESTRICTED') cond.push('COALESCE(isRestricted, 0) = 1');

    const whereClause = cond.length > 0 ? `WHERE ${cond.join(' AND ')}` : '';
    const total = Number(db.prepare(`SELECT COUNT(*) as c FROM dealers ${whereClause}`).get(...params)?.c) || 0;
    const totalPages = Math.max(1, Math.ceil(total / ps));
    const safePage = Math.min(p, totalPages);
    const offset = (safePage - 1) * ps;

    const orderBy = buildOrderClause(sortKey, sortDir, {
        name: 'LOWER(name)',
        id: 'LOWER(id)',
        wallet: 'wallet',
        comm: 'commissionRate'
    }, 'LOWER(name) ASC');

    const rows = db.prepare(`SELECT * FROM dealers ${whereClause} ORDER BY ${orderBy}, rowid ASC LIMIT ? OFFSET ?`).all(...params, ps, offset);
    return {
        items: rows.map(r => hydrateAccountRow(r, 'dealers', [])),
        total,
        page: safePage,
        pageSize: ps,
        totalPages
    };
};

const queryAdminUsers = ({ search = '', dealerId = 'ALL', status = 'ALL', sortKey = 'name', sortDir = 'asc', page = 1, pageSize = 10 } = {}) => {
    if (!db) return { items: [], total: 0, page: 1, pageSize: 10, totalPages: 1 };
    const { page: p, pageSize: ps } = parsePagination(page, pageSize, 10, 100);
    const cond = [];
    const params = [];
    const dFilter = String(dealerId || 'ALL').trim();
    if (dFilter && dFilter.toUpperCase() !== 'ALL') {
        cond.push('LOWER(dealerId) = LOWER(?)');
        params.push(dFilter);
    }
    const q = String(search || '').trim().toLowerCase();
    if (q) {
        const like = `%${q}%`;
        cond.push('(LOWER(id) LIKE ? OR LOWER(name) LIKE ? OR LOWER(dealerId) LIKE ? OR LOWER(area) LIKE ? OR LOWER(contact) LIKE ?)');
        params.push(like, like, like, like, like);
    }
    const st = String(status || 'ALL').toUpperCase();
    if (st === 'ACTIVE') cond.push('COALESCE(isRestricted, 0) = 0');
    else if (st === 'RESTRICTED') cond.push('COALESCE(isRestricted, 0) = 1');

    const whereClause = cond.length > 0 ? `WHERE ${cond.join(' AND ')}` : '';
    const total = Number(db.prepare(`SELECT COUNT(*) as c FROM users ${whereClause}`).get(...params)?.c) || 0;
    const totalPages = Math.max(1, Math.ceil(total / ps));
    const safePage = Math.min(p, totalPages);
    const offset = (safePage - 1) * ps;

    const orderBy = buildOrderClause(sortKey, sortDir, {
        name: 'LOWER(name)',
        wallet: 'wallet',
        comm: 'commissionRate',
        dealer: 'LOWER(dealerId)',
        twoDigit: "CAST(COALESCE(json_extract(prizeRates, '$.twoDigit'), 900) AS REAL)"
    }, 'LOWER(name) ASC');

    const rows = db.prepare(`SELECT * FROM users ${whereClause} ORDER BY ${orderBy}, rowid ASC LIMIT ? OFFSET ?`).all(...params, ps, offset);
    return {
        items: rows.map(r => hydrateAccountRow(r, 'users', [])),
        total,
        page: safePage,
        pageSize: ps,
        totalPages
    };
};

const queryDealerUsers = (dealerId, { search = '', status = 'ALL', sortKey = 'name', sortDir = 'asc', page = 1, pageSize = 10 } = {}) => {
    if (!db) return { items: [], total: 0, page: 1, pageSize: 10, totalPages: 1 };
    const { page: p, pageSize: ps } = parsePagination(page, pageSize, 10, 100);
    const cond = ['LOWER(dealerId) = LOWER(?)'];
    const params = [dealerId];
    const q = String(search || '').trim().toLowerCase();
    if (q) {
        const like = `%${q}%`;
        cond.push('(LOWER(id) LIKE ? OR LOWER(name) LIKE ? OR LOWER(area) LIKE ? OR LOWER(contact) LIKE ?)');
        params.push(like, like, like, like);
    }
    const st = String(status || 'ALL').toUpperCase();
    if (st === 'ACTIVE') cond.push('COALESCE(isRestricted, 0) = 0');
    else if (st === 'RESTRICTED') cond.push('COALESCE(isRestricted, 0) = 1');

    const whereClause = `WHERE ${cond.join(' AND ')}`;
    const total = Number(db.prepare(`SELECT COUNT(*) as c FROM users ${whereClause}`).get(...params)?.c) || 0;
    const totalPages = Math.max(1, Math.ceil(total / ps));
    const safePage = Math.min(p, totalPages);
    const offset = (safePage - 1) * ps;

    const orderBy = buildOrderClause(sortKey, sortDir, {
        name: 'LOWER(name)',
        id: 'LOWER(id)',
        wallet: 'wallet',
        comm: 'commissionRate',
        twoDigit: "CAST(COALESCE(json_extract(prizeRates, '$.twoDigit'), 900) AS REAL)"
    }, 'LOWER(name) ASC');

    const rows = db.prepare(`SELECT * FROM users ${whereClause} ORDER BY ${orderBy}, rowid ASC LIMIT ? OFFSET ?`).all(...params, ps, offset);
    return {
        items: rows.map(r => hydrateAccountRow(r, 'users', [])),
        total,
        page: safePage,
        pageSize: ps,
        totalPages
    };
};

const queryBetsPaginated = ({
    role = 'ADMIN',
    accountId = '',
    gameId = 'ALL',
    dealerId = 'ALL',
    userId = 'ALL',
    subGameType = 'ALL',
    search = '',
    date,
    fromDate,
    toDate,
    startIso,
    endIso,
    sortKey = 'date',
    sortDir = 'desc',
    page = 1,
    pageSize = 20
} = {}) => {
    if (!db) return { items: [], total: 0, page: 1, pageSize: 20, totalPages: 1, totals: { totalStake: 0, totalDealerComm: 0, totalUserComm: 0 } };
    const { page: p, pageSize: ps } = parsePagination(page, pageSize, 20, 100);
    const range = resolveDateFilter({ date, fromDate, toDate, startIso, endIso });

    const cond = [];
    const params = [];

    if (range.isArchiveQuery) {
        cond.push('b.timestamp >= ? AND b.timestamp <= ?');
        params.push(range.startIso, range.endIso);
    } else {
        cond.push('b.cycleKey = ?');
        params.push(range.cycleKey);
    }

    const upperRole = String(role || 'ADMIN').toUpperCase();
    if (upperRole === 'DEALER') {
        cond.push('LOWER(b.dealerId) = LOWER(?)');
        params.push(accountId);
    } else if (upperRole === 'USER') {
        cond.push('LOWER(b.userId) = LOWER(?)');
        params.push(accountId);
    }

    if (gameId && String(gameId).toUpperCase() !== 'ALL') {
        cond.push('b.gameId = ?');
        params.push(gameId);
    }
    if (upperRole === 'ADMIN' && dealerId && String(dealerId).toUpperCase() !== 'ALL') {
        cond.push('LOWER(b.dealerId) = LOWER(?)');
        params.push(dealerId);
    }
    if (upperRole !== 'USER' && userId && String(userId).toUpperCase() !== 'ALL') {
        cond.push('LOWER(b.userId) = LOWER(?)');
        params.push(userId);
    }
    if (subGameType && String(subGameType).toUpperCase() !== 'ALL') {
        cond.push('b.subGameType = ?');
        params.push(subGameType);
    }

    const q = String(search || '').trim().toLowerCase();
    if (q) {
        const like = `%${q}%`;
        cond.push(`(
            LOWER(b.id) LIKE ? OR
            LOWER(b.userId) LIKE ? OR
            LOWER(b.dealerId) LIKE ? OR
            LOWER(b.subGameType) LIKE ? OR
            LOWER(b.numbers) LIKE ? OR
            LOWER(COALESCE(u.name, '')) LIKE ? OR
            LOWER(COALESCE(d.name, '')) LIKE ? OR
            LOWER(COALESCE(g.name, '')) LIKE ?
        )`);
        params.push(like, like, like, like, like, like, like, like);
    }

    const whereClause = cond.length > 0 ? `WHERE ${cond.join(' AND ')}` : '';
    const fromClause = `
        FROM bets b
        LEFT JOIN users u ON LOWER(u.id) = LOWER(b.userId)
        LEFT JOIN dealers d ON LOWER(d.id) = LOWER(b.dealerId)
        LEFT JOIN games g ON g.id = b.gameId
    `;

    const aggRow = db.prepare(`
        SELECT COUNT(*) as total,
               COALESCE(SUM(b.totalAmount), 0) as totalStake,
               COALESCE(SUM(b.dealerCommission), 0) as totalDealerComm,
               COALESCE(SUM(b.userCommission), 0) as totalUserComm
        ${fromClause} ${whereClause}
    `).get(...params);

    const total = Number(aggRow?.total) || 0;
    const totalPages = Math.max(1, Math.ceil(total / ps));
    const safePage = Math.min(p, totalPages);
    const offset = (safePage - 1) * ps;

    const orderBy = buildOrderClause(sortKey, sortDir, {
        date: 'b.timestamp',
        stake: 'b.totalAmount',
        user: 'COALESCE(LOWER(u.name), LOWER(b.userId))',
        dealer: 'COALESCE(LOWER(d.name), LOWER(b.dealerId))',
        game: 'COALESCE(LOWER(g.name), LOWER(b.gameId))',
        type: 'b.subGameType'
    }, 'b.timestamp DESC');

    const rows = db.prepare(`
        SELECT b.*, u.name as userName, d.name as dealerName, g.name as gameName
        ${fromClause} ${whereClause}
        ORDER BY ${orderBy}, b.rowid DESC
        LIMIT ? OFFSET ?
    `).all(...params, ps, offset);

    const betIds = rows.map(r => r.id);
    const payoutByBetId = new Map();
    if (betIds.length > 0) {
        const ph = betIds.map(() => '?').join(',');
        db.prepare(`SELECT betId, payoutAmount FROM payout_records WHERE betId IN (${ph})`).all(...betIds)
            .forEach(pr => payoutByBetId.set(pr.betId, Number(pr.payoutAmount) || 0));
    }

    const cycleKeys = Array.from(new Set(rows.map(r => r.cycleKey).filter(Boolean)));
    const settlementByGameCycle = new Map();
    if (cycleKeys.length > 0) {
        const cph = cycleKeys.map(() => '?').join(',');
        db.prepare(`SELECT gameId, cycleKey, status, winningNumber FROM game_settlements WHERE cycleKey IN (${cph})`).all(...cycleKeys)
            .forEach(s => settlementByGameCycle.set(`${s.gameId}|${s.cycleKey}`, s));
    }

    const items = rows.map(r => {
        let parsedNums = [];
        try { parsedNums = typeof r.numbers === 'string' ? JSON.parse(r.numbers) : (r.numbers || []); } catch (e) {}
        const settlement = r.cycleKey ? settlementByGameCycle.get(`${r.gameId}|${r.cycleKey}`) : null;
        return {
            ...r,
            numbers: parsedNums,
            payout: payoutByBetId.get(r.id) || 0,
            isRefunded: settlement ? settlement.status === 'NO_RESULT_REFUNDED' : false,
            settlementStatus: settlement?.status || undefined,
            settlementWinningNumber: settlement?.winningNumber || undefined
        };
    });

    return {
        items,
        total,
        page: safePage,
        pageSize: ps,
        totalPages,
        totals: {
            totalStake: Math.round((Number(aggRow?.totalStake) || 0) * 100) / 100,
            totalDealerComm: Math.round((Number(aggRow?.totalDealerComm) || 0) * 100) / 100,
            totalUserComm: Math.round((Number(aggRow?.totalUserComm) || 0) * 100) / 100
        }
    };
};

const getNumberExposureAlerts = ({ dealerId = null, gameId = null } = {}) => {
    if (!db) {
        return {
            summary: { criticalCount: 0, warningCount: 0, totalOpenStake: 0, openMarketsCount: 0, highestExposureGame: null },
            alerts: [],
            topExposures: [],
            personalCapAlerts: []
        };
    }
    const { activeCycleKey } = getActiveCycleWindow();
    const games = db.prepare('SELECT * FROM games WHERE COALESCE(isVisible, 1) = 1').all();
    const openOrPendingGames = games.filter(g => !g.payoutsApproved && g.drawStatus !== 'NO_RESULT_REFUNDED' && (!gameId || g.id === gameId));
    const gameMap = new Map(openOrPendingGames.map(g => [g.id, g]));

    const globalLimits = db.prepare('SELECT * FROM number_limits').all();
    const globalLimitMap = new Map();
    globalLimits.forEach(l => globalLimitMap.set(`${l.gameType}_${l.numberValue}`, Number(l.limitAmount) || 0));

    const userRows = dealerId
        ? db.prepare('SELECT id, name, dealerId, prizeRates, betLimits FROM users WHERE LOWER(dealerId) = LOWER(?)').all(dealerId)
        : db.prepare('SELECT id, name, dealerId, prizeRates, betLimits FROM users').all();
    const userMap = new Map();
    userRows.forEach(u => {
        let pr = DEFAULT_PRIZE_RATES;
        let bl = { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 };
        try { if (u.prizeRates) pr = typeof u.prizeRates === 'string' ? JSON.parse(u.prizeRates) : u.prizeRates; } catch (e) {}
        try { if (u.betLimits) bl = typeof u.betLimits === 'string' ? JSON.parse(u.betLimits) : u.betLimits; } catch (e) {}
        userMap.set(String(u.id).toLowerCase(), { id: u.id, name: u.name, dealerId: u.dealerId, prizeRates: pr, betLimits: bl });
    });

    const betCond = ['cycleKey = ?'];
    const betParams = [activeCycleKey];
    if (gameId) {
        betCond.push('gameId = ?');
        betParams.push(gameId);
    }
    if (dealerId) {
        betCond.push('LOWER(dealerId) = LOWER(?)');
        betParams.push(dealerId);
    }
    const bets = db.prepare(`SELECT * FROM bets WHERE ${betCond.join(' AND ')}`).all(...betParams);

    const gameStats = new Map();
    const posMap = new Map();
    const userGameDrawTotals = new Map();
    const userGameNumberTotals = new Map();
    let totalOpenStake = 0;

    bets.forEach(b => {
        const game = gameMap.get(b.gameId);
        if (!game) return;
        let nums = [];
        try { nums = typeof b.numbers === 'string' ? JSON.parse(b.numbers) : (b.numbers || []); } catch (e) {}
        const amtPerNum = Number(b.amountPerNumber) || 0;
        const betTotal = Number(b.totalAmount) || 0;
        const dealerComm = Number(b.dealerCommission) || 0;
        totalOpenStake += betTotal;

        const gStat = gameStats.get(game.id) || { gameId: game.id, gameName: game.name, grossPool: 0, netPool: 0, winnerPool90: 0 };
        gStat.grossPool += betTotal;
        gStat.netPool += Math.max(0, betTotal - dealerComm);
        gStat.winnerPool90 = Math.round(gStat.netPool * 0.90 * 100) / 100;
        gameStats.set(game.id, gStat);

        const uInfo = userMap.get(String(b.userId || '').toLowerCase());
        const mult = getEffectiveMultiplier(b.subGameType, uInfo?.prizeRates);
        const limitType = b.subGameType === '1 Digit Open' ? '1-open' : b.subGameType === '1 Digit Close' ? '1-close' : '2-digit';

        const ugKey = `${game.id}__${String(b.userId).toLowerCase()}`;
        userGameDrawTotals.set(ugKey, (userGameDrawTotals.get(ugKey) || 0) + betTotal);

        nums.forEach(n => {
            const pKey = `${game.id}__${b.subGameType}__${n}`;
            const cur = posMap.get(pKey) || {
                gameId: game.id,
                gameName: game.name,
                subGameType: b.subGameType,
                limitType,
                number: n,
                currentStake: 0,
                potentialPayout: 0,
                betsCount: 0,
                usersSet: new Set()
            };
            cur.currentStake += amtPerNum;
            cur.potentialPayout += amtPerNum * mult;
            cur.betsCount += 1;
            cur.usersSet.add(String(b.userId));
            posMap.set(pKey, cur);

            const ugnKey = `${ugKey}__${limitType}__${n}`;
            userGameNumberTotals.set(ugnKey, (userGameNumberTotals.get(ugnKey) || 0) + amtPerNum);
        });
    });

    const exposures = [];
    posMap.forEach(pos => {
        const gStat = gameStats.get(pos.gameId) || { grossPool: 0, netPool: 0, winnerPool90: 0 };
        const globalLimit = globalLimitMap.get(`${pos.limitType}_${pos.number}`) || 0;
        const stake = Math.round(pos.currentStake * 100) / 100;
        const payout = Math.round(pos.potentialPayout * 100) / 100;
        const pool90 = Math.round(gStat.winnerPool90 * 100) / 100;
        const utilizationPct = globalLimit > 0 ? Math.round((stake / globalLimit) * 1000) / 10 : null;
        const poolCoveragePct = pool90 > 0 ? Math.round((payout / pool90) * 1000) / 10 : 0;
        const overPool = pool90 > 0 ? Math.max(0, Math.round((payout - pool90) * 100) / 100) : 0;

        let severity = 'INFO';
        const reasons = [];
        if (globalLimit > 0 && utilizationPct >= 90) {
            severity = 'CRITICAL';
            reasons.push(`Global limit ${utilizationPct}% filled`);
        } else if (globalLimit > 0 && utilizationPct >= 75) {
            severity = 'WARNING';
            reasons.push(`Global limit ${utilizationPct}% filled`);
        }
        if (pool90 > 0 && payout > pool90 * 1.15) {
            severity = 'CRITICAL';
            reasons.push(`Payout exceeds 90% pool by PKR ${overPool.toLocaleString()}`);
        } else if (pool90 > 0 && payout > pool90 * 0.85) {
            if (severity !== 'CRITICAL') severity = 'WARNING';
            reasons.push(`${poolCoveragePct}% of 90% game pool`);
        }

        exposures.push({
            gameId: pos.gameId,
            gameName: pos.gameName,
            subGameType: pos.subGameType,
            limitType: pos.limitType,
            number: pos.number,
            currentStake: stake,
            potentialPayout: payout,
            globalLimit,
            utilizationPct,
            winnerPool90: pool90,
            poolCoveragePct,
            overPool,
            uniqueUsers: pos.usersSet.size,
            severity,
            reason: reasons.join(' · ') || 'Top active stake'
        });
    });

    const personalCapAlerts = [];
    userGameDrawTotals.forEach((total, key) => {
        const [gId, uIdLower] = key.split('__');
        const uInfo = userMap.get(uIdLower);
        const g = gameMap.get(gId);
        if (!uInfo || !g) return;
        const perDrawLimit = Number(uInfo.betLimits?.perDraw) || 0;
        if (perDrawLimit > 0) {
            const pct = Math.round((total / perDrawLimit) * 1000) / 10;
            if (pct >= 80) {
                personalCapAlerts.push({
                    userId: uInfo.id,
                    userName: uInfo.name,
                    dealerId: uInfo.dealerId,
                    gameId: g.id,
                    gameName: g.name,
                    scope: 'PER_DRAW',
                    number: null,
                    usedAmount: Math.round(total * 100) / 100,
                    limitAmount: perDrawLimit,
                    utilizationPct: pct,
                    severity: pct >= 95 ? 'CRITICAL' : 'WARNING'
                });
            }
        }
    });

    const sevRank = { CRITICAL: 3, WARNING: 2, INFO: 1 };
    const alerts = exposures
        .filter(e => e.severity === 'CRITICAL' || e.severity === 'WARNING')
        .sort((a, b) => (sevRank[b.severity] - sevRank[a.severity]) || (b.overPool - a.overPool) || (b.potentialPayout - a.potentialPayout))
        .slice(0, 40);

    const topExposures = [...exposures]
        .sort((a, b) => (b.potentialPayout - a.potentialPayout) || (b.currentStake - a.currentStake))
        .slice(0, 30);

    const criticalCount = alerts.filter(a => a.severity === 'CRITICAL').length + personalCapAlerts.filter(a => a.severity === 'CRITICAL').length;
    const warningCount = alerts.filter(a => a.severity === 'WARNING').length + personalCapAlerts.filter(a => a.severity === 'WARNING').length;
    const highest = topExposures[0] || null;

    return {
        summary: {
            criticalCount,
            warningCount,
            totalOpenStake: Math.round(totalOpenStake * 100) / 100,
            openMarketsCount: openOrPendingGames.length,
            highestExposureGame: highest ? `${highest.gameName} #${highest.number}` : null
        },
        alerts,
        topExposures,
        personalCapAlerts: personalCapAlerts.sort((a, b) => b.utilizationPct - a.utilizationPct).slice(0, 20)
    };
};

const findBetsByDealerId = (id, filter = {}) => {
    const range = resolveDateFilter(filter);
    const rawRows = range.isArchiveQuery
        ? db.prepare('SELECT * FROM bets WHERE LOWER(dealerId) = LOWER(?) AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC').all(id, range.startIso, range.endIso)
        : db.prepare('SELECT * FROM bets WHERE LOWER(dealerId) = LOWER(?) AND cycleKey = ? ORDER BY timestamp DESC').all(id, range.cycleKey);
    const dealerBets = rawRows.map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
    if (dealerBets.length === 0) return [];

    const gamesById = Object.fromEntries(db.prepare('SELECT * FROM games').all().map(g => [g.id, g]));
    const betIds = dealerBets.map(b => b.id);
    const payoutByBetId = new Map();
    if (betIds.length > 0) {
        const betPlaceholders = betIds.map(() => '?').join(',');
        db.prepare(`SELECT betId, payoutAmount FROM payout_records WHERE betId IN (${betPlaceholders})`).all(...betIds)
            .forEach(r => payoutByBetId.set(r.betId, Number(r.payoutAmount) || 0));
    }

    const cycleKeys = Array.from(new Set(dealerBets.map(b => b.cycleKey).filter(Boolean)));
    const settlementByGameCycle = new Map();
    if (cycleKeys.length > 0) {
        const cyclePlaceholders = cycleKeys.map(() => '?').join(',');
        db.prepare(`SELECT gameId, cycleKey, status, winningNumber FROM game_settlements WHERE cycleKey IN (${cyclePlaceholders})`).all(...cycleKeys)
            .forEach(s => settlementByGameCycle.set(`${s.gameId}|${s.cycleKey}`, s));
    }

    const usersById = new Map();
    db.prepare('SELECT id, prizeRates FROM users WHERE LOWER(dealerId) = LOWER(?)').all(id)
        .forEach(u => {
            try {
                usersById.set(String(u.id).toLowerCase(), typeof u.prizeRates === 'string' ? JSON.parse(u.prizeRates) : (u.prizeRates || {}));
            } catch (e) {
                usersById.set(String(u.id).toLowerCase(), {});
            }
        });

    const activeCycle = getActiveCycleWindow().activeCycleKey;

    return dealerBets.map(bet => {
        const game = gamesById[bet.gameId];
        const settlement = bet.cycleKey ? settlementByGameCycle.get(`${bet.gameId}|${bet.cycleKey}`) : null;
        if (settlement) {
            if (settlement.status === 'NO_RESULT_REFUNDED') {
                return { ...bet, payout: 0, isRefunded: true, settlementStatus: 'NO_RESULT_REFUNDED', settlementWinningNumber: null };
            }
            return {
                ...bet,
                payout: payoutByBetId.get(bet.id) || 0,
                isRefunded: false,
                settlementStatus: settlement.status || 'SETTLED',
                settlementWinningNumber: settlement.winningNumber
            };
        }
        if (game && game.drawStatus === 'NO_RESULT_REFUNDED' && (!bet.cycleKey || bet.cycleKey === activeCycle)) {
            return { ...bet, payout: 0, isRefunded: true };
        }
        if (payoutByBetId.has(bet.id)) {
            return { ...bet, payout: payoutByBetId.get(bet.id), isRefunded: false };
        }
        if (!game || game.payoutsApproved || !game.winningNumber || game.winningNumber.endsWith('_') || (bet.cycleKey && bet.cycleKey !== activeCycle)) {
            return { ...bet, payout: 0, isRefunded: false };
        }
        const { winningStake } = getMatchingNumbersAndStakeForBet(bet, game);
        const uPrizeRates = usersById.get(String(bet.userId || '').toLowerCase());
        const payout = winningStake > 0
            ? Math.round(winningStake * getEffectiveMultiplier(bet.subGameType, uPrizeRates) * 100) / 100
            : 0;
        return { ...bet, payout, isRefunded: false };
    });
};

const getBetsByDate = (filter = {}) => {
    const range = resolveDateFilter(filter);
    const rows = range.isArchiveQuery
        ? db.prepare('SELECT * FROM bets WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC').all(range.startIso, range.endIso)
        : db.prepare('SELECT * FROM bets WHERE cycleKey = ? ORDER BY timestamp DESC').all(range.cycleKey);
    return rows.map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
};

const findBetsByUserId = (id, filter = {}) => {
    const range = resolveDateFilter(filter);
    const rawRows = range.isArchiveQuery
        ? db.prepare('SELECT * FROM bets WHERE LOWER(userId) = LOWER(?) AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC').all(id, range.startIso, range.endIso)
        : db.prepare('SELECT * FROM bets WHERE LOWER(userId) = LOWER(?) AND cycleKey = ? ORDER BY timestamp DESC').all(id, range.cycleKey);
    const userBets = rawRows.map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
    if (userBets.length === 0) return [];
    const gamesById = Object.fromEntries(db.prepare('SELECT * FROM games').all().map(g => [g.id, g]));
    const payoutRows = db.prepare('SELECT betId, payoutAmount FROM payout_records WHERE LOWER(userId) = LOWER(?)').all(id);
    const payoutByBetId = new Map(payoutRows.map(r => [r.betId, Number(r.payoutAmount) || 0]));
    const cycleKeys = Array.from(new Set(userBets.map(b => b.cycleKey).filter(Boolean)));
    const settlementByGameCycle = new Map();
    if (cycleKeys.length > 0) {
        const placeholders = cycleKeys.map(() => '?').join(',');
        db.prepare(`SELECT gameId, cycleKey, status, winningNumber FROM game_settlements WHERE cycleKey IN (${placeholders})`).all(...cycleKeys)
            .forEach(s => settlementByGameCycle.set(`${s.gameId}|${s.cycleKey}`, s));
    }
    const user = findAccountById(id, 'users', { includeLedger: false });

    return userBets.map(bet => {
        const game = gamesById[bet.gameId];
        const settlement = bet.cycleKey ? settlementByGameCycle.get(`${bet.gameId}|${bet.cycleKey}`) : null;
        if (settlement) {
            if (settlement.status === 'NO_RESULT_REFUNDED') {
                return { ...bet, payout: 0, isRefunded: true, settlementStatus: 'NO_RESULT_REFUNDED', settlementWinningNumber: null };
            }
            return {
                ...bet,
                payout: payoutByBetId.get(bet.id) || 0,
                isRefunded: false,
                settlementStatus: settlement.status || 'SETTLED',
                settlementWinningNumber: settlement.winningNumber
            };
        }
        if (game && game.drawStatus === 'NO_RESULT_REFUNDED' && (!bet.cycleKey || bet.cycleKey === getActiveCycleWindow().activeCycleKey)) {
            return { ...bet, payout: 0, isRefunded: true };
        }
        if (payoutByBetId.has(bet.id)) {
            return { ...bet, payout: payoutByBetId.get(bet.id), isRefunded: false };
        }
        if (!game || game.payoutsApproved || !game.winningNumber || game.winningNumber.endsWith('_') || (bet.cycleKey && bet.cycleKey !== getActiveCycleWindow().activeCycleKey)) {
            return { ...bet, payout: 0, isRefunded: false };
        }
        const { winningStake } = getMatchingNumbersAndStakeForBet(bet, game);
        const payout = winningStake > 0
            ? Math.round(winningStake * getEffectiveMultiplier(bet.subGameType, user?.prizeRates) * 100) / 100
            : 0;
        return { ...bet, payout, isRefunded: false };
    });
};
const findBetsByGameId = (id) => {
    const { activeCycleKey } = getActiveCycleWindow();
    return db.prepare('SELECT * FROM bets WHERE gameId = ? AND cycleKey = ?').all(id, activeCycleKey).map(b => ({ ...b, numbers: JSON.parse(b.numbers) }));
};

const findUserByDealer = (uId, dId) => {
    const stmt = db.prepare('SELECT * FROM users WHERE LOWER(id) = LOWER(?) AND LOWER(dealerId) = LOWER(?)');
    const userRow = stmt.get(uId, dId);
    if (!userRow) return null;
    return findAccountById(userRow.id, 'users');
};

const assertUserCommissionWithinDealerLimit = (commRate, dealer) => {
    if (!Number.isFinite(commRate) || commRate < 0 || commRate > 100) {
        throw { status: 400, message: 'Commission rate must be between 0% and 100%.' };
    }
    const dealerLimit = Math.max(0, Math.min(100, sanitizeNumber(dealer?.commissionRate, 0)));
    if (commRate > dealerLimit) {
        throw {
            status: 400,
            message: `User commission rate (${commRate}%) cannot exceed dealer "${dealer?.name || dealer?.id || ''}" commission limit (${dealerLimit}%).`
        };
    }
};

const createUser = (u, dId, dep = 0) => {
    if (!u || typeof u.id !== 'string' || !u.id.trim()) throw { status: 400, message: 'Member Login ID is required.' };
    if (typeof u.name !== 'string' || !u.name.trim()) throw { status: 400, message: 'Member display name is required.' };
    if (typeof u.password !== 'string' || !u.password.trim()) throw { status: 400, message: 'Password is required.' };

    const cleanId = u.id.trim();
    const existing = findAccountForLogin(cleanId);
    if (existing.account) throw { status: 400, message: `The member ID "${cleanId}" is already registered.` };

    const dealer = findAccountById(dId, 'dealers');
    if (!dealer) throw { status: 404, message: 'Dealer account not found.' };
    const depositAmount = Math.round(sanitizeNumber(dep, 0) * 100) / 100;
    if (!Number.isFinite(depositAmount) || depositAmount < 0) throw { status: 400, message: 'Invalid funding value.' };
    if (dealer.wallet < depositAmount) throw { status: 400, message: 'Dealer liquidity insufficient for allocation.' };

    const commRate = sanitizeNumber(u.commissionRate, 0);
    assertUserCommissionWithinDealerLimit(commRate, dealer);

    const prizeRates = {
        oneDigitOpen: sanitizeNumber(u.prizeRates?.oneDigitOpen, 90),
        oneDigitClose: sanitizeNumber(u.prizeRates?.oneDigitClose, 90),
        twoDigit: sanitizeNumber(u.prizeRates?.twoDigit, 900)
    };
    const betLimits = {
        oneDigit: sanitizeNumber(u.betLimits?.oneDigit, 1000),
        twoDigit: sanitizeNumber(u.betLimits?.twoDigit, 5000),
        perDraw: sanitizeNumber(u.betLimits?.perDraw, 20000)
    };

    runInTransaction(() => {
        db.prepare('INSERT INTO users (id, name, password, dealerId, area, contact, wallet, commissionRate, isRestricted, prizeRates, betLimits, avatarUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
            cleanId,
            u.name.trim(),
            u.password,
            dealer.id,
            u.area || '',
            u.contact || '',
            0,
            commRate,
            0,
            JSON.stringify(prizeRates),
            JSON.stringify(betLimits),
            u.avatarUrl || ''
        );
        if (depositAmount > 0) {
            addLedgerEntry(dealer.id, 'DEALER', `User Allocation: ${u.name.trim()}`, depositAmount, 0);
            addLedgerEntry(cleanId, 'USER', `Liquidity From Dealer`, 0, depositAmount);
        }
    });
    return findAccountById(cleanId, 'users');
};

const updateUser = (u, uId, dId) => {
    const existing = findUserByDealer(uId, dId);
    if (!existing) throw { status: 404, message: "Member account not found." };
    const nextId = typeof u?.id === 'string' && u.id.trim() ? u.id.trim() : existing.id;
    if (nextId.toLowerCase() !== existing.id.toLowerCase()) {
        if (findAccountForLogin(nextId).account) throw { status: 400, message: `The member ID "${nextId}" is already registered.` };
        const hasBets = db.prepare('SELECT 1 FROM bets WHERE LOWER(userId) = LOWER(?) LIMIT 1').get(existing.id);
        if (hasBets) throw { status: 400, message: 'Cannot change Member ID while bet history exists.' };
    }
    const prizeRates = {
        oneDigitOpen: sanitizeNumber(u?.prizeRates?.oneDigitOpen, existing.prizeRates?.oneDigitOpen ?? 90),
        oneDigitClose: sanitizeNumber(u?.prizeRates?.oneDigitClose, existing.prizeRates?.oneDigitClose ?? 90),
        twoDigit: sanitizeNumber(u?.prizeRates?.twoDigit, existing.prizeRates?.twoDigit ?? 900)
    };
    const betLimits = {
        oneDigit: sanitizeNumber(u?.betLimits?.oneDigit, existing.betLimits?.oneDigit ?? 1000),
        twoDigit: sanitizeNumber(u?.betLimits?.twoDigit, existing.betLimits?.twoDigit ?? 5000),
        perDraw: sanitizeNumber(u?.betLimits?.perDraw, existing.betLimits?.perDraw ?? 20000)
    };
    const dealer = findAccountById(existing.dealerId || dId, 'dealers', { includeLedger: false });
    if (!dealer) throw { status: 404, message: 'Dealer account not found.' };
    const commRate = sanitizeNumber(u?.commissionRate, existing.commissionRate);
    assertUserCommissionWithinDealerLimit(commRate, dealer);
    const nextName = typeof u?.name === 'string' && u.name.trim() ? u.name.trim() : existing.name;

    runInTransaction(() => {
        db.prepare('UPDATE users SET id = ?, name = ?, password = ?, area = ?, contact = ?, commissionRate = ?, prizeRates = ?, betLimits = ?, avatarUrl = ? WHERE id = ?').run(
            nextId,
            nextName,
            u?.password || existing.password,
            u?.area ?? existing.area ?? '',
            u?.contact ?? existing.contact ?? '',
            commRate,
            JSON.stringify(prizeRates),
            JSON.stringify(betLimits),
            u?.avatarUrl ?? existing.avatarUrl ?? '',
            existing.id
        );
        if (nextId.toLowerCase() !== existing.id.toLowerCase()) {
            db.prepare('UPDATE ledgers SET accountId = ? WHERE LOWER(accountId) = LOWER(?) AND accountType = ?').run(nextId, existing.id, 'USER');
        }
    });
    return findAccountById(nextId, 'users');
};

const updateUserByAdmin = (u, uId) => {
    const existing = findAccountById(uId, 'users');
    if (!existing) throw { status: 404, message: "Member account not found." };
    const prizeRates = {
        oneDigitOpen: sanitizeNumber(u?.prizeRates?.oneDigitOpen, existing.prizeRates?.oneDigitOpen ?? 90),
        oneDigitClose: sanitizeNumber(u?.prizeRates?.oneDigitClose, existing.prizeRates?.oneDigitClose ?? 90),
        twoDigit: sanitizeNumber(u?.prizeRates?.twoDigit, existing.prizeRates?.twoDigit ?? 900)
    };
    const betLimits = {
        oneDigit: sanitizeNumber(u?.betLimits?.oneDigit, existing.betLimits?.oneDigit ?? 1000),
        twoDigit: sanitizeNumber(u?.betLimits?.twoDigit, existing.betLimits?.twoDigit ?? 5000),
        perDraw: sanitizeNumber(u?.betLimits?.perDraw, existing.betLimits?.perDraw ?? 20000)
    };
    const dealer = findAccountById(existing.dealerId, 'dealers', { includeLedger: false });
    if (!dealer) throw { status: 404, message: 'Linked dealer account not found.' };
    const commRate = sanitizeNumber(u?.commissionRate, existing.commissionRate);
    assertUserCommissionWithinDealerLimit(commRate, dealer);
    const nextName = typeof u?.name === 'string' && u.name.trim() ? u.name.trim() : existing.name;

    runInTransaction(() => {
        db.prepare('UPDATE users SET name = ?, password = ?, area = ?, contact = ?, commissionRate = ?, prizeRates = ?, betLimits = ?, avatarUrl = ? WHERE id = ?').run(
            nextName,
            u?.password || existing.password,
            u?.area ?? existing.area ?? '',
            u?.contact ?? existing.contact ?? '',
            commRate,
            JSON.stringify(prizeRates),
            JSON.stringify(betLimits),
            u?.avatarUrl ?? existing.avatarUrl ?? '',
            existing.id
        );
    });
    return findAccountById(existing.id, 'users');
};

const parseUserChangeRequestRow = (row, { sanitizePassword = true } = {}) => {
    if (!row) return null;
    let payload = {};
    let previousData = null;
    try { payload = JSON.parse(row.payload || '{}'); } catch (e) {}
    try { previousData = row.previousData ? JSON.parse(row.previousData) : null; } catch (e) {}
    if (sanitizePassword && payload && typeof payload === 'object') {
        const { password, ...rest } = payload;
        payload = {
            ...rest,
            passwordSet: Boolean(password || rest.passwordChanged)
        };
    }
    return {
        ...row,
        payload,
        previousData
    };
};

const getUserChangeRequests = ({ dealerId, status } = {}) => {
    if (!db) return [];
    const cond = [];
    const params = [];
    if (dealerId) {
        cond.push('LOWER(dealerId) = LOWER(?)');
        params.push(dealerId);
    }
    if (status && String(status).toUpperCase() !== 'ALL') {
        cond.push('UPPER(status) = UPPER(?)');
        params.push(status);
    }
    let query = 'SELECT * FROM user_change_requests';
    if (cond.length > 0) query += ' WHERE ' + cond.join(' AND ');
    query += ' ORDER BY createdAt DESC';
    return db.prepare(query).all(...params).map(parseUserChangeRequestRow);
};

const submitCreateUserRequest = (u, dId, dep = 0) => {
    if (!u || typeof u.id !== 'string' || !u.id.trim()) throw { status: 400, message: 'Member Login ID is required.' };
    if (typeof u.name !== 'string' || !u.name.trim()) throw { status: 400, message: 'Member display name is required.' };
    if (typeof u.password !== 'string' || !u.password.trim()) throw { status: 400, message: 'Password is required.' };

    const cleanId = u.id.trim();
    const existing = findAccountForLogin(cleanId);
    if (existing.account) throw { status: 400, message: `The member ID "${cleanId}" is already registered.` };

    const pendingSameId = db.prepare(
        "SELECT id FROM user_change_requests WHERE requestType = 'CREATE_USER' AND status = 'PENDING' AND LOWER(targetUserId) = LOWER(?) LIMIT 1"
    ).get(cleanId);
    if (pendingSameId) {
        throw { status: 400, message: `A pending creation request for ID "${cleanId}" is already awaiting Admin approval.` };
    }

    const dealer = findAccountById(dId, 'dealers', { includeLedger: false });
    if (!dealer) throw { status: 404, message: 'Dealer account not found.' };
    if (dealer.isRestricted) throw { status: 403, message: 'Dealer account is currently restricted by Admin.' };

    const depositAmount = Math.round(sanitizeNumber(dep, 0) * 100) / 100;
    if (!Number.isFinite(depositAmount) || depositAmount < 0) throw { status: 400, message: 'Invalid funding value.' };
    if (dealer.wallet < depositAmount) throw { status: 400, message: 'Dealer liquidity insufficient for requested allocation.' };

    const commRate = sanitizeNumber(u.commissionRate, 0);
    assertUserCommissionWithinDealerLimit(commRate, dealer);

    const payload = {
        id: cleanId,
        name: u.name.trim(),
        password: u.password,
        area: typeof u.area === 'string' ? u.area.trim() : '',
        contact: typeof u.contact === 'string' ? u.contact.trim() : '',
        commissionRate: commRate,
        initialDeposit: depositAmount,
        prizeRates: {
            oneDigitOpen: sanitizeNumber(u.prizeRates?.oneDigitOpen, 90),
            oneDigitClose: sanitizeNumber(u.prizeRates?.oneDigitClose, 90),
            twoDigit: sanitizeNumber(u.prizeRates?.twoDigit, 900)
        },
        betLimits: {
            oneDigit: sanitizeNumber(u.betLimits?.oneDigit, 1000),
            twoDigit: sanitizeNumber(u.betLimits?.twoDigit, 5000),
            perDraw: sanitizeNumber(u.betLimits?.perDraw, 20000)
        },
        avatarUrl: typeof u.avatarUrl === 'string' ? u.avatarUrl : ''
    };

    const reqId = uuidv4();
    const now = new Date().toISOString();
    db.prepare(`
        INSERT INTO user_change_requests (id, requestType, dealerId, dealerName, targetUserId, payload, previousData, status, createdAt)
        VALUES (?, 'CREATE_USER', ?, ?, ?, ?, NULL, 'PENDING', ?)
    `).run(reqId, dealer.id, dealer.name, cleanId, JSON.stringify(payload), now);

    return parseUserChangeRequestRow(db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(reqId));
};

const submitUpdateUserRequest = (u, uId, dId) => {
    const dealerAccount = findAccountById(dId, 'dealers', { includeLedger: false });
    if (!dealerAccount) throw { status: 404, message: 'Dealer account not found.' };
    if (dealerAccount.isRestricted) throw { status: 403, message: 'Dealer account is currently restricted by Admin.' };
    const existing = findUserByDealer(uId, dId);
    if (!existing) throw { status: 404, message: 'Member account not found.' };

    const pendingEdit = db.prepare(
        "SELECT id FROM user_change_requests WHERE requestType = 'UPDATE_USER' AND status = 'PENDING' AND LOWER(targetUserId) = LOWER(?) AND LOWER(dealerId) = LOWER(?) LIMIT 1"
    ).get(existing.id, dId);
    if (pendingEdit) {
        throw { status: 400, message: `A pending edit request for "${existing.name}" (${existing.id}) is already awaiting Admin approval. Cancel it first if you wish to resubmit.` };
    }

    const nextId = typeof u?.id === 'string' && u.id.trim() ? u.id.trim() : existing.id;
    if (nextId.toLowerCase() !== existing.id.toLowerCase()) {
        if (findAccountForLogin(nextId).account) throw { status: 400, message: `The member ID "${nextId}" is already registered.` };
        const hasBets = db.prepare('SELECT 1 FROM bets WHERE LOWER(userId) = LOWER(?) LIMIT 1').get(existing.id);
        if (hasBets) throw { status: 400, message: 'Cannot change Member ID while bet history exists.' };
    }

    const commRate = sanitizeNumber(u?.commissionRate, existing.commissionRate);
    assertUserCommissionWithinDealerLimit(commRate, dealerAccount);
    const nextName = typeof u?.name === 'string' && u.name.trim() ? u.name.trim() : existing.name;
    const suppliedPassword = typeof u?.password === 'string' ? u.password : '';
    const passwordChanged = Boolean(suppliedPassword && suppliedPassword !== existing.password);

    const payload = {
        id: nextId,
        name: nextName,
        ...(passwordChanged ? { password: suppliedPassword, passwordChanged: true } : { passwordChanged: false }),
        area: u?.area ?? existing.area ?? '',
        contact: u?.contact ?? existing.contact ?? '',
        commissionRate: commRate,
        prizeRates: {
            oneDigitOpen: sanitizeNumber(u?.prizeRates?.oneDigitOpen, existing.prizeRates?.oneDigitOpen ?? 90),
            oneDigitClose: sanitizeNumber(u?.prizeRates?.oneDigitClose, existing.prizeRates?.oneDigitClose ?? 90),
            twoDigit: sanitizeNumber(u?.prizeRates?.twoDigit, existing.prizeRates?.twoDigit ?? 900)
        },
        betLimits: {
            oneDigit: sanitizeNumber(u?.betLimits?.oneDigit, existing.betLimits?.oneDigit ?? 1000),
            twoDigit: sanitizeNumber(u?.betLimits?.twoDigit, existing.betLimits?.twoDigit ?? 5000),
            perDraw: sanitizeNumber(u?.betLimits?.perDraw, existing.betLimits?.perDraw ?? 20000)
        },
        avatarUrl: u?.avatarUrl ?? existing.avatarUrl ?? ''
    };

    const previousData = {
        id: existing.id,
        name: existing.name,
        area: existing.area ?? '',
        contact: existing.contact ?? '',
        commissionRate: existing.commissionRate ?? 0,
        prizeRates: existing.prizeRates || { oneDigitOpen: 90, oneDigitClose: 90, twoDigit: 900 },
        betLimits: existing.betLimits || { oneDigit: 1000, twoDigit: 5000, perDraw: 20000 }
    };

    const dealer = findAccountById(dId, 'dealers', { includeLedger: false });
    const reqId = uuidv4();
    const now = new Date().toISOString();
    db.prepare(`
        INSERT INTO user_change_requests (id, requestType, dealerId, dealerName, targetUserId, payload, previousData, status, createdAt)
        VALUES (?, 'UPDATE_USER', ?, ?, ?, ?, ?, 'PENDING', ?)
    `).run(reqId, dealer?.id || dId, dealer?.name || dId, existing.id, JSON.stringify(payload), JSON.stringify(previousData), now);

    return parseUserChangeRequestRow(db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(reqId));
};

const cancelUserChangeRequest = (requestId, dealerId) => {
    const row = db.prepare('SELECT * FROM user_change_requests WHERE id = ? AND LOWER(dealerId) = LOWER(?)').get(requestId, dealerId);
    if (!row) throw { status: 404, message: 'Approval request not found under your dealer node.' };
    if (row.status !== 'PENDING') throw { status: 400, message: `Request is already ${row.status.toLowerCase()}.` };
    const now = new Date().toISOString();
    db.prepare("UPDATE user_change_requests SET status = 'CANCELLED', reviewedAt = ? WHERE id = ?").run(now, row.id);
    return parseUserChangeRequestRow(db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(row.id));
};

const approveUserChangeRequest = (requestId, adminId, adminNote = '') => {
    let outcome = null;
    runInTransaction(() => {
        const row = db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(requestId);
        if (!row) throw { status: 404, message: 'Approval request not found.' };
        if (row.status !== 'PENDING') throw { status: 400, message: `Request has already been ${row.status.toLowerCase()}.` };

        const parsed = parseUserChangeRequestRow(row, { sanitizePassword: false });
        const payload = parsed.payload || {};
        let userResult = null;

        if (row.requestType === 'CREATE_USER') {
            userResult = createUser(payload, row.dealerId, payload.initialDeposit || 0);
        } else if (row.requestType === 'UPDATE_USER') {
            userResult = updateUser(payload, row.targetUserId, row.dealerId);
        } else {
            throw { status: 400, message: `Unsupported request type: ${row.requestType}` };
        }

        const now = new Date().toISOString();
        const noteText = typeof adminNote === 'string' ? adminNote.trim() : '';
        db.prepare("UPDATE user_change_requests SET status = 'APPROVED', reviewedBy = ?, adminNote = ?, reviewedAt = ? WHERE id = ? AND status = 'PENDING'")
            .run(adminId || 'Admin', noteText, now, row.id);

        outcome = {
            request: parseUserChangeRequestRow(db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(row.id)),
            user: userResult
        };
    });
    return outcome;
};

const rejectUserChangeRequest = (requestId, adminId, adminNote = '') => {
    const row = db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(requestId);
    if (!row) throw { status: 404, message: 'Approval request not found.' };
    if (row.status !== 'PENDING') throw { status: 400, message: `Request has already been ${row.status.toLowerCase()}.` };
    const now = new Date().toISOString();
    const noteText = typeof adminNote === 'string' ? adminNote.trim() : '';
    db.prepare("UPDATE user_change_requests SET status = 'REJECTED', reviewedBy = ?, adminNote = ?, reviewedAt = ? WHERE id = ? AND status = 'PENDING'")
        .run(adminId || 'Admin', noteText, now, row.id);
    return parseUserChangeRequestRow(db.prepare('SELECT * FROM user_change_requests WHERE id = ?').get(row.id));
};

const deleteUserByDealer = (uId, dId) => {
    const user = findUserByDealer(uId, dId);
    if (!user) throw { status: 404, message: "Member account not found." };
    const { activeCycleKey } = getActiveCycleWindow();
    const activeBet = db.prepare(`
        SELECT b.id FROM bets b
        JOIN games g ON g.id = b.gameId
        WHERE LOWER(b.userId) = LOWER(?) AND b.cycleKey = ? AND COALESCE(g.payoutsApproved, 0) = 0
        LIMIT 1
    `).get(user.id, activeCycleKey);
    if (activeBet) {
        throw { status: 400, message: 'Cannot delete user while they have active unsettled bets in a pending market.' };
    }
    runInTransaction(() => {
        db.prepare('DELETE FROM ledgers WHERE LOWER(accountId) = LOWER(?) AND accountType = ?').run(user.id, 'USER');
        db.prepare('DELETE FROM bets WHERE LOWER(userId) = LOWER(?)').run(user.id);
        db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    });
    return true;
};

const toggleAccountRestrictionByAdmin = (id, type) => {
    const normalizedType = String(type || '').toLowerCase();
    if (normalizedType !== 'dealer' && normalizedType !== 'user') {
        throw { status: 400, message: 'Invalid account type.' };
    }
    let result;
    runInTransaction(() => {
        const table = normalizedType + 's';
        const acc = db.prepare(`SELECT isRestricted FROM ${table} WHERE LOWER(id) = LOWER(?)`).get(id);
        if (!acc) throw { status: 404, message: 'Account node offline.' };
        const status = acc.isRestricted ? 0 : 1;
        db.prepare(`UPDATE ${table} SET isRestricted = ? WHERE LOWER(id) = LOWER(?)`).run(status, id);
        if (normalizedType === 'dealer') db.prepare(`UPDATE users SET isRestricted = ? WHERE LOWER(dealerId) = LOWER(?)`).run(status, id);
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

const createBet = (b) => db.prepare('INSERT INTO bets (id, userId, dealerId, gameId, subGameType, numbers, amountPerNumber, totalAmount, dealerCommission, userCommission, timestamp, cycleKey) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(b.id, b.userId, b.dealerId, b.gameId, b.subGameType, b.numbers, b.amountPerNumber, b.totalAmount, Number(b.dealerCommission) || 0, Number(b.userCommission) || 0, b.timestamp, b.cycleKey || getActiveCycleWindow().activeCycleKey);

const getNumberStakeSummary = ({ gameId, dealerId, date, fromDate, toDate, startIso, endIso } = {}) => {
    if (!db) return null;
    const range = resolveDateFilter({ date, fromDate, toDate, startIso, endIso });
    let query = 'SELECT gameId, subGameType, numbers, amountPerNumber, totalAmount FROM bets';
    const params = [], cond = [];
    if (gameId) { cond.push('gameId = ?'); params.push(gameId); }
    if (dealerId) { cond.push('LOWER(dealerId) = LOWER(?)'); params.push(dealerId); }
    if (range.isArchiveQuery) {
        cond.push('timestamp >= ? AND timestamp <= ?');
        params.push(range.startIso, range.endIso);
    } else {
        cond.push('cycleKey = ?');
        params.push(range.cycleKey);
    }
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
    ensureCurrentMarketCycle();
    let result = null;
    runInTransaction(() => {
        if (!Array.isArray(groups) || groups.length === 0) {
            throw { status: 400, message: 'No ticket entries provided.' };
        }

        const user = findAccountById(uId, 'users');
        if (!user || user.isRestricted) throw { status: 403, message: 'Member node access restricted.' };
        const dealer = findAccountById(user.dealerId, 'dealers');
        if (!dealer) throw { status: 400, message: 'Assigned dealer account unavailable.' };
        if (dealer.isRestricted) throw { status: 403, message: 'Dealer account is currently restricted by Admin.' };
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
            if (rawGame.name === 'AK' && subType === '1 Digit Close') {
                throw { status: 400, message: 'AK does not accept 1 Digit Close; place Close entries on AKC.' };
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

        const { activeCycleKey } = getActiveCycleWindow();
        const globalLimits = db.prepare('SELECT * FROM number_limits').all();
        const existingBets = db.prepare('SELECT * FROM bets WHERE gameId = ? AND cycleKey = ?').all(gId, activeCycleKey);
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

        const dealerCommRate = Math.max(0, Math.min(100, Number(dealer.commissionRate) || 0));
        const userCommRate = Math.max(0, Math.min(100, Number(user.commissionRate) || 0));
        let totalDealerComm = 0;
        let totalUserComm = 0;

        const created = [];
        normalizedGroups.forEach(g => {
            const betTotal = Math.round(g.numbers.length * g.amountPerNumber * 100) / 100;
            const betDealerComm = Math.round(betTotal * (dealerCommRate / 100) * 100) / 100;
            const betNetCollection = Math.max(0, Math.round((betTotal - betDealerComm) * 100) / 100);
            const betUserComm = Math.round(betTotal * (userCommRate / 100) * 100) / 100;
            totalDealerComm = Math.round((totalDealerComm + betDealerComm) * 100) / 100;
            totalUserComm = Math.round((totalUserComm + betUserComm) * 100) / 100;

            const b = {
                id: uuidv4(),
                userId: uId,
                dealerId: dealer.id,
                gameId: rawGame.id,
                subGameType: g.subGameType,
                numbers: JSON.stringify(g.numbers),
                amountPerNumber: g.amountPerNumber,
                totalAmount: betTotal,
                dealerCommission: betDealerComm,
                userCommission: betUserComm,
                timestamp: new Date().toISOString(),
                cycleKey: activeCycleKey
            };
            createBet(b);
            // 2. Deduct assigned dealer commission first; record remaining balance in Game Collection Wallet
            addSecondWalletTransaction({
                adminId: admin.id,
                gameId: rawGame.id,
                gameName: rawGame.name,
                userId: user.id,
                userName: user.name,
                betId: b.id,
                txType: 'COLLECTION',
                description: betDealerComm > 0
                    ? `Net Collection (${rawGame.name} · ${user.name} · ${g.subGameType}) after ${dealerCommRate}% Dealer Comm (PKR ${betDealerComm.toLocaleString()})`
                    : `Game Collection: ${rawGame.name} (${user.name} · ${g.subGameType})`,
                grossAmount: betTotal,
                debit: 0,
                credit: betNetCollection
            });
            created.push({ ...b, numbers: g.numbers });
        });

        // 3. Credit assigned dealer's commission directly from submitted collection (does not touch Admin Main Wallet)
        if (totalDealerComm > 0) {
            addLedgerEntry(
                dealer.id,
                'DEALER',
                `Collection Commission (${dealerCommRate}% · ${rawGame.name} · ${user.name})`,
                0,
                totalDealerComm
            );
        }

        if (totalUserComm > 0) {
            const freshDealer = db.prepare('SELECT wallet FROM dealers WHERE id = ?').get(dealer.id);
            const dealerAvail = Number(freshDealer?.wallet) || 0;
            if (dealerAvail < totalUserComm) {
                throw {
                    status: 400,
                    message: `Insufficient Dealer wallet balance (PKR ${dealerAvail.toLocaleString()}) to cover ${userCommRate}% User Commission (PKR ${totalUserComm.toLocaleString()}).`
                };
            }
            addLedgerEntry(
                dealer.id,
                'DEALER',
                `User Commission (${userCommRate}%): ${user.name} (${user.id}) · ${rawGame.name}`,
                totalUserComm,
                0
            );
            addLedgerEntry(
                user.id,
                'USER',
                `Dealer Commission (${userCommRate}% · ${rawGame.name})`,
                0,
                totalUserComm
            );
        }

        result = created;
    });
    return result;
};

const updateGame = (id, data) => {
    if (!db) throw { status: 503, message: 'DB offline.' };
    const existing = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!existing) throw { status: 404, message: 'Market not found.' };
    const sets = [];
    const params = [];
    if (data?.name !== undefined) {
        const cleanName = String(data.name).trim();
        if (!cleanName) throw { status: 400, message: 'Market name cannot be empty.' };
        sets.push('name = ?');
        params.push(cleanName);
    }
    if (data?.drawTime !== undefined) {
        const cleanTime = String(data.drawTime).trim();
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cleanTime)) {
            throw { status: 400, message: 'Draw time must be in 24-hour HH:MM format.' };
        }
        sets.push('drawTime = ?');
        params.push(cleanTime);
    }
    if (sets.length === 0) return findAccountById(id, 'games');
    params.push(id);
    db.prepare(`UPDATE games SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return findAccountById(id, 'games');
};

const updateGameDrawTime = (id, time) => {
    return updateGame(id, { drawTime: time });
};

function getAllNumberLimits() {
    if (!db) return [];
    return db.prepare('SELECT * FROM number_limits').all();
}

function saveNumberLimit(limit) {
    const allowedTypes = new Set(['2-digit', '1-open', '1-close']);
    const gameType = String(limit?.gameType || '').trim();
    if (!allowedTypes.has(gameType)) {
        throw { status: 400, message: 'Invalid limit game type. Use 2-digit, 1-open, or 1-close.' };
    }
    const numberValue = String(limit?.numberValue ?? '').trim();
    const isSingle = gameType === '1-open' || gameType === '1-close';
    if (isSingle ? !/^\d$/.test(numberValue) : !/^\d{2}$/.test(numberValue)) {
        throw {
            status: 400,
            message: isSingle
                ? 'Target number must be a single digit (0-9).'
                : 'Target number must be a 2-digit pair (00-99).'
        };
    }
    const limitAmount = Math.round((Number(limit?.limitAmount) || 0) * 100) / 100;
    if (!Number.isFinite(limitAmount) || limitAmount <= 0) {
        throw { status: 400, message: 'Max stake limit must be greater than zero.' };
    }
    const stmt = db.prepare('INSERT OR REPLACE INTO number_limits (gameType, numberValue, limitAmount) VALUES (?, ?, ?)');
    stmt.run(gameType, numberValue, limitAmount);
    return db.prepare('SELECT * FROM number_limits WHERE gameType = ? AND numberValue = ?').get(gameType, numberValue);
}

function deleteNumberLimit(id) {
    const res = db.prepare('DELETE FROM number_limits WHERE id = ?').run(id);
    if (res.changes === 0) throw { status: 404, message: 'Number limit not found.' };
}

function resetAllGames() {
    try {
        const { activeCycleKey } = getActiveCycleWindow();
        runInTransaction(() => {
            db.prepare("UPDATE games SET winningNumber = NULL, payoutsApproved = 0, isManuallyClosed = 0, drawStatus = 'PENDING'").run();
            db.prepare('DELETE FROM bets WHERE cycleKey = ?').run(activeCycleKey);
        });
        lastVerifiedCycleKey = activeCycleKey;
        console.log('[DB] Market reset for new daily window.');
    } catch (e) {
        console.error('[DB] Automatic reset failed:', e);
    }
}

function ensureCurrentMarketCycle() {
    if (!db || !isSchemaValid()) return false;
    const activeCycleKey = getActiveCycleWindow().activeCycleKey;
    if (lastVerifiedCycleKey === activeCycleKey) return false;
    const row = db.prepare("SELECT value FROM system_meta WHERE key = 'current_cycle_key'").get();

    if (!row) {
        // Initialize cycle tracking; if latest audit/settlement belongs to a prior cycle while games still have winningNumber, reset games (preserve historical bets by cycleKey)
        const latestAudit = db.prepare('SELECT cycleKey FROM draw_audits ORDER BY generatedAt DESC LIMIT 1').get();
        const hasStaleResults = db.prepare("SELECT 1 FROM games WHERE winningNumber IS NOT NULL OR payoutsApproved = 1 OR drawStatus != 'PENDING' LIMIT 1").get();
        runInTransaction(() => {
            if (hasStaleResults && latestAudit && latestAudit.cycleKey !== activeCycleKey) {
                db.prepare("UPDATE games SET winningNumber = NULL, payoutsApproved = 0, isManuallyClosed = 0, drawStatus = 'PENDING'").run();
                db.prepare("UPDATE bets SET cycleKey = ? WHERE cycleKey IS NULL").run(latestAudit.cycleKey);
                console.log(`[DB] Market reset on cycle sync (${latestAudit.cycleKey} -> ${activeCycleKey}).`);
            }
            db.prepare("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('current_cycle_key', ?)").run(activeCycleKey);
        });
        lastVerifiedCycleKey = activeCycleKey;
        return false;
    }

    if (row.value !== activeCycleKey) {
        runInTransaction(() => {
            db.prepare("UPDATE games SET winningNumber = NULL, payoutsApproved = 0, isManuallyClosed = 0, drawStatus = 'PENDING'").run();
            db.prepare("UPDATE bets SET cycleKey = ? WHERE cycleKey IS NULL").run(row.value);
            db.prepare("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('current_cycle_key', ?)").run(activeCycleKey);
        });
        lastVerifiedCycleKey = activeCycleKey;
        console.log(`[DB] Scheduled Market Reset (${row.value} -> ${activeCycleKey}) complete. Historical bets & ledgers archived by date.`);
        return true;
    }
    lastVerifiedCycleKey = activeCycleKey;
    return false;
}

module.exports = {
    connect,
    close,
    isSchemaValid,
    getActiveCycleWindow,
    findAccountById,
    findAccountForLogin,
    getAccountLedgerEntries,
    updatePassword,
    getAllFromTable,
    runInTransaction,
    addLedgerEntry,
    transferWalletFunds,
    transferFromSecondWallet,
    transferFromSecretWallet: transferFromSecondWallet,
    transferFromCommissionWallet,
    getCommissionWalletTransactions,
    createDealer,
    updateDealer,
    findUsersByDealerId,
    queryAdminDealers,
    queryAdminUsers,
    queryDealerUsers,
    queryBetsPaginated,
    getNumberExposureAlerts,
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
    getBetsByDate,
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
    deleteNumberLimit,
    getUserChangeRequests,
    submitCreateUserRequest,
    submitUpdateUserRequest,
    cancelUserChangeRequest,
    approveUserChangeRequest,
    rejectUserChangeRequest
};
