/**
 * Market Regime Detection — classifies current market state.
 * Used by the AI agent to select the optimal trading strategy.
 */
import { computeIndicators, ema, sma, atr } from "./technicals.js";

/**
 * Detect market regime from candle data.
 * @param {Array} candles - OHLCV candle array
 * @returns {object} regime analysis result
 */
export function detectRegime(candles) {
  if (!candles || candles.length < 30) {
    return { regime: "unknown", confidence: 0, reason: "Insufficient data" };
  }

  const indicators = computeIndicators(candles);
  if (!indicators) return { regime: "unknown", confidence: 0, reason: "Indicator computation failed" };

  const closes = candles.map(c => c.close);
  const currentPrice = closes[closes.length - 1];
  const { rsi, macd, bollinger, atr: atrVal, volume, emaBullish, emaBearish, priceAboveEma20, momentum10, momentum20 } = indicators;

  // ─── Volatility Assessment ─────────────────────────────────
  const atrPct = atrVal ? (atrVal / currentPrice) * 100 : 0;
  const bbWidth = bollinger ? bollinger.width * 100 : 0;
  const isHighVolatility = atrPct > 2 || bbWidth > 4;
  const isLowVolatility = atrPct < 0.5 && bbWidth < 1.5;

  // ─── Trend Strength ────────────────────────────────────────
  const emaSpread20_50 = indicators.ema20 && indicators.ema50
    ? Math.abs((indicators.ema20 - indicators.ema50) / indicators.ema50) * 100
    : 0;
  const isStrongTrend = emaSpread20_50 > 1 && (emaBullish || emaBearish);
  const isWeakTrend = emaSpread20_50 < 0.3;

  // ─── Regime Classification ─────────────────────────────────
  let regime = "ranging";
  let confidence = 0.5;
  const reasons = [];

  // 1. TRENDING — strong directional movement with EMA alignment
  if (isStrongTrend && Math.abs(momentum10) > 2 && volume?.volumeRatio > 0.8) {
    regime = emaBullish ? "trending_up" : "trending_down";
    confidence = Math.min(0.95, 0.6 + emaSpread20_50 * 0.1 + (volume?.volumeRatio > 1.5 ? 0.15 : 0));
    reasons.push(`EMA ${emaBullish ? "bullish" : "bearish"} alignment (${emaSpread20_50.toFixed(1)}% spread)`);
    reasons.push(`Momentum: ${momentum10.toFixed(1)}%`);
  }
  // 2. BREAKOUT — price breaking out of Bollinger Band with volume
  else if (bollinger && (bollinger.pctB > 1.0 || bollinger.pctB < 0) && volume?.volumeRatio > 1.3) {
    regime = bollinger.pctB > 1.0 ? "breakout_up" : "breakout_down";
    confidence = Math.min(0.9, 0.55 + volume.volumeRatio * 0.1);
    reasons.push(`BB breakout (pctB: ${bollinger.pctB.toFixed(2)})`);
    reasons.push(`Volume surge: ${volume.volumeRatio.toFixed(1)}x avg`);
  }
  // 3. RANGING — price bouncing within Bollinger Bands, weak trend
  else if (isWeakTrend && bollinger && bollinger.pctB > 0.2 && bollinger.pctB < 0.8) {
    regime = "ranging";
    confidence = 0.7 + (1 - emaSpread20_50) * 0.2;
    reasons.push(`Weak trend (EMA spread: ${emaSpread20_50.toFixed(1)}%)`);
    reasons.push(`Price mid-band (BB pctB: ${bollinger.pctB.toFixed(2)})`);
  }
  // 4. CONSOLIDATION — tight range, low volume, preparing for move
  else if (isLowVolatility && volume?.volumeRatio < 0.7) {
    regime = "consolidation";
    confidence = 0.65;
    reasons.push(`Low volatility (ATR: ${atrPct.toFixed(2)}%, BB width: ${bbWidth.toFixed(1)}%)`);
    reasons.push(`Volume drying up (${volume?.volumeRatio.toFixed(1)}x avg)`);
  }
  // 5. VOLATILE_CHOP — high volatility but no clear direction
  else if (isHighVolatility && !isStrongTrend) {
    regime = "volatile_chop";
    confidence = 0.6;
    reasons.push(`High volatility (ATR: ${atrPct.toFixed(2)}%)`);
    reasons.push(`No clear trend direction`);
  }

  // RSI context
  if (rsi > 70) reasons.push(`RSI overbought: ${rsi.toFixed(0)}`);
  else if (rsi < 30) reasons.push(`RSI oversold: ${rsi.toFixed(0)}`);

  // MACD context
  if (macd) {
    if (macd.histogram > 0 && macd.macd > macd.signal) reasons.push("MACD bullish");
    else if (macd.histogram < 0 && macd.macd < macd.signal) reasons.push("MACD bearish");
  }

  // ─── Strategy Recommendation ───────────────────────────────
  let recommendedStrategy;
  switch (regime) {
    case "trending_up":
    case "trending_down":
      recommendedStrategy = "trend_follow";
      break;
    case "breakout_up":
    case "breakout_down":
      recommendedStrategy = "breakout";
      break;
    case "ranging":
      recommendedStrategy = "mean_reversion";
      break;
    case "consolidation":
      recommendedStrategy = "wait_for_breakout";
      break;
    case "volatile_chop":
      recommendedStrategy = "bid_ask";
      break;
    default:
      recommendedStrategy = "trend_follow";
  }

  return {
    regime,
    confidence: parseFloat(confidence.toFixed(2)),
    recommendedStrategy,
    indicators: {
      rsi: rsi ? parseFloat(rsi.toFixed(1)) : null,
      atrPct: parseFloat(atrPct.toFixed(2)),
      bbWidth: parseFloat(bbWidth.toFixed(2)),
      emaSpread: parseFloat(emaSpread20_50.toFixed(2)),
      momentum10: parseFloat(momentum10.toFixed(2)),
      volumeRatio: volume?.volumeRatio ? parseFloat(volume.volumeRatio.toFixed(2)) : null,
    },
    reasons,
  };
}

/**
 * Multi-timeframe regime analysis.
 * Checks regime across 15m, 1h, 4h and returns consensus.
 */
export function multiTimeframeRegime(candleSets) {
  // candleSets: { "15m": [...], "1h": [...], "4h": [...] }
  const results = {};
  for (const [tf, candles] of Object.entries(candleSets)) {
    results[tf] = detectRegime(candles);
  }

  // Consensus: if 2+ timeframes agree, higher confidence
  const regimes = Object.values(results).map(r => r.regime);
  const counts = {};
  for (const r of regimes) counts[r] = (counts[r] || 0) + 1;
  const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];

  const alignment = dominant ? (dominant[1] / regimes.length) : 0;

  return {
    timeframes: results,
    consensus: dominant ? dominant[0] : "unknown",
    alignment: parseFloat(alignment.toFixed(2)),
    confidence: alignment > 0.8 ? 0.9 : alignment > 0.6 ? 0.7 : 0.5,
  };
}
