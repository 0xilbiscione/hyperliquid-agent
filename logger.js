import fs from "fs";

const LOG_LEVELS = {
  error:   "🔴 ERROR",
  warn:    "🟡 WARN",
  info:    "🔵 INFO",
  trade:   "💰 TRADE",
  risk:    "⚠️  RISK",
  regime:  "📊 REGIME",
  agent:   "🤖 AGENT",
  cron:    "⏰ CRON",
  telegram:"📱 TELEGRAM",
  startup:"🚀 STARTUP",
  lesson:  "📝 LESSON",
  evolve:  "🧬 EVOLVE",
};

const LOG_FILE = "./hyperliquid-agent.log";

export function log(level, message) {
  const ts = new Date().toISOString();
  const prefix = LOG_LEVELS[level] || `[${level.toUpperCase()}]`;
  const line = `[${ts}] [${prefix}] ${message}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + "\n");
  } catch { /* ignore */ }
}

export function logAction(action) {
  const entry = {
    ts: new Date().toISOString(),
    ...action,
  };
  log("trade", JSON.stringify(entry));
}

export function broadcastEvent(event, data = {}) {
  log("info", `[EVENT] ${event} ${JSON.stringify(data)}`);
}
