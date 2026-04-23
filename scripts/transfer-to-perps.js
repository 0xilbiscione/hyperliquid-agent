/**
 * Transfer USDC from spot → perps on HyperLiquid testnet.
 * 
 * Note: The HyperLiquid testnet API has a different signing flow
 * for spot-to-perps transfers than mainnet. The recommended approach
 * is to use the testnet UI:
 * 
 * 1. Go to https://app.hyperliquid-testnet.xyz
 * 2. Connect wallet: <YOUR_WALLET_ADDRESS>
 * 3. Click "Transfer" or "Deposit"
 * 4. Transfer USDC from Spot → Perpetuals
 * 5. Enter amount: 900 (or max)
 * 6. Confirm
 */
import "dotenv/config";
import { ethers } from "ethers";

async function main() {
  const pk = process.env.HYPERLIQUID_PRIVATE_KEY;
  if (!pk) { console.error("HYPERLIQUID_PRIVATE_KEY not set"); process.exit(1); }
  const cleanKey = pk.startsWith("0x") ? pk.slice(2) : pk;
  const wallet = new ethers.Wallet("0x" + cleanKey);

  console.log(`\nWallet: ${wallet.address}`);

  // Check spot balance
  const spotRes = await fetch(process.env.HYPERLIQUID_INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "spotClearinghouseState", user: wallet.address.toLowerCase() }),
  });
  const spotData = await spotRes.json();
  const usdcBalance = spotData.balances?.find(b => b.coin === "USDC")?.total || "0";
  console.log(`Spot USDC: $${usdcBalance}`);

  // Check perps balance
  const perpsRes = await fetch(process.env.HYPERLIQUID_INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "clearinghouseState", user: wallet.address.toLowerCase() }),
  });
  const perpsData = await perpsRes.json();
  console.log(`Perps USDC: $${perpsData.marginSummary?.accountValue || "0"}`);

  if (parseFloat(usdcBalance) > 0 && parseFloat(perpsData.marginSummary?.accountValue || "0") === 0) {
    console.log(`\n⚠️  You have $${usdcBalance} in SPOT but $0 in PERPS.`);
    console.log("\n📋 To transfer, do ONE of the following:\n");
    console.log("Option A — Via Testnet UI (recommended):");
    console.log("  1. Go to https://app.hyperliquid-testnet.xyz");
    console.log(`  2. Connect wallet: ${wallet.address}`);
    console.log("  3. Click 'Transfer'");
    console.log("  4. Select Spot → Perpetuals, USDC");
    console.log(`  5. Enter: ${usdcBalance}`);
    console.log("  6. Confirm\n");
    console.log("Option B — Via Python SDK:");
    console.log("  pip install hyperliquid-python-sdk");
    console.log("  Run the transfer script from the official SDK\n");
  } else if (parseFloat(perpsData.marginSummary?.accountValue || "0") > 0) {
    console.log("\n✅ Perps account already has funds — ready to trade!");
  } else {
    console.log("\n❌ No funds found in either spot or perps.");
  }
}

main().catch(e => { console.error(e); process.exit(1); });
