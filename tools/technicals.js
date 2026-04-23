/**
 * Technical Indicators — pure functions for market analysis.
 * Used by regime detection and AI decision-making.
 */

/**
 * Exponential Moving Average
 */
export function ema(data, period) {
  if (data.length < period) return null;
  const k = 2 / (period + 1);
  let ema = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < data.length; i++) {
    ema = data[i] * k + ema * (1 - k);
  }
  return ema;
}

/**
 * Simple Moving Average
 */
export function sma(data, period) {
  if (data.length < period) return null;
  const slice = data.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

/**
 * RSI (Relative Strength Index)
 */
export function rsi(closes, period = 14) {
  if (closes.length < period + 1) return 50;
  const changes = [];
  for (let i = 1; i < closes.length; i++) {
    changes.push(closes[i] - closes[i - 1]);
  }
  const recent = changes.slice(-period);
  let gains = 0, losses = 0;
  for (const c of recent) {
    if (c > 0) gains += c;
    else losses += Math.abs(c);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - (100 / (1 + rs));
}

/**
 * MACD (Moving Average Convergence Divergence)
 */
export function macd(closes, fast = 12, slow = 26, signal = 9) {
  if (closes.length < slow + signal) return null;
  const fastEma = ema(closes, fast);
  const slowEma = ema(closes, slow);
  if (fastEma === null || slowEma === null) return null;
  const macdLine = fastEma - slowEma;
  // Simplified signal line (would need historical MACD values for proper SMA)
  return { macd: macdLine, signal: macdLine * 0.9, histogram: macdLine * 0.1 };
}

/**
 * Bollinger Bands
 */
export function bollingerBands(closes, period = 20, stdDev = 2) {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / period;
  const std = Math.sqrt(variance);
  return {
    upper: mean + stdDev * std,
    middle: mean,
    lower: mean - stdDev * std,
    width: (2 * stdDev * std) / mean, // normalized width
    pctB: closes.length > 0 ? (closes[closes.length - 1] - (mean - stdDev * std)) / (2 * stdDev * std) : 0.5,
  };
}

/**
 * ATR (Average True Range)
 */
export function atr(highs, lows, closes, period = 14) {
  if (closes.length < period + 1) return null;
  const trueRanges = [];
  for (let i = 1; i < closes.length; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
    trueRanges.push(tr);
  }
  const recent = trueRanges.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / period;
}

/**
 * VWAP approximation (using typical price and volume)
 */
export function vwap(candles) {
  if (!candles || candles.length === 0) return null;
  let cumVP = 0, cumV = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    cumVP += tp * c.volume;
    cumV += c.volume;
  }
  return cumV > 0 ? cumVP / cumV : null;
}

/**
 * Volume analysis — compare recent volume to average.
 */
export function volumeAnalysis(candles, period = 20) {
  if (candles.length < period) return null;
  const volumes = candles.map(c => c.volume);
  const avgVol = sma(volumes, period);
  const recentVol = volumes.slice(-5).reduce((a, b) => a + b, 0) / 5;
  return {
    avgVolume: avgVol,
    recentVolume: recentVol,
    volumeRatio: avgVol > 0 ? recentVol / avgVol : 1,
    volumeTrend: recentVol > avgVol * 1.2 ? "increasing" : recentVol < avgVol * 0.8 ? "decreasing" : "stable",
  };
}

/**
 * Momentum — rate of change over N periods.
 */
export function momentum(closes, period = 10) {
  if (closes.length <= period) return 0;
  return ((closes[closes.length - 1] - closes[closes.length - 1 - period]) / closes[closes.length - 1 - period]) * 100;
}

/**
 * Compute all indicators for a set of candles.
 */
export function computeIndicators(candles) {
  if (!candles || candles.length < 20) return null;

  const closes = candles.map(c => c.close);
  const highs = candles.map(c => c.high);
  const lows = candles.map(c => c.low);

  const currentPrice = closes[closes.length - 1];

  return {
    price: currentPrice,
    ema9: ema(closes, 9),
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, Math.min(200, closes.length)),
    sma20: sma(closes, 20),
    rsi: rsi(closes),
    macd: macd(closes),
    bollinger: bollingerBands(closes),
    atr: atr(highs, lows, closes),
    vwap: vwap(candles),
    volume: volumeAnalysis(candles),
    momentum10: momentum(closes, 10),
    momentum20: momentum(closes, 20),
    // Price relative to EMAs
    priceAboveEma20: currentPrice > ema(closes, 20),
    priceAboveEma50: currentPrice > ema(closes, 50),
    priceAboveEma200: currentPrice > ema(closes, Math.min(200, closes.length)),
    // EMA alignment
    emaBullish: ema(closes, 9) > ema(closes, 20) && ema(closes, 20) > ema(closes, 50),
    emaBearish: ema(closes, 9) < ema(closes, 20) && ema(closes, 20) < ema(closes, 50),
  };
}
