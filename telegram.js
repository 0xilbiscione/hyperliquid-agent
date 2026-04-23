/**
 * Telegram Integration — inbound commands + outbound notifications.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { log } from "./logger.js";
import { config } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || null;
const BASE = TOKEN ? `https://api.telegram.org/bot${TOKEN}` : null;
const OFFSET_FILE = path.join(__dirname, "telegram-offset.json");

let chatId = process.env.TELEGRAM_CHAT_ID || null;
let _offset = 0;
let _polling = false;

function loadOffset() {
  try {
    if (fs.existsSync(OFFSET_FILE)) {
      return JSON.parse(fs.readFileSync(OFFSET_FILE, "utf8")).offset || 0;
    }
  } catch { /**/ }
  return 0;
}

function saveOffset(offset) {
  try { fs.writeFileSync(OFFSET_FILE, JSON.stringify({ offset }), { mode: 0o600 }); } catch { /**/ }
}

_offset = loadOffset();

export function isEnabled() { return !!TOKEN; }

export async function sendMessage(text) {
  if (!TOKEN || !chatId) return;
  try {
    await fetch(`${BASE}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: String(text).slice(0, 4096) }),
    });
  } catch (e) { log("telegram_error", `sendMessage: ${e.message}`); }
}

export async function sendMarkdown(text) {
  if (!TOKEN || !chatId) return;
  try {
    await fetch(`${BASE}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: String(text).slice(0, 4096) }),
    });
  } catch (e) { log("telegram_error", `sendMarkdown: ${e.message}`); }
}

async function poll(onMessage) {
  while (_polling) {
    try {
      const res = await fetch(`${BASE}/getUpdates?offset=${_offset}&timeout=30`, {
        signal: AbortSignal.timeout(35000),
      });
      if (!res.ok) { await sleep(5000); continue; }
      const data = await res.json();
      for (const update of data.result || []) {
        _offset = update.update_id + 1;
        saveOffset(_offset);
        const msg = update.message;
        if (!msg?.text) continue;
        if (chatId && String(msg.chat.id) !== chatId) continue;
        await onMessage(msg.text.trim());
      }
    } catch (e) {
      if (!e.message?.includes("aborted")) log("telegram_error", `Poll error: ${e.message}`);
      await sleep(5000);
    }
  }
}

export function startPolling(onMessage) {
  if (!TOKEN) return;
  _polling = true;
  poll(onMessage);
  log("telegram", "Bot polling started");
}

export function stopPolling() { _polling = false; }

export async function notifyTrade(msg) {
  await sendMarkdown(msg);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
