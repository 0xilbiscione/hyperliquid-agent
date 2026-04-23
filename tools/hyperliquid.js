/**
 * HyperLiquid SDK Wrapper — Correct L1 Signing
 * Uses msgpack + keccak256 + signTypedData(Agent) as per official Python SDK.
 */
import { ethers } from "ethers";
import msgpackLite from "msgpack-lite";
const pack = msgpackLite.encode;
import { config } from "../config.js";
import { log } from "../logger.js";

const INFO_URL    = process.env.HYPERLIQUID_INFO_URL  || "https://api.hyperliquid-testnet.xyz/info";
const EXCHANGE_URL = process.env.HYPERLIQUID_EXCHANGE_URL || "https://api.hyperliquid-testnet.xyz/exchange";
const IS_TESTNET = process.env.HYPERLIQUID_BASE_URL?.includes("testnet") ?? true;

// Lazy wallet init
let _wallet = null;
function getWallet() {
  if (!_wallet) {
    const pk = process.env.HYPERLIQUID_PRIVATE_KEY;
    if (!pk) throw new Error("HYPERLIQUID_PRIVATE_KEY not set");
    const cleanKey = pk.startsWith("0x") ? pk.slice(2) : pk;
    _wallet = new ethers.Wallet("0x" + cleanKey);
    log("startup", `Wallet: ${_wallet.address}`);
  }
  return _wallet;
}

// ─── HyperLiquid L1 Signing ──────────────────────────────────
// Based on official Python SDK signing.py

function addressToBytes(addr) {
  const hex = addr.startsWith("0x") ? addr.slice(2) : addr;
  return new Uint8Array(Buffer.from(hex, "hex"));
}

function buildActionBytes(action, vaultAddress, nonce) {
  let data = pack(action);
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(BigInt(nonce));
  data = Buffer.concat([Buffer.from(data), nonceBuf]);
  if (vaultAddress) {
    data = Buffer.concat([data, Buffer.from([0x01]), Buffer.from(addressToBytes(vaultAddress))]);
  } else {
    data = Buffer.concat([data, Buffer.from([0x00])]);
  }
  return data;
}

async function signL1Action(action, nonce) {
  const wallet = getWallet();
  const actionBytes = buildActionBytes(action, null, nonce);
  const hash = ethers.keccak256(actionBytes);

  const domain = {
    name: "Exchange",
    version: "1",
    chainId: 1337,
    verifyingContract: ethers.ZeroAddress,
  };

  const types = {
    Agent: [
      { name: "source", type: "string" },
      { name: "connectionId", type: "bytes32" },
    ],
  };

  const value = {
    source: IS_TESTNET ? "b" : "a",
    connectionId: hash,
  };

  const signature = await wallet.signTypedData(domain, types, value);
  const sig = ethers.Signature.from(signature);

  // Normalize v to 27/28 if it's 0/1, or just pass as is?
  // Actually, Hyperliquid Python SDK uses 27/28.
  // Let's ensure it's 27 or 28.
  let v = sig.v;
  if (v < 27) v += 27;

  return { action, nonce, signature: { r: sig.r, s: sig.s, v: v }, vaultAddress: null };
}

// ─── HTTP Helpers ──────────────────────────────────────────────
async function postInfo(body) {
  const res = await fetch(INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Info API error ${res.status}: ${await res.text()}`);
  return res.json();
}

async function postExchange(body) {
  if (process.env.DRY_RUN === "true") {
    log("trade", `[DRY RUN] Would send: ${JSON.stringify(body).slice(0, 200)}`);
    return { success: true, dry_run: true };
  }
  const res = await fetch(EXCHANGE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Exchange API error ${res.status}: ${await res.text()}`);
  return res.json();
}

// ─── Helpers ──────────────────────────────────────────────────
function getAssetIndex(coin) {
  const meta = config.coins[coin];
  if (!meta) throw new Error(`Unknown coin: ${coin}`);
  return meta.index;
}

function intervalToMs(interval) {
  const map = { "1m":60000,"3m":180000,"5m":300000,"15m":900000,"30m":1800000,"1h":3600000,"2h":7200000,"4h":14400000,"8h":28800000,"1d":86400000 };
  return map[interval] || 900000;
}

// ─── Market Data ───────────────────────────────────────────────
export async function getAllMids() {
  return postInfo({ type: "allMids" });
}

export async function getL2Book(coin) {
  return postInfo({ type: "l2Book", coin });
}

export async function getCandles(coin, interval, startTime, endTime) {
  const data = await postInfo({ type: "candleSnapshot", req: { coin, interval, startTime, endTime } });
  return (data || []).map(c => ({
    time: c.T, open: +c.o, high: +c.h, low: +c.l, close: +c.c, volume: +c.v, trades: c.n, interval: c.i, coin: c.s,
  }));
}

export async function getRecentCandles(coin, interval = "15m", count = 100) {
  const now = Date.now();
  return getCandles(coin, interval, now - count * intervalToMs(interval), now);
}

export async function getFundingRates() {
  const data = await postInfo({ type: "metaAndAssetCtxs" });
  if (!Array.isArray(data) || data.length < 2) return {};
  const universe = data[0].universe || [];
  const ctxs = data[1] || [];
  const result = {};
  universe.forEach((u, i) => {
    if (ctxs[i]) {
      result[u.name] = {
        funding: +(ctxs[i].funding || 0),
        openInterest: +(ctxs[i].openInterest || 0),
        markPx: +(ctxs[i].markPx || 0),
        dayNtlVlm: +(ctxs[i].dayNtlVlm || 0),
        prevDayPx: +(ctxs[i].prevDayPx || 0),
      };
    }
  });
  return result;
}

// ─── Account & Positions ───────────────────────────────────────
export async function getAccountInfo() {
  const wallet = getWallet();
  const [perpsData, spotData] = await Promise.all([
    postInfo({ type: "clearinghouseState", user: wallet.address.toLowerCase() }),
    postInfo({ type: "spotClearinghouseState", user: wallet.address.toLowerCase() }).catch(() => null),
  ]);
  return parseAccountState(perpsData, spotData);
}

function parseAccountState(data, spotData = null) {
  if (!data) return { walletAddress: getWallet().address, accountValue: 0, totalNtlPos: 0, totalRawUsd: 0, withdrawable: 0, spotUsdc: 0, positions: [], leverageMap: {} };
  const ms = data.marginSummary || {};
  let accountValue = +ms.accountValue || 0;
  let totalRawUsd = +ms.totalRawUsd || 0;
  let spotUsdc = 0;
  if (spotData?.balances) {
    const ub = spotData.balances.find(b => b.coin === "USDC");
    spotUsdc = ub ? (+ub.total - +ub.hold) : 0;
  }
  accountValue += spotUsdc;
  totalRawUsd += spotUsdc;
  const positions = (data.assetPositions || []).map(ap => {
    const p = ap.position || ap;
    return {
      coin: p.coin, entryPx: +p.entryPx || 0, markPx: +p.markPx || +p.midPx || 0,
      positionValue: +p.positionValue || +p.notionalValue || 0, size: +p.szi || +p.size || 0,
      leverage: +p.leverage?.value || +p.leverage || 0, unrealizedPnl: +p.unrealizedPnl || 0,
      returnOnEquity: +p.returnOnEquity || 0, liquidationPx: +p.liquidationPx || 0,
      maxTradeSzs: p.maxTradeSzs || [], side: p.szi < 0 ? "short" : "long",
    };
  });
  return {
    walletAddress: getWallet().address, accountValue, totalNtlPos: +ms.totalNtlPos || 0,
    totalRawUsd, withdrawable: +ms.withdrawable || 0, spotUsdc, positions,
    leverageMap: positions.reduce((m, p) => { m[p.coin] = p.leverage; return m; }, {}),
  };
}

export async function getOpenOrders() {
  const wallet = getWallet();
  const data = await postInfo({ type: "openOrders", user: wallet.address.toLowerCase() });
  return (data || []).map(o => ({ coin: o.coin, oid: o.oid, side: o.side === "B" ? "buy" : "sell", price: +o.limitPx, size: +o.sz, timestamp: o.timestamp }));
}

export async function getFills(limit = 20) {
  const wallet = getWallet();
  const data = await postInfo({ type: "userFills", user: wallet.address.toLowerCase() });
  return (data || []).slice(-limit).map(f => ({ coin: f.coin, side: f.side, price: +f.px, size: +f.sz, fee: +f.fee || 0, time: f.time, closedPnl: +f.closedPnl || 0 }));
}

export function getWalletAddress() { return getWallet().address; }

// ─── Order Placement ──────────────────────────────────────────
async function placeOrder(action) {
  try {
    const nonce = Date.now();
    const signed = await signL1Action(action, nonce);

    // Debug: verify signature recovers to correct address
    const { ethers: _ethers } = await import("ethers");
    const _actionBytes = buildActionBytes(action, null, nonce);
    const _hash = _ethers.keccak256(_actionBytes);
    const _domain = {
      name: "Exchange",
      version: "1",
      chainId: 1337,
      verifyingContract: _ethers.ZeroAddress,
    };
    const _types = {
      Agent: [
        { name: "source", type: "string" },
        { name: "connectionId", type: "bytes32" },
      ],
    };
    const _value = {
      source: IS_TESTNET ? "b" : "a",
      connectionId: _hash,
    };
    const _recovered = _ethers.verifyTypedData(_domain, _types, _value, signed.signature);
    const _wallet = getWallet();
    const _match = _recovered.toLowerCase() === _wallet.address.toLowerCase();
    if (!_match) {
      log("error", `Signature mismatch! Expected ${_wallet.address}, recovered ${_recovered}`);
      return { success: false, error: "Signature mismatch — signing broken" };
    }

    const result = await postExchange(signed);
    log("trade", `Order result: ${JSON.stringify(result).slice(0, 500)}`);

    if (result?.status === "err") {
      const errMsg = typeof result.response === "string" ? result.response : JSON.stringify(result.response);
      log("error", `Order rejected: ${errMsg.slice(0, 300)}`);
      return { success: false, error: errMsg, response: result };
    }
    let statuses = [];
    try { statuses = result?.response?.data?.statuses || []; if (!Array.isArray(statuses)) statuses = []; } catch {}
    return { success: true, filled: statuses.some(s => s.filled), resting: statuses.some(s => s.resting), response: result };
  } catch (error) {
    log("error", `Order failed: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function placeMultiAction(actions) {
  for (const action of actions) {
    const result = await placeOrder(action);
    if (!result.success) return result;
  }
  return { success: true };
}

function floatToWire(n) {
  // Matches Python's f"{n:.5g}" — 5 significant digits, no trailing zeros
  return parseFloat(Number(n).toPrecision(5)).toString();
}

export async function placeLimitOrder(coin, isBuy, price, size, options = {}) {
  // ─── Input validation ─────────────────────────────────────
  if (!config.coins[coin]) throw new Error(`Invalid coin: ${coin}. Must be one of: ${Object.keys(config.coins).join(", ")}`);

  const buyFlag = (isBuy === true || isBuy === "true" || isBuy === 1 || isBuy === "1");
  const isBuyBool = Boolean(buyFlag);

  const sz = +size;
  if (!sz || isNaN(sz) || sz <= 0) throw new Error(`Invalid size: ${size}. Must be a positive number.`);

  const px = +price;
  if (!px || isNaN(px) || px <= 0) throw new Error(`Invalid price: ${price}. Must be a positive number.`);

  const { reduceOnly = false, leverage, tif = "Gtc" } = options;
  const reduceOnlyBool = (reduceOnly === true || reduceOnly === "true" || reduceOnly === 1 || reduceOnly === "1");

  // Format price and size to match Python SDK's .5g format
  const formattedPrice = floatToWire(px);
  const formattedSize = floatToWire(sz);

  const action = {
    type: "order",
    orders: [{ a: getAssetIndex(coin), b: isBuyBool, p: formattedPrice, s: formattedSize, r: reduceOnlyBool, t: { limit: { tif } } }],
    grouping: "na",
  };

  log("trade", `placeLimitOrder: ${coin} ${isBuyBool ? "BUY" : "SELL"} size=${formattedSize} price=${formattedPrice} reduceOnly=${reduceOnlyBool} tif=${tif}`);

  if (leverage) {
    return placeMultiAction([
      { type: "updateLeverage", asset: getAssetIndex(coin), isCross: true, leverage: parseInt(leverage) },
      action,
    ]);
  }
  return placeOrder(action);
}

export async function placeMarketOrder(coin, isBuy, size, options = {}) {
  const mids = await getAllMids();
  const mid = +mids[coin];
  if (!mid || isNaN(mid)) throw new Error(`No mid price for ${coin} (got: ${mids[coin]})`);

  // Validate size is a positive number
  const sz = +size;
  if (!sz || isNaN(sz) || sz <= 0) throw new Error(`Invalid size for ${coin}: ${size}`);

  // Use coin's tick size for price formatting
  const meta = config.coins[coin];
  const tickSize = meta?.tickSize ?? 0.1;
  const decimals = tickSize < 1 ? String(tickSize).split(".")[1]?.length ?? 1 : 1;

  // Place Ioc limit order at 1% slippage to simulate market order
  const rawPrice = isBuy ? mid * 1.01 : mid * 0.99;
  const price = floatToWire(rawPrice);

  log("trade", `Market order simulation: ${coin} ${isBuy ? "BUY" : "SELL"} ${sz} @ ~$${mid} (Ioc limit @ ${price})`);
  return placeLimitOrder(coin, isBuy, price, sz, { ...options, tif: "Ioc" });
}

export async function placeTriggerOrder(coin, isBuy, size, triggerPrice, options = {}) {
  const buyFlag = (isBuy === true || isBuy === "true" || isBuy === 1 || isBuy === "1");
  const isBuyBool = Boolean(buyFlag);
  const sz = +size;
  const triggerPx = +triggerPrice;
  if (!sz || isNaN(sz) || sz <= 0) throw new Error(`Invalid size: ${size}`);
  if (!triggerPx || isNaN(triggerPx) || triggerPx <= 0) throw new Error(`Invalid triggerPrice: ${triggerPrice}`);

  const action = {
    type: "order",
    orders: [{ a: getAssetIndex(coin), b: isBuyBool, p: "0", s: floatToWire(sz), r: true, t: { trigger: { isMarket: true, triggerPx: floatToWire(triggerPx), tpsl: options.tpsl || "sl" } } }],
    grouping: "na",
  };
  return placeOrder(action);
}

export async function cancelOrder(coin, oid) {
  return placeOrder({ type: "cancel", cancels: [{ a: getAssetIndex(coin), o: oid }] });
}

export async function cancelAllOrders(coin = null) {
  const orders = await getOpenOrders();
  const toCancel = coin ? orders.filter(o => o.coin === coin) : orders;
  if (toCancel.length === 0) return { success: true, cancelled: 0 };
  return placeOrder({ type: "cancel", cancels: toCancel.map(o => ({ a: getAssetIndex(o.coin), o: o.oid })) });
}

export async function updateLeverage(coin, leverage, isCross = true) {
  return placeOrder({ type: "updateLeverage", asset: getAssetIndex(coin), isCross, leverage: parseInt(leverage) });
}

export async function placeOrderWithLeverage(coin, isBuy, price, size, leverage, options = {}) {
  // Coerce isBuy to boolean
  const buyFlag = (isBuy === true || isBuy === "true" || isBuy === 1 || isBuy === "1");
  const isBuyBool = Boolean(buyFlag);
  const reduceOnlyBool = (options.reduceOnly === true || options.reduceOnly === "true" || options.reduceOnly === 1 || options.reduceOnly === "1");

  const sz = +size;
  const px = +price;
  if (!sz || isNaN(sz) || sz <= 0) throw new Error(`Invalid size: ${size}`);
  if (!px || isNaN(px) || px <= 0) throw new Error(`Invalid price: ${price}`);

  return placeMultiAction([
    { type: "updateLeverage", asset: getAssetIndex(coin), isCross: true, leverage: parseInt(leverage) },
    { type: "order", orders: [{ a: getAssetIndex(coin), b: isBuyBool, p: String(px), s: String(sz), r: reduceOnlyBool, t: { limit: { tif: options.tif || "Gtc" } } }], grouping: "na" },
  ]);
}
