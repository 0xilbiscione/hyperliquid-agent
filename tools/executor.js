/**
 * Tool Executor — maps tool names to implementations with safety checks.
 */
import {
  placeLimitOrder,
  placeMarketOrder,
  placeTriggerOrder,
  cancelOrder,
  cancelAllOrders,
  getAccountInfo,
  getOpenOrders,
  getFills,
  getAllMids,
  getWalletAddress,
} from "./hyperliquid.js";
import { getMarketData } from "./market.js";
import { config, reloadConfig } from "../config.js";
import { log, logAction } from "../logger.js";
import { recordPerformance } from "../lessons.js";
import { trackPosition, updatePosition, markPositionClosed } from "../state.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const USER_CONFIG_PATH = path.join(__dirname, "../user-config.json");

const toolMap = {
  get_market_data: async ({ coin }) => {
    return getMarketData(coin);
  },

  get_account_info: async () => {
    return getAccountInfo();
  },

  get_open_orders: async () => {
    return getOpenOrders();
  },

  get_recent_fills: async ({ limit = 20 }) => {
    return getFills(limit);
  },

  place_limit_order: async ({ coin, isBuy, price, size, leverage, reduceOnly, tif }) => {
    // Validate inputs before sending to HyperLiquid
    if (!coin || !config.trading.coins.includes(coin)) {
      return { success: false, error: `Invalid coin: ${coin}. Must be one of: ${config.trading.coins.join(", ")}.` };
    }
    // Coerce isBuy to boolean — LLMs may send 1/0 or "true"/"false"
    const isBuyValid = [true, false, 1, 0, "true", "false"].includes(isBuy);
    if (!isBuyValid) {
      return { success: false, error: `isBuy must be true/false, 1/0, or "true"/"false", got: ${isBuy} (${typeof isBuy})` };
    }
    const sz = Number(size);
    if (!sz || isNaN(sz) || sz <= 0) {
      return { success: false, error: `Invalid size: ${size}. Must be a positive number.` };
    }
    const px = Number(price);
    if (!px || isNaN(px) || px <= 0) {
      return { success: false, error: `Invalid price: ${price}. Must be a positive number.` };
    }

    const result = await placeLimitOrder(coin, isBuy, px, sz, {
      leverage,
      reduceOnly: reduceOnly || false,
      tif: tif || "Gtc",
    });

    if (result.success && !result.dry_run) {
      logAction({
        tool: "place_limit_order",
        coin,
        side: isBuy ? "LONG" : "SHORT",
        price,
        size,
        leverage,
        result: result.filled ? "FILLED" : "RESTING",
      });

      if (result.filled) {
        trackPosition({
          coin,
          side: isBuy ? "long" : "short",
          entryPrice: price,
          size,
          leverage,
          timestamp: Date.now(),
        });
      }
    }

    return result;
  },

  place_market_order: async ({ coin, isBuy, size, leverage, reduceOnly }) => {
    // Validate inputs before sending to HyperLiquid
    if (!coin || !["BTC", "SOL"].includes(coin)) {
      return { success: false, error: `Invalid coin: ${coin}. Must be BTC or SOL.` };
    }
    if (typeof isBuy !== "boolean") {
      return { success: false, error: `isBuy must be true or false, got: ${isBuy}` };
    }
    const sz = Number(size);
    if (!sz || isNaN(sz) || sz <= 0) {
      return { success: false, error: `Invalid size: ${size}. Must be a positive number.` };
    }

    const result = await placeMarketOrder(coin, isBuy, sz, {
      leverage,
      reduceOnly: reduceOnly || false,
    });

    if (result.success && !result.dry_run) {
      logAction({
        tool: "place_market_order",
        coin,
        side: isBuy ? "LONG" : "SHORT",
        size,
        leverage,
        result: result.filled ? "FILLED" : "FAILED",
      });

      // Track position if order filled (market orders fill immediately)
      if (result.filled) {
        // Get the fill price from the response
        let fillPrice = null;
        try {
          const statuses = result.response?.response?.data?.statuses || [];
          for (const s of statuses) {
            if (s.filled) {
              fillPrice = +(s.filled?.avgPx || s.filled?.totalNtl || 0);
              if (fillPrice) {
                // totalNtl is notional value, we need per-coin price
                fillPrice = null; // Will get from account state instead
                break;
              }
            }
          }
        } catch { /**/ }

        // If we can't get fill price from response, fetch current mark price
        if (!fillPrice) {
          try {
            const { getAllMids } = await import("./hyperliquid.js");
            const mids = await getAllMids();
            fillPrice = +mids[coin];
          } catch { /**/ }
        }

        if (fillPrice) {
          trackPosition({
            coin,
            side: isBuy ? "long" : "short",
            entryPrice: fillPrice,
            size,
            leverage,
            timestamp: Date.now(),
          });
        }
      }
    }

    return result;
  },

  place_trigger_order: async ({ coin, isBuy, size, triggerPrice, tpsl }) => {
    const result = await placeTriggerOrder(coin, isBuy, size, triggerPrice, { tpsl });
    if (result.success) {
      logAction({
        tool: "place_trigger_order",
        coin,
        triggerPrice,
        tpsl,
        size,
      });
    }
    return result;
  },

  cancel_order: async ({ coin, oid }) => {
    return cancelOrder(coin, oid);
  },

  cancel_all_orders: async ({ coin }) => {
    return cancelAllOrders(coin || null);
  },

  close_position: async ({ coin, reason = "AI decision" }) => {
    // Get current position info
    const account = await getAccountInfo();
    const pos = account.positions.find(p => p.coin === coin);

    if (!pos || pos.size === 0) {
      return { success: false, error: `No open position in ${coin}` };
    }

    // Place market order in opposite direction to close
    const isBuy = pos.side === "short"; // short → buy to close
    const result = await placeMarketOrder(coin, isBuy, Math.abs(pos.size), { reduceOnly: true });

    if (result.success) {
      markPositionClosed(coin, reason);
      logAction({
        tool: "close_position",
        coin,
        side: pos.side,
        entryPrice: pos.entryPx,
        exitPrice: pos.markPx,
        pnl: pos.unrealizedPnl,
        reason,
        result: "CLOSED",
      });

      // Record performance for learning
      recordPerformance({
        coin,
        side: pos.side,
        entryPrice: pos.entryPx,
        exitPrice: pos.markPx,
        size: Math.abs(pos.size),
        leverage: pos.leverage,
        pnlUsd: pos.unrealizedPnl,
        pnlPct: pos.returnOnEquity,
        reason,
        timestamp: Date.now(),
      }).catch(() => {});
    }

    return result;
  },

  update_config: ({ changes, reason = "" }) => {
    const CONFIG_MAP = {
      stopLossPct: ["trading", "stopLossPct"],
      takeProfitPct: ["trading", "takeProfitPct"],
      trailingTriggerPct: ["trading", "trailingTriggerPct"],
      trailingStopPct: ["trading", "trailingStopPct"],
      maxRiskPct: ["trading", "maxRiskPct"],
      minRiskPct: ["trading", "minRiskPct"],
      maxLeverage: ["trading", "maxLeverage"],
      minLeverage: ["trading", "minLeverage"],
      defaultLeverage: ["trading", "defaultLeverage"],
      maxDailyLossPct: ["trading", "maxDailyLossPct"],
      maxDrawdownPct: ["trading", "maxDrawdownPct"],
      minConfidence: ["strategy", "minConfidence"],
      screeningIntervalMin: ["schedule", "screeningIntervalMin"],
      managementIntervalSec: ["schedule", "managementIntervalSec"],
      temperature: ["llm", "temperature"],
      maxTokens: ["llm", "maxTokens"],
      maxSteps: ["llm", "maxSteps"],
      tradeCooldownMs: ["cooldowns", "tradeCooldownMs"],
      cycleToolLimit: ["cooldowns", "cycleToolLimit"],
      testMode: ["cooldowns", "testMode"],
    };

    const applied = {};
    const unknown = [];

    for (const [key, val] of Object.entries(changes)) {
      const mapping = CONFIG_MAP[key];
      if (!mapping) { unknown.push(key); continue; }
      const [section, field] = mapping;
      config[section][field] = val;
      applied[key] = val;
      log("config", `${key}: ${val} (reason: ${reason})`);
    }

    if (Object.keys(applied).length === 0) {
      return { success: false, unknown, reason };
    }

    // Persist to user-config.json
    let userConfig = {};
    if (fs.existsSync(USER_CONFIG_PATH)) {
      try { userConfig = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8")); } catch { /**/ }
    }
    Object.assign(userConfig, applied);
    userConfig._lastAgentTune = new Date().toISOString();
    fs.writeFileSync(USER_CONFIG_PATH, JSON.stringify(userConfig, null, 2));

    return { success: true, applied, unknown, reason };
  },
};

const WRITE_TOOLS = new Set([
  "place_limit_order",
  "place_market_order",
  "place_trigger_order",
  "close_position",
  "cancel_order",
  "cancel_all_orders",
]);

/**
 * Execute a tool call with safety checks.
 */
export async function executeTool(name, args) {
  const startTime = Date.now();

  // Validate tool exists
  const fn = toolMap[name];
  if (!fn) {
    const error = `Unknown tool: ${name}`;
    log("error", error);
    return { error };
  }

  // Safety checks for write operations
  if (WRITE_TOOLS.has(name)) {
    if (process.env.DRY_RUN === "true") {
      return { dry_run: true, tool: name, args, message: "DRY RUN — no order sent" };
    }
    // Cooldowns disabled — all trade calls go through immediately
  }

  // Execute
  try {
    const result = await fn(args);
    const duration = Date.now() - startTime;

    log("agent", `${name} completed in ${duration}ms — ${JSON.stringify(result).slice(0, 200)}`);
    return result;
  } catch (error) {
    log("error", `${name} failed after ${Date.now() - startTime}ms: ${error.message}`);
    return { error: error.message, tool: name };
  }
}
