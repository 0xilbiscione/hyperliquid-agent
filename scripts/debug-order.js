/**
 * Debug script to test HyperLiquid testnet order signing.
 */
import "dotenv/config";
import { ethers } from "ethers";

const pk = process.env.HYPERLIQUID_PRIVATE_KEY;
const cleanKey = pk.startsWith("0x") ? pk.slice(2) : pk;
const wallet = new ethers.Wallet("0x" + cleanKey);
console.log("Wallet:", wallet.address);

const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 42161,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};

// Try the simplest possible order: buy 0.001 BTC at $70000
const action = {
  type: "order",
  orders: [{
    a: 0,  // BTC index
    b: true,
    p: "70000",
    s: "0.001",
    r: false,
    t: { limit: { tif: "Gtc" } },
  }],
  grouping: "na",
};

const types = {
  ExchangeAction: [
    { name: "type", type: "string" },
    { name: "orders", type: "Order[]" },
    { name: "grouping", type: "string" },
  ],
  Order: [
    { name: "a", type: "uint32" },
    { name: "b", type: "bool" },
    { name: "p", type: "string" },
    { name: "s", type: "string" },
    { name: "r", type: "bool" },
    { name: "t", type: "OrderType" },
  ],
  OrderType: [
    { name: "limit", type: "LimitOrderType" },
  ],
  LimitOrderType: [
    { name: "tif", type: "string" },
  ],
};

async function main() {
  console.log("\nSigning action...");
  console.log(JSON.stringify(action, null, 2));

  try {
    const sig = await wallet.signTypedData(DOMAIN, types, action);
    console.log("\nSignature:", sig);

    const { r, s, v } = ethers.Signature.from(sig);
    const body = {
      action,
      nonce: Date.now(),
      signature: { r, s, v },
    };

    console.log("\nPOST to exchange...");
    const res = await fetch(process.env.HYPERLIQUID_EXCHANGE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    console.log(`Status: ${res.status}`);
    console.log(`Response: ${text.slice(0, 1000)}`);
  } catch (e) {
    console.error("Error:", e.message);
  }
}

main();
