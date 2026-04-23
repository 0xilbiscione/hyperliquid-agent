/**
 * Market Data Aggregator — fetches multi-timeframe data + regime analysis.
 */
import { getRecentCandles, getAllMids, getFundingRates } from "./hyperliquid.js";
import { multiTimeframeRegime } from "./regime.js";
import { config } from "../config.js";
import { log } from "../logger.js";

/**
 * Get complete market data for a coin across all timeframes.
 */
export async function getMarketData(coin) {
  const m = config.market;
  const results = {};

  // Fetch candles for all timeframes in parallel
  const candlePromises = m.timeframes.map(async tf => {
    try {
      const candles = await getRecentCandles(coin, tf, m.candleCount);
      return { tf, candles, error: null };
    } catch (e) {
      log("warn", `Failed to fetch ${tf} candles for ${coin}: ${e.message}`);
      return { tf, candles: [], error: e.message };
    }
  });

  const [mids, funding, ...candleResults] = await Promise.all([
    getAllMids().catch(() => ({})),
    getFundingRates().catch(() => ({})),
    ...candlePromises,
  ]);

  const candleSets = {};
  for (const cr of candleResults) {
    candleSets[cr.tf] = cr.candles;
    results[cr.tf] = {
      candles: cr.candles,
      candleCount: cr.candles.length,
      error: cr.error,
    };
  }

  // Multi-timeframe regime detection
  const cleanCandleSets = {};
  for (const [tf, candles] of Object.entries(candleSets)) {
    if (candles.length >= 30) cleanCandleSets[tf] = candles;
  }

  const regimeResult = Object.keys(cleanCandleSets).length > 0
    ? multiTimeframeRegime(cleanCandleSets)
    : { consensus: "unknown", alignment: 0, confidence: 0, timeframes: {} };

  // Current price
  const currentPrice = parseFloat(mids[coin] || 0);
  const fundingInfo = funding[coin] || {};

  return {
    coin,
    currentPrice,
    funding: fundingInfo.funding || 0,
    openInterest: fundingInfo.openInterest || 0,
    dayVolume: fundingInfo.dayNtlVlm || 0,
    prevDayPrice: fundingInfo.prevDayPx || 0,
    dayChangePct: fundingInfo.prevDayPx
      ? parseFloat(((currentPrice - fundingInfo.prevDayPx) / fundingInfo.prevDayPx * 100).toFixed(2))
      : 0,
    timeframes: results,
    regime: regimeResult,
    timestamp: Date.now(),
  };
}

/**
 * Get market data for all configured coins.
 */
export async function scanAllMarkets() {
  const coins = config.trading.coins;
  log("info", `Scanning ${coins.length} markets: ${coins.join(", ")}`);

  const results = await Promise.allSettled(
    coins.map(coin => getMarketData(coin))
  );

  const markets = [];
  for (const r of results) {
    if (r.status === "fulfilled") markets.push(r.value);
    else log("error", `Market scan failed: ${r.reason}`);
  }

  return { markets, scanned: markets.length, total: coins.length };
}
