# HyperLiquid Autonomous AI Agent — Project Context

## Project Overview

This is an **autonomous AI trading agent** for the HyperLiquid Perpetual Exchange, trading BTC and SOL perpetual futures. It uses a **ReAct pattern** (Think → Tool → Think → Act) powered by an LLM (via OpenRouter, default: `deepseek/deepseek-v3.2`) to make autonomous trading decisions.

### Key Capabilities
- **Hybrid-Adaptive Strategy**: Automatically detects market regimes (trending, ranging, breakout, chop) across 3 timeframes (15m, 1h, 4h) and switches strategies accordingly
- **Dynamic Risk Management**: 1-10x leverage, 1-5% risk per trade, always uses stops, trailing stops, daily loss circuit breaker, drawdown protection
- **Self-Improving**: Records every trade, derives lessons, and auto-evolves parameters every 10 trades (stop loss, take profit, risk %, leverage)
- **Telegram Control**: Remote monitoring and interaction via `/status`, `/screen`, `/pnl`, `/close`, and free-form chat with the AI
- **Dual Storage**: SQLite + JSON dual-write for position tracking and analytics

## Architecture

```
index.js (Main Loop)
  ├── Screening Cycle (every 5 min): scans markets → agentLoop → decides trades
  ├── Management Cycle (every 60 sec): monitors open positions, checks stops/TPs
  └── Telegram: polls for commands, sends alerts

agent.js (ReAct Agent)
  ├── LLM reasoning via OpenAI SDK → OpenRouter
  ├── Tool execution via executor.js
  └── Max 20 steps per cycle, with duplicate-call protection

tools/
  ├── hyperliquid.js  — HL SDK: EIP-712 signing, orders, positions, market data
  ├── market.js       — Market data aggregator + regime scanning
  ├── regime.js       — Market regime detection (trend/range/breakout/chop)
  ├── technicals.js   — Technical indicators (EMA, RSI, MACD, BB, ATR, VWAP)
  ├── risk.js         — Position sizing, leverage calc, portfolio health
  ├── executor.js     — Tool router + safety checks + config updates
  └── definitions.js  — OpenAI function calling tool definitions

state.js       — Persistent state: SQLite + JSON dual-write
lessons.js     — Learning system: trade recording, lesson derivation, parameter evolution
config.js      — Centralized config from user-config.json + .env
prompt.js      — System prompt builder with live market state
telegram.js    — Telegram bot: long-polling + HTML message formatting
logger.js      — Unified logging with categorized levels
```

## Building and Running

### Prerequisites
- **Node.js >= 18** (ESM module)

### Install Dependencies
```bash
npm install
```

### Setup (Interactive Wizard)
```bash
npm run setup
```
The wizard configures: network (testnet/mainnet), HyperLiquid private key, OpenRouter API key, Telegram bot token, and trading parameters.

### Running
```bash
npm start          # Live trading (reads .env + user-config.json)
npm run dev        # Dry run mode (DRY_RUN=true)
npm run testnet    # Same as start (testnet is default)
```

### Configuration Files

**`.env`** — Secrets (not committed to git):
- `HYPERLIQUID_PRIVATE_KEY` — 64-char hex, no `0x` prefix
- `LLM_API_KEY` — OpenRouter API key
- `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` — Optional
- `DRY_RUN` — Set `true` for simulation

**`user-config.json`** — Trading parameters (all runtime-editable):
| Parameter | Default | Description |
|-----------|---------|-------------|
| `maxLeverage` | 10 | Maximum leverage |
| `maxRiskPct` | 5 | Max % of account per trade |
| `stopLossPct` | 3 | Stop loss % from entry |
| `takeProfitPct` | 6 | Take profit % from entry |
| `trailingTriggerPct` | 3 | Activate trailing stop at X% profit |
| `maxDailyLossPct` | 10 | Halt after X% daily loss |
| `minConfidence` | 0.65 | Minimum AI confidence to trade |
| `screeningIntervalMin` | 5 | Market scan frequency |
| `managementIntervalSec` | 60 | Position check frequency |

## Development Conventions

- **ESM modules** (`"type": "module"` in package.json)
- **No bundler** — direct Node.js execution
- **Dual-write pattern** — critical state written to both JSON file and SQLite
- **Graceful degradation** — API failures are caught and logged, not crashed
- **Tool duplicate protection** — write tools (orders) limited to 1 call per coin per agent cycle
- **Logging** — categorized by level (`trade`, `risk`, `regime`, `agent`, `cron`, `evolve`, `lesson`, etc.) to `hyperliquid-agent.log`
- **State files** — `state.json` (positions), `hyperliquid.db` (SQLite analytics), `lessons.json` (trade history + lessons), `telegram-offset.json` (polling state)
- **Config reload** — `reloadConfig()` called after parameter evolution to pick up changes at runtime

## Key Design Patterns

1. **ReAct Agent Loop**: LLM receives system prompt with live market data, account state, performance history, and lessons. It reasons, calls tools, and iterates up to `maxSteps` (20).
2. **Regime Detection**: Analyzes EMA alignment, RSI, Bollinger Bands, volume, and momentum across 15m/1h/4h to classify market as trending_up, trending_down, ranging, breakout_up/down, volatile_chop, or consolidation.
3. **Parameter Evolution**: Every 10 trades, analyzes win rate, avg win/loss, high-leverage performance, and nudges `stopLossPct`, `takeProfitPct`, `maxRiskPct`, and `maxLeverage` by max 20% per step.
4. **Portfolio Health Checks**: Before each screening cycle, checks daily loss limit and drawdown limit. Halts trading if thresholds breached.
5. **Trailing Stop System**: Tracks peak PnL per position. Activates trailing when profit >= `trailingTriggerPct`, exits when price drops `trailingStopPct` from peak.

## Telegram Commands

| Command | Description |
|---------|-------------|
| `/status` | Account value, positions, PnL summary |
| `/screen` | Trigger screening cycle manually |
| `/pnl` | Full performance history + stats |
| `/close <COIN>` | Close a specific position |
| `/help` | Command reference |
| (any text) | Pass to AI agent for free-form interaction |

## Risk Disclaimer

This is autonomous trading software. Always start on testnet. Never risk more than you can afford to lose. The AI makes autonomous decisions — review its trades regularly.
