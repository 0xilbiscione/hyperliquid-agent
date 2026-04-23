/**
 * Persistent State Management — tracks open positions, PnL, peaks.
 * Dual-write: JSON (legacy) + SQLite (analytics).
 */
import fs from "fs";
import Database from "better-sqlite3";
import { log } from "./logger.js";

const STATE_FILE = "./state.json";
const DB_FILE = "./hyperliquid.db";

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS positions (
    id TEXT PRIMARY KEY,
    coin TEXT NOT NULL,
    side TEXT NOT NULL,
    entry_price REAL,
    size REAL,
    leverage INTEGER,
    entry_time TEXT,
    status TEXT DEFAULT 'OPEN',
    exit_price REAL,
    exit_time TEXT,
    exit_reason TEXT,
    pnl_usd REAL,
    pnl_pct REAL,
    peak_pnl_pct REAL DEFAULT 0,
    trailing_active INTEGER DEFAULT 0,
    metadata TEXT
  );

  CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    position_id TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    mark_price REAL,
    pnl_usd REAL,
    pnl_pct REAL,
    in_range INTEGER
  );

  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    coin TEXT,
    side TEXT,
    entry_price REAL,
    exit_price REAL,
    size REAL,
    leverage INTEGER,
    pnl_usd REAL,
    pnl_pct REAL,
    reason TEXT,
    regime TEXT,
    strategy TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

function load() {
  if (!fs.existsSync(STATE_FILE)) {
    return { positions: {}, peakAccountValue: 0, lastUpdated: null };
  }
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { positions: {}, peakAccountValue: 0 };
  }
}

function save(state) {
  try {
    state.lastUpdated = new Date().toISOString();
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });

    // Sync to SQLite
    const upsert = db.prepare(`
      INSERT OR REPLACE INTO positions (id, coin, side, entry_price, size, leverage, entry_time, status, exit_price, exit_time, exit_reason, pnl_usd, pnl_pct, peak_pnl_pct, trailing_active, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const syncTx = db.transaction((positions) => {
      for (const [id, p] of Object.entries(positions)) {
        upsert.run(
          id, p.coin, p.side, p.entryPrice || 0, p.size || 0, p.leverage || 1,
          p.timestamp ? new Date(p.timestamp).toISOString() : null,
          p.closed ? 'CLOSED' : 'OPEN',
          p.exitPrice || null, p.exitTime || null, p.exitReason || null,
          p.pnlUsd || 0, p.pnlPct || 0, p.peakPnlPct || 0,
          p.trailingActive ? 1 : 0,
          JSON.stringify(p)
        );
      }
    });

    syncTx(state.positions || {});
  } catch (err) {
    log("state_error", `Failed to save state: ${err.message}`);
  }
}

/**
 * Track a new position.
 */
export function trackPosition({ coin, side, entryPrice, size, leverage, timestamp }) {
  const state = load();
  const id = `${coin}_${side}_${Date.now()}`;

  state.positions[id] = {
    id,
    coin,
    side,
    entryPrice,
    size,
    leverage,
    timestamp: timestamp || Date.now(),
    peakPnlPct: 0,
    trailingActive: false,
    closed: false,
    exitPrice: null,
    exitTime: null,
    exitReason: null,
    pnlUsd: 0,
    pnlPct: 0,
  };

  save(state);
  log("state", `Tracked new position: ${id} — ${side.toUpperCase()} ${coin} @ ${entryPrice} (${leverage}x)`);
  return id;
}

/**
 * Update position with live PnL data.
 */
export function updatePosition(coin, data) {
  const state = load();
  // Find open position for this coin
  const pos = Object.values(state.positions).find(p => p.coin === coin && !p.closed);
  if (!pos) return;

  let changed = false;

  // Track peak PnL
  if (data.pnlPct != null && data.pnlPct > (pos.peakPnlPct ?? 0)) {
    pos.peakPnlPct = data.pnlPct;
    changed = true;
  }

  // Activate trailing stop
  if (data.pnlPct != null && !pos.trailingActive && data.pnlPct >= (data.trailingTriggerPct || 3)) {
    pos.trailingActive = true;
    changed = true;
    log("state", `Trailing stop activated for ${coin} at ${data.pnlPct.toFixed(1)}%`);
  }

  pos.lastMarkPrice = data.markPrice;
  pos.lastPnlPct = data.pnlPct;
  pos.lastPnlUsd = data.pnlUsd;
  changed = true;

  if (changed) save(state);

  // Snapshot to SQLite
  try {
    db.prepare(`
      INSERT INTO snapshots (position_id, mark_price, pnl_usd, pnl_pct, in_range)
      VALUES (?, ?, ?, ?, 1)
    `).run(pos.id, data.markPrice || 0, data.pnlUsd || 0, data.pnlPct || 0);
  } catch { /* ignore */ }
}

/**
 * Mark a position as closed.
 */
export function markPositionClosed(coin, reason) {
  const state = load();
  const pos = Object.values(state.positions).find(p => p.coin === coin && !p.closed);
  if (!pos) return;

  pos.closed = true;
  pos.exitTime = new Date().toISOString();
  pos.exitReason = reason;

  save(state);
  log("state", `Position closed: ${coin} — ${reason}`);

  // Record to trades table
  try {
    db.prepare(`
      INSERT INTO trades (coin, side, entry_price, exit_price, size, leverage, pnl_usd, pnl_pct, reason, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      pos.coin, pos.side, pos.entryPrice, pos.lastMarkPrice || pos.entryPrice,
      pos.size, pos.leverage, pos.lastPnlUsd || 0, pos.lastPnlPct || 0,
      reason, new Date().toISOString()
    );
  } catch { /* ignore */ }
}

/**
 * Get tracked positions.
 */
export function getPositions(openOnly = false) {
  const state = load();
  const all = Object.values(state.positions);
  return openOnly ? all.filter(p => !p.closed) : all;
}

/**
 * Get position for a specific coin.
 */
export function getPosition(coin) {
  const state = load();
  return Object.values(state.positions).find(p => p.coin === coin && !p.closed) || null;
}

/**
 * Get state summary for agent prompt.
 */
export function getStateSummary() {
  const state = load();
  const open = Object.values(state.positions).filter(p => !p.closed);
  const closed = Object.values(state.positions).filter(p => p.closed);
  const winners = closed.filter(p => (p.pnlPct || 0) > 0);
  const losers = closed.filter(p => (p.pnlPct || 0) <= 0);

  return {
    openPositions: open.length,
    closedPositions: closed.length,
    totalTrades: closed.length,
    winRate: closed.length > 0 ? parseFloat((winners.length / closed.length * 100).toFixed(1)) : 0,
    avgWinPnl: winners.length > 0 ? parseFloat((winners.reduce((s, p) => s + (p.pnlPct || 0), 0) / winners.length).toFixed(2)) : 0,
    avgLossPnl: losers.length > 0 ? parseFloat((losers.reduce((s, p) => s + (p.pnlPct || 0), 0) / losers.length).toFixed(2)) : 0,
    totalPnlUsd: parseFloat(closed.reduce((s, p) => s + (p.pnlUsd || 0), 0).toFixed(2)),
    peakAccountValue: state.peakAccountValue || 0,
    open: open.map(p => ({
      coin: p.coin,
      side: p.side,
      entryPrice: p.entryPrice,
      size: p.size,
      leverage: p.leverage,
      currentPnlPct: p.lastPnlPct || 0,
      peakPnlPct: p.peakPnlPct || 0,
      trailingActive: p.trailingActive,
      age: p.timestamp ? Math.floor((Date.now() - p.timestamp) / 60000) + "m" : "?",
    })),
  };
}

/**
 * Update peak account value (for drawdown tracking).
 */
export function updatePeakAccountValue(value) {
  const state = load();
  if (value > (state.peakAccountValue || 0)) {
    state.peakAccountValue = value;
    save(state);
  }
}
