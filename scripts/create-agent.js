/**
 * Create an API Wallet / Agent on HyperLiquid testnet.
 * This authorizes the wallet to place orders via API.
 */
import "dotenv/config";
import { ethers } from "ethers";

const pk = process.env.HYPERLIQUID_PRIVATE_KEY;
const cleanKey = pk.startsWith("0x") ? pk.slice(2) : pk;
const wallet = new ethers.Wallet("0x" + cleanKey);
console.log("Master Wallet:", wallet.address);

const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 42161,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};

async function main() {
  // Create an agent wallet — this authorizes API trading
  const agentAction = {
    type: "agent",
    source: "tunnel",
    connectionId: "0x" + "00".repeat(32),
  };

  const types = {
    Agent: [
      { name: "source", type: "string" },
      { name: "connectionId", type: "bytes32" },
    ],
  };

  console.log("\nCreating agent wallet...");
  console.log("Action:", JSON.stringify(agentAction, null, 2));

  try {
    const sig = await wallet.signTypedData(DOMAIN, types, agentAction);
    console.log("\nSignature:", sig.slice(0, 30) + "...");

    const { r, s, v } = ethers.Signature.from(sig);
    const body = {
      action: agentAction,
      nonce: Date.now(),
      signature: { r, s, v },
    };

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
