const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.join(__dirname, 'database.sqlite');
const JSON_DB_PATH = path.join(__dirname, 'db.json');

function main() {
    if (fs.existsSync(DB_PATH)) {
        console.error('Database file already exists. Aborting setup.');
        return;
    }

    if (!fs.existsSync(JSON_DB_PATH)) {
        console.error('db.json not found. Cannot migrate data.');
        process.exit(1);
    }

    const db = new Database(DB_PATH);
    db.pragma('journal_mode = DELETE');
    db.pragma('synchronous = FULL');
    console.error('Created new SQLite database at:', DB_PATH);

    const jsonData = JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf-8'));

    const createSchema = () => {
        db.exec(`
            CREATE TABLE admins (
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
            CREATE TABLE dealers (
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
            CREATE TABLE users (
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
                avatarUrl TEXT,
                FOREIGN KEY (dealerId) REFERENCES dealers(id)
            );
            CREATE TABLE games (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                drawTime TEXT NOT NULL,
                winningNumber TEXT,
                payoutsApproved INTEGER DEFAULT 0,
                isVisible INTEGER DEFAULT 1,
                isManuallyClosed INTEGER NOT NULL DEFAULT 0,
                drawStatus TEXT NOT NULL DEFAULT 'PENDING'
            );
            CREATE TABLE bets (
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
                cycleKey TEXT,
                FOREIGN KEY (userId) REFERENCES users(id),
                FOREIGN KEY (dealerId) REFERENCES dealers(id),
                FOREIGN KEY (gameId) REFERENCES games(id)
            );
            CREATE TABLE ledgers (
                id TEXT PRIMARY KEY,
                accountId TEXT NOT NULL,
                accountType TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                description TEXT NOT NULL,
                debit REAL NOT NULL,
                credit REAL NOT NULL,
                balance REAL NOT NULL
            );
            CREATE TABLE number_limits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                gameType TEXT NOT NULL,
                numberValue TEXT NOT NULL,
                limitAmount REAL NOT NULL,
                UNIQUE(gameType, numberValue)
            );
            CREATE TABLE second_wallet_transactions (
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
            CREATE TABLE commission_wallet_transactions (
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
            CREATE TABLE game_settlements (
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
            CREATE TABLE payout_records (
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
            CREATE TABLE draw_audits (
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
            CREATE TABLE system_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE user_change_requests (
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
            CREATE INDEX idx_ledgers_accountId ON ledgers(accountId);
            CREATE INDEX idx_ledgers_account_ts ON ledgers(accountId, accountType, timestamp);
            CREATE INDEX idx_bets_userId ON bets(userId);
            CREATE INDEX idx_bets_cycleKey ON bets(cycleKey);
            CREATE INDEX idx_bets_timestamp ON bets(timestamp);
            CREATE INDEX idx_users_dealerId ON users(dealerId);
            CREATE INDEX idx_sw_tx_gameId ON second_wallet_transactions(gameId);
            CREATE INDEX idx_sw_tx_timestamp ON second_wallet_transactions(timestamp);
            CREATE INDEX idx_comm_tx_gameId ON commission_wallet_transactions(gameId);
            CREATE INDEX idx_comm_tx_timestamp ON commission_wallet_transactions(timestamp);
            CREATE INDEX idx_settlements_gameId ON game_settlements(gameId);
            CREATE INDEX idx_payouts_settlementId ON payout_records(settlementId);
            CREATE INDEX idx_draw_audits_generatedAt ON draw_audits(generatedAt);
            CREATE INDEX idx_user_req_status ON user_change_requests(status, createdAt);
            CREATE INDEX idx_user_req_dealer ON user_change_requests(dealerId, createdAt);
        `);
        console.error('Database schema created.');
    };
    
    const migrateData = () => {
        const insertAdmin = db.prepare('INSERT INTO admins (id, name, password, wallet, prizeRates, avatarUrl) VALUES (?, ?, ?, ?, ?, ?)');
        const insertDealer = db.prepare('INSERT INTO dealers (id, name, password, area, contact, wallet, commissionRate, isRestricted, prizeRates, avatarUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        const insertUser = db.prepare('INSERT INTO users (id, name, password, dealerId, area, contact, wallet, commissionRate, isRestricted, prizeRates, betLimits, avatarUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        const insertGame = db.prepare('INSERT INTO games (id, name, drawTime, winningNumber, payoutsApproved) VALUES (?, ?, ?, ?, ?)');
        const insertBet = db.prepare('INSERT INTO bets (id, userId, dealerId, gameId, subGameType, numbers, amountPerNumber, totalAmount, dealerCommission, userCommission, timestamp, cycleKey) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        const insertLedger = db.prepare('INSERT INTO ledgers (id, accountId, accountType, timestamp, description, debit, credit, balance) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

        db.transaction(() => {
            // Admin
            const admin = jsonData.admin;
            insertAdmin.run(admin.id, admin.name, admin.password, admin.wallet, JSON.stringify(admin.prizeRates), admin.avatarUrl);
            admin.ledger.forEach(l => insertLedger.run(uuidv4(), admin.id, 'ADMIN', new Date(l.timestamp).toISOString(), l.description, l.debit, l.credit, l.balance));
            
            // Dealers
            jsonData.dealers.forEach(dealer => {
                insertDealer.run(dealer.id, dealer.name, dealer.password, dealer.area, dealer.contact, dealer.wallet, dealer.commissionRate, dealer.isRestricted ? 1 : 0, JSON.stringify(dealer.prizeRates), dealer.avatarUrl);
                dealer.ledger.forEach(l => insertLedger.run(uuidv4(), dealer.id, 'DEALER', new Date(l.timestamp).toISOString(), l.description, l.debit, l.credit, l.balance));
            });

            // Users
            jsonData.users.forEach(user => {
                insertUser.run(user.id, user.name, user.password, user.dealerId, user.area, user.contact, user.wallet, user.commissionRate, user.isRestricted ? 1 : 0, JSON.stringify(user.prizeRates), user.betLimits ? JSON.stringify(user.betLimits) : null, user.avatarUrl);
                user.ledger.forEach(l => insertLedger.run(uuidv4(), user.id, 'USER', new Date(l.timestamp).toISOString(), l.description, l.debit, l.credit, l.balance));
            });

            // Games
            jsonData.games.forEach(game => {
                insertGame.run(game.id, game.name, game.drawTime, game.winningNumber || null, game.payoutsApproved ? 1 : 0);
            });

            // Bets
            jsonData.bets.forEach(bet => {
                insertBet.run(bet.id, bet.userId, bet.dealerId, bet.gameId, bet.subGameType, JSON.stringify(bet.numbers), bet.amountPerNumber, bet.totalAmount, Number(bet.dealerCommission) || 0, Number(bet.userCommission) || 0, new Date(bet.timestamp).toISOString(), bet.cycleKey || null);
            });
            
            console.error('Data migration complete.');
        })();
    };

    try {
        createSchema();
        migrateData();
        console.error('\nDatabase setup successful!');
        console.error('You can now start the server.');
        console.error('It is safe to delete the db.json file.');
    } catch (error) {
        console.error('An error occurred during database setup:', error);
        fs.unlinkSync(DB_PATH); // Clean up failed DB creation
    } finally {
        db.close();
    }
}

main();