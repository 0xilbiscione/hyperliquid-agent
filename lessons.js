/**
 * Learning System — records trade performance, derives lessons, evolves parameters.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { log } from "./logger.js";
import { config, reloadConfig } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const USER_CONFIG_PATH = path.join(__dirname, "user-config.json");
const LESSONS_FILE = path.join(__dirname, "lessons.json");

const MIN_EVOLVE_TRADES = 10;
const MAX_CHANGE_PER_STEP = 0.20;

function load() {
  if (!fs.existsSync(LESSONS_FILE)) {
    return { lessons: [], trades: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(LESSONS_FILE, "utf8"));
  } catch {
    return { lessons: [], trades: [] };
  }
}

function save(data) {
  fs.writeFileSync(LESSONS_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

/**
 * Record a trade's performance for learning.
 */
export async function recordPerformance(trade) {
  const data = load();

  const entry = {
    ...trade,
    recordedAt: new Date().toISOString(),
  };

  data.trades.push(entry);

  // Derive lesson from outcome
  const lesson = deriveLesson(entry);
  if (lesson) {
    data.lessons.push(lesson);
    log("lesson", lesson.rule);
  }

  save(data);

  // Evolve parameters every 10 trades
  if (data.trades.length % MIN_EVOLVE_TRADES === 0 && data.trades.length >= MIN_EVOLVE_TRADES) {
    const result = evolveParameters(data.trades);
    if (result?.changes && Object.keys(result.changes).length > 0) {
      reloadConfig();
      log("evolve", `Auto-evolved: ${JSON.stringify(result.changes)}`);
    }
  }
}

/**
 * Derive a lesson from a trade outcome.
 */
function deriveLesson(trade) {
  const pnlPct = trade.pnlPct || 0;

  // Only learn from significant outcomes
  if (Math.abs(pnlPct) < 1) return null;

  const isWin = pnlPct > 0;
  const tags = [];

  let rule = "";
  if (isWin && pnlPct > 5) {
    rule = `HIGH WIN: ${trade.coin} ${trade.side.toUpperCase()} @ ${trade.leverage}x in ${trade.regime || "unknown"} regime → +${pnlPct.toFixed(1)}% PnL. Reason: ${trade.reason || "N/A"}`;
    tags.push("big_win", trade.side, trade.regime || "unknown");
  } else if (isWin) {
    rule = `WIN: ${trade.coin} ${trade.side.toUpperCase()} @ ${trade.leverage}x → +${pnlPct.toFixed(1)}%. ${trade.reason || ""}`;
    tags.push("win", trade.side);
  } else if (pnlPct < -10) {
    rule = `BIG LOSS: ${trade.coin} ${trade.side.toUpperCase()} @ ${trade.leverage}x in ${trade.regime || "unknown"} regime → ${pnlPct.toFixed(1)}% PnL. Reason: ${trade.reason || "N/A"} — reduce leverage or tighten stops in this regime`;
    tags.push("big_loss", trade.side, trade.regime || "unknown");
  } else {
    rule = `LOSS: ${trade.coin} ${trade.side.toUpperCase()} @ ${trade.leverage}x → ${pnlPct.toFixed(1)}%. ${trade.reason || ""}`;
    tags.push("loss", trade.side);
  }

  return {
    id: Date.now(),
    rule,
    tags,
    pnlPct,
    coin: trade.coin,
    side: trade.side,
    leverage: trade.leverage,
    regime: trade.regime,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Evolve trading parameters based on trade history.
 */
function evolveParameters(trades) {
  if (trades.length < MIN_EVOLVE_TRADES) return null;

  const winners = trades.filter(t => (t.pnlPct || 0) > 0);
  const losers = trades.filter(t => (t.pnlPct || 0) < -3);

  if (winners.length < 2 && losers.length < 2) return null;

  const changes = {};
  const rationale = {};

  // ── 1. Stop Loss ──────────────────────────────────────────
  {
    const loserPnls = losers.map(t => t.pnlPct).filter(v => v != null);
    const current = config.trading.stopLossPct;

    if (loserPnls.length >= 3) {
      const avgLoss = loserPnls.reduce((a, b) => a + b, 0) / loserPnls.length;
      // If average loss is close to stop loss, stops are working but maybe too tight
      if (Math.abs(avgLoss) < current * 0.7) {
        // Stops rarely hit — could tighten for better risk management
        const target = Math.abs(avgLoss) * 1.3;
        const newVal = Math.max(1, Math.min(10, nudge(current, target, MAX_CHANGE_PER_STEP)));
        const rounded = parseFloat(newVal.toFixed(1));
        if (rounded < current) {
          changes.stopLossPct = rounded;
          rationale.stopLossPct = `Avg loss ${avgLoss.toFixed(1)}% — can tighten stops from ${current}% → ${rounded}%`;
        }
      } else if (Math.abs(avgLoss) > current * 1.5) {
        // Losses exceed stop loss — stops not triggering or slippage
        const target = Math.abs(avgLoss) * 0.8;
        const newVal = Math.max(1, Math.min(10, nudge(current, target, MAX_CHANGE_PER_STEP)));
        const rounded = parseFloat(newVal.toFixed(1));
        if (rounded > current) {
          changes.stopLossPct = rounded;
          rationale.stopLossPct = `Avg loss ${avgLoss.toFixed(1)}% exceeds current stop — adjusting from ${current}% → ${rounded}%`;
        }
      }
    }
  }

  // ── 2. Take Profit ────────────────────────────────────────
  {
    const winnerPnls = winners.map(t => t.pnlPct).filter(v => v != null);
    const current = config.trading.takeProfitPct;

    if (winnerPnls.length >= 3) {
      const avgWin = winnerPnls.reduce((a, b) => a + b, 0) / winnerPnls.length;
      // If winners consistently exceed TP, could let them run
      if (avgWin > current * 1.5) {
        const target = avgWin * 0.8;
        const newVal = Math.max(2, Math.min(20, nudge(current, target, MAX_CHANGE_PER_STEP)));
        const rounded = parseFloat(newVal.toFixed(1));
        if (rounded > current) {
          changes.takeProfitPct = rounded;
          rationale.takeProfitPct = `Avg winner ${avgWin.toFixed(1)}% — raising TP from ${current}% → ${rounded}%`;
        }
      } else if (avgWin < current * 0.5) {
        const target = avgWin * 1.3;
        const newVal = Math.max(2, Math.min(20, nudge(current, target, MAX_CHANGE_PER_STEP)));
        const rounded = parseFloat(newVal.toFixed(1));
        if (rounded < current) {
          changes.takeProfitPct = rounded;
          rationale.takeProfitPct = `Avg winner ${avgWin.toFixed(1)}% — lowering TP from ${current}% → ${rounded}%`;
        }
      }
    }
  }

  // ── 3. Max Risk Per Trade ─────────────────────────────────
  {
    const current = config.trading.maxRiskPct;
    const winRate = winners.length / trades.length;

    // If win rate > 60%, can risk more
    if (winRate > 0.6 && trades.length >= 10) {
      const target = current * 1.15;
      const newVal = Math.min(10, nudge(current, target, MAX_CHANGE_PER_STEP));
      const rounded = parseFloat(newVal.toFixed(1));
      if (rounded > current) {
        changes.maxRiskPct = rounded;
        rationale.maxRiskPct = `Win rate ${(winRate * 100).toFixed(0)}% — increasing max risk from ${current}% → ${rounded}%`;
      }
    }
    // If win rate < 35%, reduce risk
    else if (winRate < 0.35 && trades.length >= 10) {
      const target = current * 0.7;
      const newVal = Math.max(0.5, nudge(current, target, MAX_CHANGE_PER_STEP));
      const rounded = parseFloat(newVal.toFixed(1));
      if (rounded < current) {
        changes.maxRiskPct = rounded;
        rationale.maxRiskPct = `Win rate ${(winRate * 100).toFixed(0)}% — reducing max risk from ${current}% → ${rounded}%`;
      }
    }
  }

  // ── 4. Max Leverage ──────────────────────────────────────
  {
    const current = config.trading.maxLeverage;
    const highLeverageTrades = trades.filter(t => (t.leverage || 0) >= 7);
    const highLeverageWinRate = highLeverageTrades.length > 0
      ? highLeverageTrades.filter(t => (t.pnlPct || 0) > 0).length / highLeverageTrades.length
      : 0;

    if (highLeverageTrades.length >= 3 && highLeverageWinRate < 0.3) {
      const newVal = Math.max(3, current - 2);
      changes.maxLeverage = newVal;
      rationale.maxLeverage = `High leverage (${current}x+) win rate ${(highLeverageWinRate * 100).toFixed(0)}% — reducing max from ${current}x → ${newVal}x`;
    } else if (highLeverageWinRate > 0.7 && highLeverageTrades.length >= 5) {
      const newVal = Math.min(15, current + 2);
      changes.maxLeverage = newVal;
      rationale.maxLeverage = `High leverage win rate ${(highLeverageWinRate * 100).toFixed(0)}% — increasing max from ${current}x → ${newVal}x`;
    }
  }

  if (Object.keys(changes).length === 0) return { changes: {}, rationale: {} };

  // Persist
  let userConfig = {};
  if (fs.existsSync(USER_CONFIG_PATH)) {
    try { userConfig = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8")); } catch { /**/ }
  }
  Object.assign(userConfig, changes);
  userConfig._lastEvolved = new Date().toISOString();
  userConfig._tradesAtEvolution = trades.length;
  fs.writeFileSync(USER_CONFIG_PATH, JSON.stringify(userConfig, null, 2));

  // Add evolution lesson
  const data = load();
  data.lessons.push({
    id: Date.now(),
    rule: `[AUTO-EVOLVED @ ${trades.length} trades] ${Object.entries(changes).map(([k, v]) => `${k}=${v}`).join(", ")} — ${Object.values(rationale).join("; ")}`,
    tags: ["evolution", "config_change"],
    createdAt: new Date().toISOString(),
  });
  save(data);

  return { changes, rationale };
}

/**
 * Get formatted lessons for agent prompt.
 */
export function getLessonsForPrompt({ limit = 10 } = {}) {
  const data = load();
  const lessons = data.lessons.slice(-limit);
  return lessons.map(l => `• ${l.rule}`).join("\n") || "No lessons yet — trade more to start learning.";
}

/**
 * Get performance summary.
 */
export function getPerformanceSummary() {
  const data = load();
  const trades = data.trades;
  if (trades.length === 0) return null;

  const winners = trades.filter(t => (t.pnlPct || 0) > 0);
  const losers = trades.filter(t => (t.pnlPct || 0) <= 0);
  const totalPnl = trades.reduce((s, t) => s + (t.pnlUsd || 0), 0);

  return {
    totalTrades: trades.length,
    winRate: parseFloat((winners.length / trades.length * 100).toFixed(1)),
    avgWinPnl: winners.length > 0 ? parseFloat((winners.reduce((s, t) => s + (t.pnlPct || 0), 0) / winners.length).toFixed(2)) : 0,
    avgLossPnl: losers.length > 0 ? parseFloat((losers.reduce((s, t) => s + (t.pnlPct || 0), 0) / losers.length).toFixed(2)) : 0,
    totalPnlUsd: parseFloat(totalPnl.toFixed(2)),
    bestTrade: trades.length > 0 ? parseFloat(Math.max(...trades.map(t => t.pnlPct || 0)).toFixed(2)) : 0,
    worstTrade: trades.length > 0 ? parseFloat(Math.min(...trades.map(t => t.pnlPct || 0)).toFixed(2)) : 0,
    avgLeverage: parseFloat((trades.reduce((s, t) => s + (t.leverage || 1), 0) / trades.length).toFixed(1)),
  };
}

// ─── Helpers ─────────────────────────────────────────────────

function nudge(current, target, maxChange) {
  const delta = target - current;
  const maxDelta = current * maxChange;
  if (Math.abs(delta) <= maxDelta) return target;
  return current + Math.sign(delta) * maxDelta;
}
