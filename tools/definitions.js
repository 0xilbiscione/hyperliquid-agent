/**
 * Tool Definitions for OpenAI Function Calling.
 */

export const tools = [
  {
    type: "function",
    function: {
      name: "get_market_data",
      description: "Get complete market data for a coin including multi-timeframe candles, regime detection, funding rate, and volume.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"], description: "Coin symbol" },
        },
        required: ["coin"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_account_info",
      description: "Get account portfolio: balance, open positions, unrealized PnL, leverage, and margin summary.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_open_orders",
      description: "Get all open orders for the account.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_recent_fills",
      description: "Get recent trade history (fills) for the account.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "Number of recent fills to return", default: 20 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_limit_order",
      description: "Place a limit order. Set isBuy=true for long, isBuy=false for short.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"] },
          isBuy: { type: "boolean", description: "true=long/buy, false=short/sell" },
          price: { type: "number", description: "Limit price" },
          size: { type: "number", description: "Position size in coins" },
          leverage: { type: "number", description: "Leverage (1-10)", minimum: 1, maximum: 10 },
          reduceOnly: { type: "boolean", description: "If true, only reduces existing position" },
          tif: { type: "string", enum: ["Gtc", "Ioc", "Alo"], description: "Time in force" },
        },
        required: ["coin", "isBuy", "price", "size"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_market_order",
      description: "Place a market order for immediate execution.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"] },
          isBuy: { type: "boolean", description: "true=long, false=short" },
          size: { type: "number", description: "Position size in coins" },
          leverage: { type: "number", description: "Leverage (1-10)", minimum: 1, maximum: 10 },
          reduceOnly: { type: "boolean", description: "If true, only reduces existing position" },
        },
        required: ["coin", "isBuy", "size"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_trigger_order",
      description: "Place a stop loss or take profit trigger order.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"] },
          isBuy: { type: "boolean", description: "true=buy trigger, false=sell trigger" },
          size: { type: "number", description: "Size to trigger" },
          triggerPrice: { type: "number", description: "Price to trigger the order" },
          tpsl: { type: "string", enum: ["tp", "sl"], description: "Take profit or stop loss" },
        },
        required: ["coin", "isBuy", "size", "triggerPrice", "tpsl"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_order",
      description: "Cancel a specific order by coin and order ID.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"] },
          oid: { type: "number", description: "Order ID to cancel" },
        },
        required: ["coin", "oid"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_all_orders",
      description: "Cancel all open orders, optionally for a specific coin.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"], description: "Cancel orders for this coin only (omit for all)" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "close_position",
      description: "Close an existing position by placing a market order in the opposite direction.",
      parameters: {
        type: "object",
        properties: {
          coin: { type: "string", enum: ["BTC", "SOL"] },
          reason: { type: "string", description: "Reason for closing the position" },
        },
        required: ["coin"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_config",
      description: "Update trading parameters. Changes persist and are saved to user-config.json.",
      parameters: {
        type: "object",
        properties: {
          changes: {
            type: "object",
            description: "Key-value pairs of config changes",
            additionalProperties: true,
          },
          reason: { type: "string", description: "Reason for the change" },
        },
        required: ["changes"],
      },
    },
  },
];
