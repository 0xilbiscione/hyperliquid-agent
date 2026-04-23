import dotenv from "dotenv";
import { fileURLToPath } from "url";
import path from "path";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

import cron from "node-cron";
import readline from "readline";
import fs from "fs";
import { agentLoop } from "./agent.js";
import { log } from "./logger.js";
import { getAccountInfo, getAllMids } from "./tools/hyperliquid.js";
import { scanAllMarkets } from "./tools/market.js";
import { config, reloadConfig } from "./config.js";
import { getPositions, updatePosition, updatePeakAccountValue, getStateSummary } from "./state.js";
import { checkPortfolioHealth, calcStopLoss, calcTakeProfit, calcTrailingStop, calcRiskReward } from "./tools/risk.js";
import { getFills } from "./tools/hyperliquid.js";
import { sendMessage, sendMarkdown, startPolling, stopPolling, isEnabled as telegramEnabled } from "./telegram.js";
import { getLessonsForPrompt, getPerformanceSummary } from "./lessons.js";

log("startup", "HyperLiquid Autonomous AI Agent starting...");
log("startup", `Mode: ${process.env.DRY_RUN === "true" ? "DRY RUN" : "LIVE"}`);
log("startup", `Network: ${process.env.HYPERLIQUID_BASE_URL?.includes("testnet") ? "TESTNET" : "MAINNET"}`);
log("startup", `Model: ${config.llm.model}`);
log("startup", `Coins: ${config.trading.coins.join(", ")}`);
log("startup", `Max Leverage: ${config.trading.maxLeverage}x | Risk: ${config.trading.minRiskPct}-${config.trading.maxRiskPct}%`);

let _screeningBusy = false;
let _managementBusy = false;

// ═══════════════════════════════════════════
//  SCREENING CYCLE — Scan markets for setups
// ═══════════════════════════════════════════

async function runScreeningCycle() {
  if (_screeningBusy) return;
  _screeningBusy = true;

  try {
    log("cron", "Starting screening cycle");

    // Check portfolio health first
    const [account, fills] = await Promise.all([
      getAccountInfo().catch(() => null),
      getFills(50).catch(() => []),
    ]);

    if (!account) {
      log("cron_error", "Could not fetch account info — skipping screening");
      return;
    }

    const health = checkPortfolioHealth(account, fills);
    if (!health.healthy) {
      log("risk", health.reason);
      if (telegramEnabled()) sendMarkdown(`⚠️ Risk Alert\n\n${health.reason}`).catch(() => {});
      return;
    }

    // Update peak account value
    updatePeakAccountValue(account.accountValue);

    // Scan all markets
    const scanResult = await scanAllMarkets();
    if (scanResult.scanned === 0) {
      log("cron_error", "No markets scanned successfully");
      return;
    }

    // Build market summary for the agent
    const marketSummary = scanResult.markets.map(m => {
      const r = m.regime;
      return `${m.coin}: $${m.currentPrice?.toFixed(2)} (${m.dayChangePct >= 0 ? "+" : ""}${m.dayChangePct}%)\n` +
        `  Regime: ${r.consensus} (${(r.confidence * 100).toFixed(0)}% conf) → Strategy: ${r.recommendedStrategy}\n` +
        `  Funding: ${(m.funding * 100).toFixed(4)}%/hr | OI: $${(m.openInterest / 1e6).toFixed(1)}M\n` +
        `  15m candles: ${m.timeframes["15m"]?.candleCount || 0} | 1h: ${m.timeframes["1h"]?.candleCount || 0} | 4h: ${m.timeframes["4h"]?.candleCount || 0}`;
    }).join("\n\n");

    const openPositions = getPositions(true);
    const posSummary = openPositions.length > 0
      ? `\nOpen Positions:\n${openPositions.map(p => `  ${p.coin} ${p.side.toUpperCase()} @ $${p.entryPrice} (${p.leverage}x)`).join("\n")}`
      : "\nNo open positions.";

    const goal = `MARKET SCREENING — Analyze current market conditions and decide if there are any high-conviction trade setups.

${marketSummary}
${posSummary}

Account: $${account.accountValue.toFixed(2)} | Open slots: ${config.trading.maxPositions - openPositions.length}/${config.trading.maxPositions}

Your task:
1. Analyze each coin's regime, indicators, and multi-timeframe alignment
2. If you see a clear edge with confidence >= ${config.strategy.minConfidence}, enter the trade with proper sizing, leverage, stop loss, and take profit
3. If no clear edge exists, report "No trade — waiting for better setup"
4. Manage existing positions: adjust trailing stops, close if conditions changed

Be decisive. If there's an edge, take it. If not, wait.`;

    const result = await agentLoop(goal);
    log("cron", `Screening cycle complete: ${result.content?.slice(0, 200)}`);

    if (telegramEnabled()) {
      const hasTrade = result.content?.match(/\b(bought|sold|opened|entered|placed)\b/i);
      if (hasTrade) {
        sendMarkdown(`🔍 Screening Cycle\n\n${result.content?.slice(0, 3000)}`).catch(() => {});
      }
    }

  } catch (error) {
    log("cron_error", `Screening failed: ${error.message}`);
  } finally {
    _screeningBusy = false;
  }
}

// ═══════════════════════════════════════════
//  MANAGEMENT CYCLE — Monitor open positions
// ═══════════════════════════════════════════

async function runManagementCycle() {
  if (_managementBusy) return;
  _managementBusy = true;

  try {
    const openPositions = getPositions(true);
    if (openPositions.length === 0) return;

    log("cron", `Managing ${openPositions.length} open position(s)`);

    const [account, mids] = await Promise.all([
      getAccountInfo().catch(() => null),
      getAllMids().catch(() => ({})),
    ]);

    const reportLines = [];

    for (const pos of openPositions) {
      const currentPrice = parseFloat(mids[pos.coin] || 0);
      if (!currentPrice) continue;

      // Update position state
      const pnlPct = pos.side === "long"
        ? ((currentPrice - pos.entryPrice) / pos.entryPrice) * 100 * (pos.leverage || 1)
        : ((pos.entryPrice - currentPrice) / pos.entryPrice) * 100 * (pos.leverage || 1);

      updatePosition(pos.coin, {
        markPrice: currentPrice,
        pnlPct,
        pnlUsd: pnlPct * (pos.size * pos.entryPrice) / 100,
        trailingTriggerPct: config.trading.trailingTriggerPct,
      });

      const sign = pnlPct >= 0 ? "+" : "";
      reportLines.push(`${pos.coin} ${pos.side.toUpperCase()} @ $${pos.entryPrice} → $${currentPrice} · PnL: ${sign}${pnlPct.toFixed(2)}% (${sign}$${(pnlPct * pos.size * pos.entryPrice / 100).toFixed(2)}) · ${pos.leverage}x`);

      // Check trailing stop
      const tracked = getPositions(false).find(p => p.coin === pos.coin && !p.closed);
      if (tracked?.trailingActive && tracked.peakPnlPct >= config.trading.trailingTriggerPct) {
        const trailStop = calcTrailingStop(
          pos.side === "long"
            ? pos.entryPrice * (1 + tracked.peakPnlPct / 100 / (pos.leverage || 1))
            : pos.entryPrice * (1 - tracked.peakPnlPct / 100 / (pos.leverage || 1)),
          pos.side,
          config.trading.trailingStopPct
        );

        if ((pos.side === "long" && currentPrice <= trailStop) ||
            (pos.side === "short" && currentPrice >= trailStop)) {
          log("trade", `Trailing stop hit for ${pos.coin} — closing at $${currentPrice}`);
          // Agent will handle this in next screening cycle
          reportLines.push(`  ⚠️ Trailing stop triggered at $${trailStop.toFixed(2)}`);
        }
      }

      // Check hard stop loss
      const stopPrice = calcStopLoss(pos.entryPrice, pos.side, config.trading.stopLossPct);
      if ((pos.side === "long" && currentPrice <= stopPrice) ||
          (pos.side === "short" && currentPrice >= stopPrice)) {
        log("risk", `Stop loss hit for ${pos.coin} — should close at $${currentPrice}`);
        reportLines.push(`  🔴 Stop loss hit at $${stopPrice.toFixed(2)}`);
      }

      // Check take profit
      const tpPrice = calcTakeProfit(pos.entryPrice, pos.side, config.trading.takeProfitPct);
      if ((pos.side === "long" && currentPrice >= tpPrice) ||
          (pos.side === "short" && currentPrice <= tpPrice)) {
        log("trade", `Take profit reached for ${pos.coin} at $${currentPrice}`);
        reportLines.push(`  🟢 Take profit at $${tpPrice.toFixed(2)}`);
      }
    }

    if (reportLines.length > 0 && telegramEnabled()) {
      sendMarkdown(`📊 Position Report\n\n${reportLines.join("\n")}`).catch(() => {});
    }

  } catch (error) {
    log("cron_error", `Management failed: ${error.message}`);
  } finally {
    _managementBusy = false;
  }
}

// ═══════════════════════════════════════════
//  CRON JOBS
// ═══════════════════════════════════════════

function startCronJobs() {
  // Screening: every N minutes
  cron.schedule(`*/${config.schedule.screeningIntervalMin} * * * *`, () => {
    runScreeningCycle().catch(e => log("cron_error", `Screening cron: ${e.message}`));
  });

  // Management: every N seconds (using setInterval)
  setInterval(() => {
    runManagementCycle().catch(e => log("cron_error", `Management interval: ${e.message}`));
  }, config.schedule.managementIntervalSec * 1000);

  log("cron", `Cron started — screening: ${config.schedule.screeningIntervalMin}m, management: ${config.schedule.managementIntervalSec}s`);
}

// ═══════════════════════════════════════════
//  TELEGRAM INBOUND
// ═══════════════════════════════════════════

async function handleTelegramMessage(text) {
  const trimmed = text.trim().toLowerCase();

  if (trimmed === "/help") {
    await sendMarkdown(
      `📖 HyperLiquid Agent Commands\n\n` +
      `/status — Account + positions\n` +
      `/screen — Run screening now\n` +
      `/pnl — Performance summary\n` +
      `/close <COIN> — Close position\n` +
      `/help — This message\n\n` +
      `Or type any message to chat with the AI.`
    );
    return;
  }

  if (trimmed === "/status") {
    const account = await getAccountInfo().catch(() => null);
    const positions = getPositions(true);
    const summary = getStateSummary();

    if (!account) { await sendMarkdown("❌ Could not fetch account info"); return; }

    const lines = [
      `📊 Status`,
      `💼 Account: $${account.accountValue.toFixed(2)}`,
      `💵 Withdrawable: $${account.withdrawable.toFixed(2)}`,
      `📈 Open: ${positions.length}/${config.trading.maxPositions}`,
      `🏆 Win Rate: ${summary.winRate}% (${summary.totalTrades} trades)`,
      `💰 Total PnL: $${summary.totalPnlUsd}`,
    ];

    for (const p of positions) {
      lines.push(`\n${p.coin} ${p.side.toUpperCase()} @ $${p.entryPrice} (${p.leverage}x) — PnL: ${p.currentPnlPct?.toFixed(1) || "?"}%`);
    }

    await sendMarkdown(lines.join("\n"));
    return;
  }

  if (trimmed === "/screen") {
    await sendMarkdown("🔍 Running screening cycle...");
    runScreeningCycle().catch(() => {});
    return;
  }

  if (trimmed === "/pnl") {
    const perf = getPerformanceSummary();
    if (!perf) { await sendMarkdown("No trades yet."); return; }
    await sendMarkdown(
      `📈 Performance\n` +
      `Trades: ${perf.totalTrades}\n` +
      `Win Rate: ${perf.winRate}%\n` +
      `Avg Win: +${perf.avgWinPnl}% | Avg Loss: ${perf.avgLossPnl}%\n` +
      `Total PnL: $${perf.totalPnlUsd}\n` +
      `Best: +${perf.bestTrade}% | Worst: ${perf.worstTrade}%\n` +
      `Avg Leverage: ${perf.avgLeverage}x`
    );
    return;
  }

  if (trimmed.startsWith("/close ")) {
    const coin = trimmed.replace("/close ", "").toUpperCase();
    if (!["BTC", "SOL"].includes(coin)) { await sendMarkdown("Use /close BTC or /close SOL"); return; }
    await sendMarkdown(`🔒 Closing ${coin} position...`);
    const { executeTool } = await import("./tools/executor.js");
    const result = await executeTool("close_position", { coin, reason: "Manual close via Telegram" });
    await sendMarkdown(result.success ? `✅ Closed ${coin}` : `❌ Failed: ${result.error}`);
    return;
  }

  // Pass to AI agent
  await sendMarkdown("⚙️ Working...");
  try {
    const { content } = await agentLoop(text);
    await sendMessage(content.slice(0, 4096));
  } catch (e) {
    await sendMarkdown(`❌ Error: ${e.message}`);
  }
}

// ═══════════════════════════════════════════
//  STARTUP
// ═══════════════════════════════════════════

// Run initial screening after a brief delay
setTimeout(() => {
  runScreeningCycle().catch(e => log("startup", `Initial screening failed: ${e.message}`));
}, 10000);

startCronJobs();

if (telegramEnabled()) {
  startPolling(handleTelegramMessage);
  log("startup", "Telegram integration active");
}

// CLI readline for local interaction
if (process.stdin.isTTY) {
  const cli = readline.createInterface({ input: process.stdin, output: process.stdout });
  cli.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed === "exit" || trimmed === "quit") { process.exit(0); }
    try {
      const { content } = await agentLoop(trimmed);
      console.log(`\n🤖 ${content}\n`);
    } catch (e) {
      console.log(`\n❌ Error: ${e.message}\n`);
    }
    process.stdout.write("> ");
  });
  process.stdout.write("> ");
}

// Graceful shutdown
process.on("SIGINT", () => {
  log("shutdown", "Received SIGINT — shutting down gracefully");
  stopPolling();
  process.exit(0);
});
