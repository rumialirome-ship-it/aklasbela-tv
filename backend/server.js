
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const authMiddleware = require('./authMiddleware');
const { GoogleGenAI } = require('@google/genai');
const database = require('./database');
const { v4: uuidv4 } = require('uuid');

const app = express();

// Enable trust proxy for express-rate-limit behind Cloud Run load balancers
app.set('trust proxy', 1);

// --- MAINTENANCE & WARNING CHECK ---
let systemError = null;
let systemWarning = null;

// 1. Security Headers
app.use(helmet({
    contentSecurityPolicy: false, 
}));

// 2. Rate Limiting
const apiLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, 
    max: 5000, 
    message: { message: 'Network busy. Please slow down.' }
});

app.use('/api/', apiLimiter);
app.use(cors());
app.use(express.json());

if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "dev_secret_key_aklasbela_tv_2024";
    systemWarning = "Security Warning: Using default JWT secret.";
}
const JWT_SECRET = process.env.JWT_SECRET;
const API_KEY = process.env.API_KEY;

// Database Connection
const dbConnected = database.connect();
if (!dbConnected) {
    systemError = "Failed to connect to SQLite database.";
} else if (!database.isSchemaValid()) {
    systemError = "Database schema not found. Run setup.";
}

// --- AUTOMATED MARKET RESET (4:00 PM PKT) ---
function checkMarketReset() {
    try {
        if (!systemError && database.isSchemaValid()) {
            database.ensureCurrentMarketCycle();
        }
    } catch (e) {
        console.error('[SYSTEM] Market reset check failed:', e);
    }
}

checkMarketReset();
setInterval(checkMarketReset, 30000);

// --- AUTOMATED INDEPENDENT DRAW & SETTLEMENT SCHEDULER ---
let isAutoDrawRunning = false;
function runAutomatedDrawsSafely() {
    if (systemError || isAutoDrawRunning) return;
    isAutoDrawRunning = true;
    try {
        database.processAutomatedDraws();
    } catch (e) {
        console.error('[AUTO-DRAW] Scheduler error:', e);
    } finally {
        isAutoDrawRunning = false;
    }
}
setInterval(runAutomatedDrawsSafely, 5000);
setTimeout(runAutomatedDrawsSafely, 1500);

// Maintenance Middleware
app.use((req, res, next) => {
    if (systemError && req.path.startsWith('/api/')) {
        if (req.path === '/api/health' || req.path === '/api/games') return next();
        return res.status(503).json({ message: systemError, maintenance: true });
    }
    next();
});

// --- AUTHENTICATION ---
app.post('/api/auth/login', (req, res) => {
    const { loginId, password } = req.body || {};
    if (typeof loginId !== 'string' || !loginId.trim() || typeof password !== 'string' || !password) {
        return res.status(400).json({ message: 'Login ID and password are required.' });
    }
    try {
        const { account, role } = database.findAccountForLogin(loginId.trim());
        if (account && account.password === password) {
            if (role === 'DEALER' && account.isRestricted) {
                return res.status(403).json({ message: 'Dealer account is currently restricted by Admin.' });
            }
            const token = jwt.sign({ id: account.id, role }, JWT_SECRET, { expiresIn: '1d' });
            const hydratedAccount = database.findAccountById(account.id, role.toLowerCase() + 's') || account;
            return res.json({ token, role, account: hydratedAccount });
        }
        res.status(401).json({ message: 'Invalid credentials.' });
    } catch (err) {
        res.status(500).json({ message: 'Login error.' });
    }
});

app.get('/api/auth/verify', authMiddleware, (req, res) => {
    const role = req.user.role;
    const table = role.toLowerCase() + 's';
    const account = database.findAccountById(req.user.id, table);
    if (!account) return res.status(404).json({ message: 'Account not found.' });
    if (role === 'DEALER' && account.isRestricted) {
        return res.status(403).json({ message: 'Dealer account is currently restricted by Admin.' });
    }
    res.json({ account, role });
});

// --- PUBLIC DATA ---
app.get('/api/games', (req, res) => {
    const authHeader = req.headers.authorization;
    let isAdmin = false;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
            const token = authHeader.split(' ')[1];
            const decoded = jwt.verify(token, JWT_SECRET);
            if (decoded.role === 'ADMIN') isAdmin = true;
        } catch (e) {}
    }
    const allGames = database.getAllFromTable('games');
    if (isAdmin) {
        res.json(allGames);
    } else {
        res.json(allGames.filter(g => g.isVisible !== false));
    }
});

app.get('/api/draws/audits', (req, res) => {
    try {
        const limit = req.query.limit ? Number(req.query.limit) : 50;
        res.json(database.getPublicDrawAudits(limit));
    } catch (e) {
        res.status(500).json({ message: e.message || 'Failed to fetch draw audits.' });
    }
});

app.get('/api/draws/audits/:id/verify', (req, res) => {
    try {
        const verification = database.verifyDrawAudit(req.params.id);
        res.json(verification);
    } catch (e) {
        res.status(e.status || 400).json({ message: e.message || 'Verification failed.' });
    }
});

// --- PRIVATE DATA FEEDS (CURRENT DAILY CYCLE ONLY) ---
app.get('/api/admin/data', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    database.ensureCurrentMarketCycle();
    res.json({
        account: database.findAccountById(req.user.id, 'admins'),
        dealers: database.getAllFromTable('dealers', false),
        users: database.getAllFromTable('users', false),
        bets: database.getAllFromTable('bets'),
        limits: database.getAllNumberLimits(),
        cycleWindow: database.getActiveCycleWindow(),
        userRequests: database.getUserChangeRequests()
    });
});

app.get('/api/dealer/data', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    database.ensureCurrentMarketCycle();
    res.json({
        account: database.findAccountById(req.user.id, 'dealers'),
        users: database.findUsersByDealerId(req.user.id, { includeLedger: false }),
        bets: database.findBetsByDealerId(req.user.id),
        cycleWindow: database.getActiveCycleWindow(),
        userRequests: database.getUserChangeRequests({ dealerId: req.user.id })
    });
});

app.get('/api/user/data', authMiddleware, (req, res) => {
    if (req.user.role !== 'USER') return res.status(403).end();
    database.ensureCurrentMarketCycle();
    res.json({
        account: database.findAccountById(req.user.id, 'users'),
        bets: database.findBetsByUserId(req.user.id),
        cycleWindow: database.getActiveCycleWindow()
    });
});

// --- ON-DEMAND HISTORICAL LEDGERS & BETS BY DATE ---
app.get('/api/user/ledger', authMiddleware, (req, res) => {
    if (req.user.role !== 'USER') return res.status(403).end();
    try {
        const entries = database.getAccountLedgerEntries(req.user.id, 'USER', req.query);
        res.json({ entries, date: req.query.date || null });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/user/bets', authMiddleware, (req, res) => {
    if (req.user.role !== 'USER') return res.status(403).end();
    try {
        const bets = database.findBetsByUserId(req.user.id, req.query);
        res.json({ bets, date: req.query.date || null });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/dealer/ledger', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        const entries = database.getAccountLedgerEntries(req.user.id, 'DEALER', req.query);
        res.json({ entries, date: req.query.date || null });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/dealer/users/:id/ledger', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        const user = database.findUserByDealer(req.params.id, req.user.id);
        if (!user) return res.status(404).json({ message: 'Member account not found under your dealer node.' });
        const entries = database.getAccountLedgerEntries(user.id, 'USER', req.query);
        res.json({ entries, date: req.query.date || null, accountId: user.id });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/dealer/bets', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        const bets = database.findBetsByDealerId(req.user.id, req.query);
        res.json({ bets, date: req.query.date || null });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/ledger', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const entries = database.getAccountLedgerEntries(req.user.id, 'ADMIN', req.query);
        res.json({ entries, date: req.query.date || null });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/accounts/:type/:id/ledger', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const rawType = String(req.params.type || '').toLowerCase();
    if (rawType !== 'dealer' && rawType !== 'user' && rawType !== 'admin') {
        return res.status(400).json({ message: 'Invalid account type.' });
    }
    try {
        const table = rawType + 's';
        const acc = database.findAccountById(req.params.id, table, { includeLedger: false });
        if (!acc) return res.status(404).json({ message: 'Account not found.' });
        const entries = database.getAccountLedgerEntries(acc.id, rawType.toUpperCase(), req.query);
        res.json({ entries, date: req.query.date || null, accountId: acc.id, accountName: acc.name });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/bets', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const bets = database.getBetsByDate(req.query);
        res.json({ bets, date: req.query.date || null });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/dealers', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.queryAdminDealers(req.query));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/users', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.queryAdminUsers(req.query));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/bets/query', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.queryBetsPaginated({ ...req.query, role: 'ADMIN' }));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/exposure', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.getNumberExposureAlerts({ gameId: req.query.gameId || null }));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/dealer/users', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        res.json(database.queryDealerUsers(req.user.id, req.query));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/dealer/bets/query', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        res.json(database.queryBetsPaginated({ ...req.query, role: 'DEALER', accountId: req.user.id }));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/dealer/exposure', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        res.json(database.getNumberExposureAlerts({ dealerId: req.user.id, gameId: req.query.gameId || null }));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

// --- ADMIN MANAGEMENT ---
app.post('/api/admin/dealers', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const dealer = database.createDealer(req.body);
        res.status(201).json(dealer);
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.put('/api/admin/dealers/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const dealer = database.updateDealer(req.body, req.params.id);
        res.json(dealer);
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.put('/api/admin/users/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const user = database.updateUserByAdmin(req.body, req.params.id);
        res.json(user);
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.get('/api/admin/user-requests', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const requests = database.getUserChangeRequests({ status: req.query.status, dealerId: req.query.dealerId });
        res.json({ requests });
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.post('/api/admin/user-requests/:id/approve', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const result = database.approveUserChangeRequest(req.params.id, req.user.id, req.body?.adminNote || '');
        res.json({ success: true, ...result, message: 'Request approved and applied.' });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/user-requests/:id/reject', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const request = database.rejectUserChangeRequest(req.params.id, req.user.id, req.body?.adminNote || '');
        res.json({ success: true, request, message: 'Request rejected.' });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/topup/dealer', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const { dealerId, amount } = req.body || {};
    if (!dealerId || typeof dealerId !== 'string') {
        return res.status(400).json({ message: 'Dealer ID is required.' });
    }
    try {
        database.transferWalletFunds({
            fromId: req.user.id,
            fromType: 'ADMIN',
            toId: dealerId,
            toType: 'DEALER',
            amount,
            fromDesc: `Top-up: ${dealerId}`,
            toDesc: 'Admin Top-up'
        });
        res.json({ success: true });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/withdraw/dealer', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const { dealerId, amount } = req.body || {};
    if (!dealerId || typeof dealerId !== 'string') {
        return res.status(400).json({ message: 'Dealer ID is required.' });
    }
    try {
        database.transferWalletFunds({
            fromId: dealerId,
            fromType: 'DEALER',
            toId: req.user.id,
            toType: 'ADMIN',
            amount,
            fromDesc: 'Admin Withdrawal',
            toDesc: `Withdrawal: ${dealerId}`
        });
        res.json({ success: true });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/second-wallet/report', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.getSecondWalletReport(req.query));
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.post('/api/admin/second-wallet/transfer', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const { amount } = req.body || {};
    try {
        const account = database.transferFromSecondWallet(req.user.id, amount);
        res.json({ success: true, account });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/game-wallet/transfer', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const { amount } = req.body || {};
    try {
        const account = database.transferFromSecondWallet(req.user.id, amount);
        res.json({ success: true, account });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/secret-wallet/transfer', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const { amount } = req.body || {};
    try {
        const account = database.transferFromSecondWallet(req.user.id, amount);
        res.json({ success: true, account });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/commission-wallet/transactions', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json({ transactions: database.getCommissionWalletTransactions(req.query) });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/commission-wallet/transfer', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    const { amount } = req.body || {};
    try {
        const account = database.transferFromCommissionWallet(req.user.id, amount);
        res.json({ success: true, account });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/summary', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.getFinancialSummary(req.query));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/number-summary', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        res.json(database.getNumberStakeSummary(req.query));
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/games/:id/close-market', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.closeMarketManually(req.params.id);
        res.json(game);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/games/:id/reopen-market', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.reopenMarketManually(req.params.id);
        res.json(game);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/games/:id/auto-draw', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const result = database.executeAutomatedDrawForGame(req.params.id, req.user.id);
        res.json(result);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/admin/games/:id/declare-winner', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const result = database.executeAutomatedDrawForGame(req.params.id, req.user.id);
        res.json(result);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.put('/api/admin/games/:id/update-winner', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.updateWinningNumber(req.params.id, req.body.newWinningNumber);
        res.json(game);
    } catch (e) { res.status(e.status || 403).json({ message: e.message }); }
});

app.post('/api/admin/games/:id/approve-payouts', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.approvePayoutsForGame(req.params.id, req.user.id);
        res.json(game);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.put('/api/admin/games/:id/toggle-visibility', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.toggleGameVisibility(req.params.id);
        res.json(game);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.put('/api/admin/accounts/:type/:id/toggle-restriction', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const acc = database.toggleAccountRestrictionByAdmin(req.params.id, req.params.type);
        res.json(acc);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.get('/api/admin/limits', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    res.json(database.getAllNumberLimits());
});

app.post('/api/admin/limits', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const limit = database.saveNumberLimit(req.body || {});
        res.json(limit);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.delete('/api/admin/limits/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        database.deleteNumberLimit(req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.put('/api/admin/games/:id/draw-time', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.updateGameDrawTime(req.params.id, (req.body || {}).newDrawTime);
        res.json(game);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.put('/api/admin/games/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).end();
    try {
        const game = database.updateGame(req.params.id, req.body || {});
        res.json(game);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

// --- DEALER MANAGEMENT ---
const requireActiveDealer = (req, res, next) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    const dealer = database.findAccountById(req.user.id, 'dealers', { includeLedger: false });
    if (!dealer) return res.status(404).json({ message: 'Dealer account not found.' });
    if (dealer.isRestricted) {
        return res.status(403).json({ message: 'Dealer account is currently restricted by Admin.' });
    }
    req.dealerAccount = dealer;
    next();
};

app.get('/api/dealer/user-requests', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    try {
        const requests = database.getUserChangeRequests({ dealerId: req.user.id, status: req.query.status });
        res.json({ requests });
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.post('/api/dealer/user-requests/:id/cancel', authMiddleware, requireActiveDealer, (req, res) => {
    try {
        const request = database.cancelUserChangeRequest(req.params.id, req.user.id);
        res.json({ success: true, request, message: 'Pending request cancelled.' });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/dealer/users', authMiddleware, requireActiveDealer, (req, res) => {
    const { userData, initialDeposit } = req.body || {};
    try {
        const request = database.submitCreateUserRequest(userData, req.user.id, initialDeposit);
        res.status(202).json({
            status: 'PENDING_APPROVAL',
            request,
            message: 'New user request sent to Admin for approval.'
        });
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.put('/api/dealer/users/:id', authMiddleware, requireActiveDealer, (req, res) => {
    try {
        const request = database.submitUpdateUserRequest(req.body || {}, req.params.id, req.user.id);
        res.status(202).json({
            status: 'PENDING_APPROVAL',
            request,
            message: 'User edit request sent to Admin for approval.'
        });
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

app.delete('/api/dealer/users/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'DEALER') return res.status(403).end();
    return res.status(403).json({ message: 'User deletion is disabled in the Dealer Panel.' });
});

app.post('/api/dealer/topup/user', authMiddleware, requireActiveDealer, (req, res) => {
    const { userId, amount } = req.body || {};
    if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ message: 'User ID is required.' });
    }
    try {
        const user = database.findUserByDealer(userId, req.user.id);
        if (!user) return res.status(404).json({ message: 'Member account not found under your dealer node.' });
        database.transferWalletFunds({
            fromId: req.user.id,
            fromType: 'DEALER',
            toId: user.id,
            toType: 'USER',
            amount,
            fromDesc: `User Deposit: ${user.id}`,
            toDesc: 'Dealer Deposit'
        });
        res.json({ success: true });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/dealer/withdraw/user', authMiddleware, requireActiveDealer, (req, res) => {
    const { userId, amount } = req.body || {};
    if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ message: 'User ID is required.' });
    }
    try {
        const user = database.findUserByDealer(userId, req.user.id);
        if (!user) return res.status(404).json({ message: 'Member account not found under your dealer node.' });
        database.transferWalletFunds({
            fromId: user.id,
            fromType: 'USER',
            toId: req.user.id,
            toType: 'DEALER',
            amount,
            fromDesc: 'Dealer Cash-out',
            toDesc: `User Payout: ${user.id}`
        });
        res.json({ success: true });
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.put('/api/dealer/users/:id/toggle-restriction', authMiddleware, requireActiveDealer, (req, res) => {
    try {
        const user = database.toggleUserRestrictionByDealer(req.params.id, req.user.id);
        res.json(user);
    } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
});

app.post('/api/dealer/bets/bulk', authMiddleware, requireActiveDealer, (req, res) => {
    const { userId, gameId, betGroups } = req.body || {};
    if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ message: 'User ID is required.' });
    }
    try {
        const user = database.findUserByDealer(userId, req.user.id);
        if (!user) return res.status(404).json({ message: 'Member account not found under your dealer node.' });
        const result = database.placeBulkBets(user.id, gameId, betGroups, 'DEALER');
        res.status(201).json(result);
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

// --- USER ACTIONS ---
app.post('/api/user/bets', authMiddleware, (req, res) => {
    if (req.user.role !== 'USER') return res.status(403).end();
    const { gameId, betGroups } = req.body || {};
    try {
        const result = database.placeBulkBets(req.user.id, gameId, betGroups, 'USER');
        res.status(201).json(result);
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

// --- GEMINI BACKDROP GENERATION WITH SECURE ENVIRONMENT API KEY ---
app.post('/api/gemini/backdrop', async (req, res) => {
    try {
        const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY || process.env.VITE_API_KEY;
        if (!apiKey) {
            return res.status(400).json({ error: "Gemini API Key is missing on the server. Please configure it in Settings." });
        }

        const ai = new GoogleGenAI({
            apiKey: apiKey,
            httpOptions: {
                headers: {
                    'User-Agent': 'aistudio-build',
                }
            }
        });

        const resp = await ai.models.generateContent({
            model: 'gemini-2.5-flash-image',
            contents: "Cinematic medium camera shot of a dark high class glass lottery television studio with scanning neon grids, 4k resolution, ultra futuristic.",
            config: { 
                responseModalities: ['IMAGE'],
                imageConfig: { aspectRatio: "16:9" } 
            }
        });

        const parts = resp.candidates?.[0]?.content?.parts;
        let imageUri = null;
        if (parts) {
            for (const p of parts) {
                if (p.inlineData?.data) {
                    imageUri = `data:${p.inlineData.mimeType || 'image/png'};base64,${p.inlineData.data}`;
                    break;
                }
            }
        }

        if (imageUri) {
            res.json({ backdrop: imageUri });
        } else {
            res.status(500).json({ error: "Failed to parse image from Gemini response parts." });
        }
    } catch (e) {
        console.error("Gemini server-side image generation failed: ", e);
        res.status(500).json({ error: e.message || "Failed to generate AI backdrop." });
    }
});

// --- HEALTH CHECK ---
app.get('/api/health', (req, res) => {
    res.json({ 
        status: systemError ? 'DEGRADED' : 'OPERATIONAL', 
        warning: systemWarning,
        message: systemError || "Node synchronization complete." 
    });
});

// --- FRONTEND STATIC SERVING ---
const fs = require('fs');
const path = require('path');
const distDir = path.join(__dirname, '../dist');
const distIndexPath = path.join(distDir, 'index.html');

if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
}

// Fallback all non-API GET requests to index.html for client side routing
app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ message: 'API endpoint not found.' });
    }
    if (fs.existsSync(distIndexPath)) {
        return res.sendFile(distIndexPath);
    }
    return res.status(200).send('Backend running. Build frontend with "npm run build" to serve static files.');
});

const PORT = process.env.PORT || 3005;
const server = app.listen(PORT, () => {
    console.log(`[SERVER] Aklasbela Nexus active on port ${PORT}`);
    if (systemWarning) console.warn(`[SERVER] ${systemWarning}`);
    if (systemError) console.error(`[SERVER] CRITICAL: ${systemError}`);
});

const gracefulShutdown = (signal) => {
    console.log(`[SERVER] Received ${signal}, shutting down cleanly...`);
    server.close(() => {
        database.close();
        process.exit(0);
    });
    setTimeout(() => {
        database.close();
        process.exit(0);
    }, 1500).unref();
};

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
