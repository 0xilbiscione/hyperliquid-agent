import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const USER_CONFIG_PATH = path.join(__dirname, "user-config.json");

const u = fs.existsSync(USER_CONFIG_PATH)
  ? JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8"))
  : {};

// Apply env vars from user-config if not already in env
if (u.hyperliquidBaseUrl)  process.env.HYPERLIQUID_BASE_URL  ||= u.hyperliquidBaseUrl;
if (u.hyperliquidInfoUrl)  process.env.HYPERLIQUID_INFO_URL    ||= u.hyperliquidInfoUrl;
if (u.hyperliquidExchangeUrl) process.env.HYPERLIQUID_EXCHANGE_URL ||= u.hyperliquidExchangeUrl;
if (u.hyperliquidPrivateKey) process.env.HYPERLIQUID_PRIVATE_KEY ||= u.hyperliquidPrivateKey;
if (u.hyperliquidWallet)    process.env.HYPERLIQUID_WALLET      ||= u.hyperliquidWallet;
if (u.llmBaseUrl) process.env.LLM_BASE_URL      ||= u.llmBaseUrl;
if (u.llmApiKey)  process.env.LLM_API_KEY       ||= u.llmApiKey;
if (u.llmModel)   process.env.LLM_MODEL         ||= u.llmModel;
if (u.dryRun !== undefined) process.env.DRY_RUN = String(u.dryRun);

export const config = {
  // ─── Trading ─────────────────────────────────
  trading: {
    coins:           u.coins           ?? ["BTC", "SOL"],
    maxPositions:    u.maxPositions    ?? 3,
    maxLeverage:     u.maxLeverage     ?? 10,
    minLeverage:     u.minLeverage     ?? 1,
    defaultLeverage: u.defaultLeverage ?? 5,
    // Risk
    maxRiskPct:      u.maxRiskPct      ?? 5,     // max % of account per trade
    minRiskPct:      u.minRiskPct      ?? 1,     // min % of account per trade
    stopLossPct:     u.stopLossPct     ?? 3,     // % from entry to stop loss
    takeProfitPct:   u.takeProfitPct   ?? 6,     // % from entry to take profit
    trailingTriggerPct: u.trailingTriggerPct ?? 3,  // activate trailing at X% PnL
    trailingStopPct:    u.trailingStopPct    ?? 1.5, // close when drops X% from peak
    maxDailyLossPct: u.maxDailyLossPct ?? 10,    // stop trading if daily loss > X%
    maxDrawdownPct:  u.maxDrawdownPct  ?? 25,    // halt if total drawdown > X%
  },

  // ─── Cooldowns — DISABLED ──────────────────
  cooldowns: {
    tradeCooldownMs:   0,
    cycleToolLimit:    0,
    testMode:          true,
  },

  // ─── Market Data ─────────────────────────────
  market: {
    timeframes:      u.timeframes      ?? ["15m", "1h", "4h"],
    primaryTF:       u.primaryTF       ?? "15m",
    trendTF:         u.trendTF         ?? "1h",
    macroTF:         u.macroTF         ?? "4h",
    candleCount:     u.candleCount     ?? 100,
    fundingIntervalHrs: u.fundingIntervalHrs ?? 1,
  },

  // ─── Strategy ────────────────────────────────
  strategy: {
    style:           u.style           ?? "hybrid",  // hybrid | trend | mean_revert | breakout
    minConfidence:   u.minConfidence   ?? 0.65,      // minimum AI confidence to trade
    regimeCheckMin:  u.regimeCheckMin  ?? 20,        // min candles for regime detection
  },

  // ─── Scheduling ──────────────────────────────
  schedule: {
    screeningIntervalMin:  u.screeningIntervalMin  ?? 5,
    managementIntervalSec: u.managementIntervalSec ?? 60,
    healthCheckIntervalMin: u.healthCheckIntervalMin ?? 30,
  },

  // ─── LLM Settings ────────────────────────────
  llm: {
    temperature:     u.temperature     ?? 0.3,
    maxTokens:       u.maxTokens       ?? 4096,
    maxSteps:        u.maxSteps        ?? 20,
    model:           u.llmModel        ?? process.env.LLM_MODEL ?? "deepseek/deepseek-v3.2",
  },

  // ─── Telegram ────────────────────────────────
  telegram: {
    chatId:          u.telegramChatId  ?? process.env.TELEGRAM_CHAT_ID ?? null,
  },

  // ─── Coins (HyperLiquid asset metadata) ──────
  coins: {
    BTC: { name: "BTC",  index: 3,  minMove: 1,    tickSize: 1 },
    SOL: { name: "SOL",  index: 0,  minMove: 0.01, tickSize: 0.01 },
  },
};

/**
 * Reload user-config.json at runtime (called after evolution)
 */
export function reloadConfig() {
  if (!fs.existsSync(USER_CONFIG_PATH)) return;
  try {
    const fresh = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8"));
    const t = config.trading;
    if (fresh.stopLossPct      != null) t.stopLossPct      = fresh.stopLossPct;
    if (fresh.takeProfitPct    != null) t.takeProfitPct    = fresh.takeProfitPct;
    if (fresh.trailingTriggerPct != null) t.trailingTriggerPct = fresh.trailingTriggerPct;
    if (fresh.trailingStopPct    != null) t.trailingStopPct    = fresh.trailingStopPct;
    if (fresh.maxRiskPct       != null) t.maxRiskPct       = fresh.maxRiskPct;
    if (fresh.minRiskPct       != null) t.minRiskPct       = fresh.minRiskPct;
    if (fresh.maxLeverage      != null) t.maxLeverage      = fresh.maxLeverage;
    if (fresh.maxDailyLossPct  != null) t.maxDailyLossPct  = fresh.maxDailyLossPct;
    if (fresh.minConfidence    != null) config.strategy.minConfidence = fresh.minConfidence;
    if (fresh.screeningIntervalMin != null) config.schedule.screeningIntervalMin = fresh.screeningIntervalMin;
    if (fresh.managementIntervalSec != null) config.schedule.managementIntervalSec = fresh.managementIntervalSec;
    // Cooldowns are permanently disabled — no reload
  } catch { /* ignore */ }
}
