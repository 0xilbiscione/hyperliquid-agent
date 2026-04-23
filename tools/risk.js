/**
 * Risk Management — position sizing, leverage calculation, portfolio health.
 */
import { config } from "../config.js";
import { log } from "../logger.js";

/**
 * Calculate optimal position size based on risk parameters.
 * @param {number} accountValue - Total account value in USD
 * @param {number} entryPrice - Planned entry price
 * @param {number} stopLossPrice - Planned stop loss price
 * @param {number} confidence - AI confidence score (0-1)
 * @param {object} regime - Regime detection result
 * @returns {object} { size, leverage, riskPct, riskUsd }
 */
export function calculatePositionSize(accountValue, entryPrice, stopLossPrice, confidence, regime) {
  const t = config.trading;

  // Distance to stop loss
  const stopDistance = Math.abs(entryPrice - stopLossPrice);
  const stopDistancePct = stopDistance / entryPrice;

  // Dynamic risk % based on confidence and regime
  const confidenceFactor = Math.max(0.2, Math.min(1.0, confidence));
  const regimeFactor = regimeRegimeFactor(regime);
  const riskPct = t.minRiskPct + (t.maxRiskPct - t.minRiskPct) * confidenceFactor * regimeFactor;

  // Dollar amount at risk
  const riskUsd = accountValue * (riskPct / 100);

  // Position size = risk_usd / (stop_distance_pct * leverage)
  // We solve for: position_size * leverage * stop_distance_pct = risk_usd
  // Dynamic leverage: higher conviction + clear trend = more leverage
  const leverage = calculateLeverage(confidence, regime, stopDistancePct);

  // Position notional value
  const positionValue = riskUsd / (stopDistancePct * leverage / 100);
  const size = positionValue / entryPrice;

  return {
    size: parseFloat(size.toFixed(4)),
    leverage: Math.round(leverage),
    riskPct: parseFloat(riskPct.toFixed(2)),
    riskUsd: parseFloat(riskUsd.toFixed(2)),
    positionValue: parseFloat(positionValue.toFixed(2)),
    stopDistancePct: parseFloat((stopDistancePct * 100).toFixed(2)),
  };
}

/**
 * Calculate dynamic leverage based on market conditions.
 */
function calculateLeverage(confidence, regime, stopDistancePct) {
  const t = config.trading;

  // Base leverage from config
  let leverage = t.defaultLeverage;

  // Confidence multiplier
  leverage *= (0.5 + confidence * 1.0); // 0.5x at 0 confidence, 1.5x at 1.0

  // Regime multiplier
  const regimeMult = regimeLeverageMultiplier(regime);
  leverage *= regimeMult;

  // Volatility adjustment — high vol = lower leverage
  if (stopDistancePct > 0.05) {
    leverage *= 0.7; // Wide stops need lower leverage
  } else if (stopDistancePct < 0.01) {
    leverage *= 1.3; // Tight stops allow higher leverage
  }

  // Clamp to allowed range
  return Math.max(t.minLeverage, Math.min(t.maxLeverage, Math.round(leverage)));
}

/**
 * Regime quality factor (0.5-1.0) — how favorable the regime is for risking capital.
 */
function regimeRegimeFactor(regime) {
  switch (regime?.recommendedStrategy) {
    case "trend_follow": return 1.0;    // Best conditions — full risk
    case "breakout":     return 0.9;    // Good but risk of fake-out
    case "mean_reversion": return 0.8;  // Decent but requires precision
    case "bid_ask":      return 0.7;    // Choppy — reduce risk
    case "wait_for_breakout": return 0.5; // Uncertain — minimal risk
    default:             return 0.6;
  }
}

/**
 * Regime leverage multiplier (0.6-1.2x).
 */
function regimeLeverageMultiplier(regime) {
  switch (regime?.recommendedStrategy) {
    case "trend_follow": return 1.2;     // Trends support higher leverage
    case "breakout":     return 1.0;     // Neutral
    case "mean_reversion": return 0.8;   // Lower leverage for precision entries
    case "bid_ask":      return 0.7;     // Choppy — reduce leverage
    case "wait_for_breakout": return 0.6; // Wait — minimal leverage
    default:             return 0.8;
  }
}

/**
 * Calculate stop loss price from entry.
 */
export function calcStopLoss(entryPrice, side, stopPct) {
  const pct = stopPct || config.trading.stopLossPct;
  return side === "long"
    ? entryPrice * (1 - pct / 100)
    : entryPrice * (1 + pct / 100);
}

/**
 * Calculate take profit price from entry.
 */
export function calcTakeProfit(entryPrice, side, tpPct) {
  const pct = tpPct || config.trading.takeProfitPct;
  return side === "long"
    ? entryPrice * (1 + pct / 100)
    : entryPrice * (1 - pct / 100);
}

/**
 * Calculate trailing stop price from peak.
 */
export function calcTrailingStop(peakPrice, side, trailPct) {
  const pct = trailPct || config.trading.trailingStopPct;
  return side === "long"
    ? peakPrice * (1 - pct / 100)
    : peakPrice * (1 + pct / 100);
}

/**
 * Check if the portfolio is healthy for new trades.
 * @param {object} accountInfo - Account state from getAccountInfo()
 * @param {Array} recentFills - Recent trade history
 * @returns {object} { healthy, reason }
 */
export function checkPortfolioHealth(accountInfo, recentFills = []) {
  const t = config.trading;
  const { accountValue, totalRawUsd } = accountInfo;

  // Check daily PnL
  const today = new Date().toDateString();
  const todayFills = recentFills.filter(f => new Date(f.time).toDateString() === today);
  const todayPnl = todayFills.reduce((sum, f) => sum + (f.closedPnl || 0), 0);
  const dailyLossPct = accountValue > 0 ? (Math.abs(Math.min(0, todayPnl)) / accountValue) * 100 : 0;

  if (dailyLossPct > t.maxDailyLossPct) {
    return {
      healthy: false,
      reason: `Daily loss ${dailyLossPct.toFixed(1)}% exceeds max ${t.maxDailyLossPct}% — cooling down`,
      dailyPnl: todayPnl,
      dailyLossPct,
    };
  }

  // Check drawdown (compare to peak account value — tracked in state)
  // This is handled at the agent level with peak tracking

  // Check available margin
  if (accountValue <= 0) {
    return { healthy: false, reason: "Account value is zero or negative" };
  }

  return {
    healthy: true,
    dailyPnl: todayPnl,
    dailyLossPct: parseFloat(dailyLossPct.toFixed(2)),
    accountValue,
  };
}

/**
 * Calculate Risk:Reward ratio for a trade setup.
 */
export function calcRiskReward(entryPrice, stopLoss, takeProfit, side) {
  const risk = Math.abs(entryPrice - stopLoss);
  const reward = Math.abs(takeProfit - entryPrice);
  if (risk === 0) return null;
  return {
    risk,
    reward,
    ratio: parseFloat((reward / risk).toFixed(2)),
    minWinRate: parseFloat((1 / (1 + reward / risk) * 100).toFixed(1)),
  };
}
