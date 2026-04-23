#!/usr/bin/env node
/**
 * Interactive Setup Wizard for HyperLiquid Agent.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import readline from "readline";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

function ask(question, defaultVal = "") {
  return new Promise(resolve => {
    rl.question(`${question}${defaultVal ? ` [${defaultVal}]` : ""}: `, answer => {
      resolve(answer || defaultVal);
    });
  });
}

async function main() {
  console.log("\n🤖 HyperLiquid Autonomous AI Agent — Setup Wizard\n");
  console.log("This will configure your agent for testnet trading.\n");

  // ─── Network ─────────────────────────────────────────────
  const network = await ask("Network (testnet/mainnet)", "testnet");
  const isTestnet = network.toLowerCase().includes("test");

  const baseUrl = isTestnet
    ? "https://api.hyperliquid-testnet.xyz"
    : "https://api.hyperliquid.xyz";

  console.log(`\n📡 Using ${isTestnet ? "TESTNET" : "MAINNET"}: ${baseUrl}`);

  // ─── Wallet ──────────────────────────────────────────────
  const privateKey = await ask("HyperLiquid Private Key (64-char hex, no 0x)", "");
  if (!privateKey || privateKey.length < 60) {
    console.log("⚠️  Warning: Private key looks invalid. You can edit it in .env later.");
  }

  // ─── LLM ─────────────────────────────────────────────────
  const llmApiKey = await ask("OpenRouter API Key (or leave empty for .env)", "");
  const llmModel = await ask("LLM Model", "deepseek/deepseek-v3.2");

  // ─── Telegram ────────────────────────────────────────────
  const tgToken = await ask("Telegram Bot Token (optional)", "");
  const tgChatId = await ask("Telegram Chat ID (optional)", "");

  // ─── Trading Params ──────────────────────────────────────
  console.log("\n⚙️  Trading Parameters:");
  const maxLeverage = parseInt(await ask("Max Leverage (1-15)", "10")) || 10;
  const defaultLeverage = parseInt(await ask("Default Leverage", "5")) || 5;
  const maxRiskPct = parseFloat(await ask("Max Risk % per trade", "5")) || 5;
  const minRiskPct = parseFloat(await ask("Min Risk % per trade", "1")) || 1;
  const stopLossPct = parseFloat(await ask("Stop Loss % from entry", "3")) || 3;
  const takeProfitPct = parseFloat(await ask("Take Profit % from entry", "6")) || 6;
  const trailingTriggerPct = parseFloat(await ask("Trailing TP trigger %", "3")) || 3;
  const trailingStopPct = parseFloat(await ask("Trailing stop % from peak", "1.5")) || 1.5;

  // ─── Write .env ──────────────────────────────────────────
  const envContent = `HYPERLIQUID_PRIVATE_KEY=${privateKey}
HYPERLIQUID_BASE_URL=${baseUrl}
HYPERLIQUID_INFO_URL=${baseUrl}/info
HYPERLIQUID_EXCHANGE_URL=${baseUrl}/exchange
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=${llmApiKey}
LLM_MODEL=${llmModel}
TELEGRAM_BOT_TOKEN=${tgToken}
TELEGRAM_CHAT_ID=${tgChatId}
DRY_RUN=false
`;

  fs.writeFileSync(path.join(__dirname, ".env"), envContent, { mode: 0o600 });
  console.log("\n✅ .env written");

  // ─── Write user-config.json ──────────────────────────────
  const userConfig = {
    preset: isTestnet ? "testnet" : "mainnet",
    style: "hybrid",
    dryRun: false,
    coins: ["BTC", "SOL"],
    maxPositions: 3,
    maxLeverage,
    minLeverage: 1,
    defaultLeverage,
    maxRiskPct,
    minRiskPct,
    stopLossPct,
    takeProfitPct,
    trailingTriggerPct,
    trailingStopPct,
    maxDailyLossPct: 10,
    maxDrawdownPct: 25,
    timeframes: ["15m", "1h", "4h"],
    primaryTF: "15m",
    trendTF: "1h",
    macroTF: "4h",
    minConfidence: 0.65,
    screeningIntervalMin: 5,
    managementIntervalSec: 60,
    llmModel,
    hyperliquidBaseUrl: baseUrl,
    hyperliquidInfoUrl: `${baseUrl}/info`,
    hyperliquidExchangeUrl: `${baseUrl}/exchange`,
    telegramChatId: tgChatId || null,
    temperature: 0.3,
    maxTokens: 4096,
    maxSteps: 20,
  };

  fs.writeFileSync(
    path.join(__dirname, "user-config.json"),
    JSON.stringify(userConfig, null, 2),
    { mode: 0o600 }
  );
  console.log("✅ user-config.json written");

  console.log("\n🎉 Setup complete! Run `npm start` to launch the agent.");
  console.log("⚠️  You're on TESTNET — no real money at risk.\n");

  rl.close();
}

main().catch(e => { console.error(e); rl.close(); process.exit(1); });
