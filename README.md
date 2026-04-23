# HyperLiquid Autonomous AI Agent

**Autonomous AI trading agent for HyperLiquid Perpetuals — BTC & SOL**

Built with a hybrid-adaptive strategy system that detects market regimes and dynamically switches between trend-following, mean-reversion, breakout, and bid-ask strategies. Self-improves through a Darwinian learning system that evolves parameters every 10 trades.

---

## Features

### 🤖 Trading Core
- **ReAct Agent Loop** — Think → Tool → Think → Act pattern with up to 20 reasoning steps per cycle
- **Autonomous Decision-Making** — LLM-powered trading decisions via OpenRouter API
- **Dual-Cycle Execution** — Screening cycle (scans markets for setups) + Management cycle (monitors open positions)
- **CLI Interactive Mode** — Local terminal interaction with the AI agent
- **Malformed JSON Repair** — Auto-repairs broken tool call arguments from LLM responses
- **Free Model Compatibility** — Handles `:free` tier model limitations (tool_choice, role system fallbacks)

### 🧠 Hybrid Adaptive Strategy
- **Trend Following** — Rides directional moves with EMA alignment + trailing stops
- **Mean Reversion** — Buys oversold / sells overbought in ranging markets
- **Breakout** — Catches momentum breakouts with volume confirmation
- **Bid-Ask** — Provides liquidity on both sides in choppy markets
- **Regime Detection** — Automatically classifies market state across 3 timeframes (15m, 1h, 4h)
- **Regime Consensus** — Aggregates signals across timeframes with confidence scoring
- **Strategy Auto-Selection** — Picks optimal strategy based on detected regime

### ⚡ Dynamic Risk Management
- **Dynamic Leverage** — 1-10x based on volatility, conviction, and regime
- **Dynamic Position Sizing** — 1-5% of account based on confidence score
- **Always Uses Stops** — Every position has SL + TP on entry
- **Trailing Stop Loss** — Activates at 3% profit, trails by 1.5% from peak
- **Daily Loss Circuit Breaker** — Stops trading at 10% daily loss
- **Drawdown Protection** — Halts at 25% total drawdown
- **Max Position Limit** — Caps concurrent open positions (default: 3)
- **Portfolio Health Checks** — Validates risk limits before each screening cycle

### 📊 Market Analysis
- **Multi-Timeframe Regime Detection** — Consensus across 15m, 1h, 4h
- **Technical Indicators** — EMA (9/20/50/200), RSI, MACD, Bollinger Bands, ATR, VWAP, Momentum
- **Volume Analysis** — Volume ratio, trend detection, anomaly identification
- **Funding Rate Monitoring** — Tracks cost of carry across timeframes
- **Open Interest Tracking** — Monitors market participation and sentiment
- **Multi-Coin Scanning** — Simultaneous analysis of all configured assets

### 🧬 Self-Improving System
- **Trade Recording** — Every trade logged with regime, leverage, PnL, reasoning
- **Lesson Derivation** — Automatic lessons from wins/losses tagged by context
- **Parameter Evolution** — Every 10 trades, adjusts:
  - Stop loss % (based on actual loss patterns)
  - Take profit % (based on average winner size)
  - Max risk per trade (based on win rate)
  - Max leverage (based on high-leverage trade performance)
- **Lessons Injection** — Past lessons embedded into agent system prompts
- **Performance Analytics** — Win rate, avg win/loss, best/worst trade, avg leverage
- **Controlled Evolution** — Max 20% parameter change per step to prevent wild swings

### 📱 Telegram Integration
- **Remote Commands:**
  - `/status` — Account value, positions, PnL summary
  - `/screen` — Trigger screening cycle manually
  - `/pnl` — Full performance history + statistics
  - `/close <COIN>` — Close a specific position
  - `/help` — Command reference
- **Free-Form Chat** — Type any message to interact with the AI agent directly
- **Trade Notifications** — Alerts for order fills, position closes, claims
- **Position Reports** — Real-time PnL updates for open positions
- **Risk Alerts** — Warnings when circuit breakers or drawdown limits are hit
- **HTML Formatting** — Rich formatted messages with emojis and structure

### 💾 Data & Storage
- **Dual-Write Persistence** — JSON files + SQLite for redundancy
- **Position Tracking** — Real-time mark price, PnL, peak PnL, trailing status
- **SQLite Analytics** — Positions, snapshots, and trade history tables
- **Trade History** — Complete audit trail of all executed trades
- **State Recovery** — Full state restoration after restarts
- **Peak Account Value** — Tracks all-time high for drawdown calculation

### ⚙️ Configuration & Operations
- **Interactive Setup Wizard** — Guided configuration for network, keys, and parameters
- **Runtime Config Updates** — Agent can modify parameters via `update_config` tool
- **Environment + JSON Config** — `.env` for secrets, `user-config.json` for trading params
- **Testnet/Mainnet Support** — Easy switching between networks
- **Graceful Degradation** — API failures caught and logged, not crashed
- **Tool Duplicate Protection** — Write tools limited per cycle to prevent double-orders
- **Unified Logging** — Categorized logs (trade, risk, regime, agent, cron, evolve, lesson)
- **PM2 Compatible** — Process management with restart counter tracking

### 🎯 Supported Assets
- **BTC** — Bitcoin perpetual futures (tick size: $1)
- **SOL** — Solana perpetual futures (tick size: $0.01)

---

## Architecture

```
┌─────────────────────────────────────────────┐
│              TELEGRAM (Remote)               │
│  /status  /screen  /pnl  /close  /help      │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│            MAIN LOOP (index.js)              │
│  ┌─────────────────┐  ┌──────────────────┐  │
│  │ Screening Cycle │  │ Management Cycle │  │
│  │  every 5 min    │  │   every 60 sec   │  │
│  └────────┬────────┘  └────────┬─────────┘  │
└───────────┼────────────────────┼────────────┘
            │                    │
┌───────────▼────────────────────▼────────────┐
│            AGENT LOOP (agent.js)             │
│  ReAct pattern: Think → Tool → Think → Act  │
│  Model: nvidia/nemotron-3-super-120b:free   │
└───────────┬────────────────────┬────────────┘
            │                    │
┌───────────▼──────┐  ┌─────────▼────────────┐
│   MARKET DATA    │  │   HYPERLIQUID SDK    │
│  regime.js       │  │  hyperliquid.js      │
│  technicals.js   │  │  orders, positions   │
│  market.js       │  │  EIP-712 signing     │
└──────────┬───────┘  └─────────┬────────────┘
           │                    │
┌──────────▼────────────────────▼─────────────┐
│           LEARNING SYSTEM                    │
│  lessons.js — evolves every 10 trades       │
│  state.js — persistent position tracking    │
│  SQLite + JSON dual-write                   │
└─────────────────────────────────────────────┘
```

---

## Quick Start

### 1. Install Dependencies

```bash
cd /root/Solana/hyperliquid-agent
npm install
```

### 2. Setup (Interactive)

```bash
npm run setup
```

The wizard will ask for:
- Network (testnet/mainnet)
- HyperLiquid private key (64-char hex, NO 0x prefix)
- OpenRouter API key
- Telegram bot token (optional)
- Trading parameters

### 3. Start the Agent

```bash
npm start          # Live trading (uses .env config)
npm run dev        # Dry run mode (simulated)
npm run testnet    # Same as start — testnet is default
```

---

## Configuration

### `.env` — Secrets

```env
HYPERLIQUID_PRIVATE_KEY=your64charhexkey
HYPERLIQUID_BASE_URL=https://api.hyperliquid-testnet.xyz
HYPERLIQUID_INFO_URL=https://api.hyperliquid-testnet.xyz/info
HYPERLIQUID_EXCHANGE_URL=https://api.hyperliquid-testnet.xyz/exchange
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=your-openrouter-api-key
LLM_MODEL=nvidia/nemotron-3-super-120b-a12b:free
TELEGRAM_BOT_TOKEN=your-telegram-bot-token
TELEGRAM_CHAT_ID=your_chat_id
DRY_RUN=false
```

### `user-config.json` — Trading Parameters

All parameters can be changed at runtime via the `update_config` tool or by editing the file and restarting.

Key parameters:
| Parameter | Default | Description |
|-----------|---------|-------------|
| `maxLeverage` | 10 | Maximum leverage allowed |
| `defaultLeverage` | 5 | Default leverage for new trades |
| `maxRiskPct` | 5 | Max % of account risked per trade |
| `minRiskPct` | 1 | Min % of account risked per trade |
| `stopLossPct` | 3 | Stop loss % from entry |
| `takeProfitPct` | 6 | Take profit % from entry |
| `trailingTriggerPct` | 3 | Activate trailing stop at X% profit |
| `trailingStopPct` | 1.5 | Trail by X% from peak |
| `maxDailyLossPct` | 10 | Stop trading after X% daily loss |
| `minConfidence` | 0.65 | Minimum AI confidence to trade |
| `screeningIntervalMin` | 5 | How often to scan markets |
| `managementIntervalSec` | 60 | How often to check positions |

---

## Testnet Validation Checklist

Before going live on mainnet, validate the agent on testnet:

### Phase 1: Basic Functionality (Day 1-2)
- [ ] Agent starts without errors
- [ ] Can fetch account info via `/status`
- [ ] Can fetch market data for BTC and SOL
- [ ] Regime detection produces valid output
- [ ] Agent can place a limit order
- [ ] Agent can place a market order
- [ ] Agent can cancel orders
- [ ] Agent can close positions
- [ ] Stop loss and take profit orders work
- [ ] Telegram notifications arrive correctly

### Phase 2: Strategy Validation (Day 3-7)
- [ ] Agent correctly identifies trending regimes
- [ ] Agent correctly identifies ranging regimes
- [ ] Agent selects appropriate strategy per regime
- [ ] Position sizing is within risk limits
- [ ] Leverage is within configured range
- [ ] Stop losses are placed on every trade
- [ ] Trailing stops activate correctly
- [ ] Daily loss circuit breaker works (test by setting low threshold)

### Phase 3: Learning System (Day 7-14)
- [ ] Trades are recorded in lessons.json
- [ ] Lessons are injected into agent prompts
- [ ] After 10 trades, parameters auto-evolve
- [ ] Evolution changes are persisted to user-config.json
- [ ] Performance summary is accurate

### Phase 4: Edge Cases (Day 14-21)
- [ ] Agent handles API errors gracefully
- [ ] Agent handles rate limits correctly
- [ ] Agent recovers from restarts (state persists)
- [ ] Agent doesn't overtrade (respects max positions)
- [ ] Agent handles low-liquidity conditions

### Go-Live Criteria
- [ ] 50+ trades on testnet with positive or neutral PnL
- [ ] Win rate >= 40%
- [ ] No catastrophic failures (missed stops, infinite loops)
- [ ] All edge cases handled
- [ ] Comfortable with risk parameters

---

## Going Live on Mainnet

1. Run `npm run setup` again and select **mainnet**
2. Use your mainnet HyperLiquid wallet private key
3. Start with lower leverage (3-5x max) and smaller risk (1-2%)
4. Monitor closely for the first 24-48 hours
5. Gradually increase risk as confidence builds

```bash
# Update user-config.json for mainnet
{
  "hyperliquidBaseUrl": "https://api.hyperliquid.xyz",
  "hyperliquidInfoUrl": "https://api.hyperliquid.xyz/info",
  "hyperliquidExchangeUrl": "https://api.hyperliquid.xyz/exchange"
}
```

---

## File Structure

```
hyperliquid-agent/
├── index.js              # Main entry — cron scheduler + Telegram + CLI
├── agent.js              # ReAct agent loop (LLM reasoning + tool execution)
├── config.js             # Centralized config from user-config.json
├── prompt.js             # System prompt builder with market state
├── state.js              # Persistent state (SQLite + JSON dual-write)
├── lessons.js            # Learning system — auto-evolve every 10 trades
├── logger.js             # Unified logging + action tracking
├── telegram.js           # Telegram bot (inbound commands + outbound alerts)
├── user-config.json      # User configuration (edited by setup or evolution)
├── .env                  # Secrets (private keys, API keys)
├── package.json          # Dependencies
├── tools/
│   ├── hyperliquid.js    # HL SDK — EIP-712 signing, orders, positions, market data
│   ├── market.js         # Market data aggregator + regime scanning
│   ├── technicals.js     # Technical indicators (EMA, RSI, MACD, BB, ATR, VWAP)
│   ├── regime.js         # Market regime detection (trend/range/breakout/chop)
│   ├── risk.js           # Position sizing, leverage calc, portfolio health
│   ├── definitions.js    # OpenAI function calling tool definitions
│   └── executor.js       # Tool router + safety checks + config updates
└── scripts/
    └── setup.js          # Interactive setup wizard
```

---

## Risk Disclaimer

⚠️ **This is autonomous trading software. You can lose money.**

- Always start on **testnet** and validate thoroughly
- Never risk more than you can afford to lose
- The AI agent makes autonomous decisions — review its trades regularly
- Market conditions can change faster than the agent can adapt
- Past performance does not guarantee future results
- This software is provided AS-IS with no warranty

---

## License

Private use only. Not for redistribution.
