/**
 * Core ReAct Agent Loop — LLM reasoning + tool execution.
 */
import OpenAI from "openai";
import { jsonrepair } from "jsonrepair";
import { buildSystemPrompt } from "./prompt.js";
import { executeTool } from "./tools/executor.js";
import { tools } from "./tools/definitions.js";
import { config } from "./config.js";
import { log } from "./logger.js";
import { getAccountInfo } from "./tools/hyperliquid.js";
import { getMarketData } from "./tools/market.js";
import { getStateSummary, getPositions } from "./state.js";
import { getLessonsForPrompt, getPerformanceSummary } from "./lessons.js";

// Lazy client init — dotenv may not be loaded yet when this module is imported
let _client = null;
function getClient() {
  if (!_client) {
    _client = new OpenAI({
      baseURL: process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1",
      apiKey: process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY,
      timeout: 5 * 60 * 1000,
      maxRetries: 0,
    });
  }
  return _client;
}

async function createCompletion(client, params) {
  return await client.chat.completions.create(params);
}

export async function agentLoop(goal, maxSteps = config.llm.maxSteps, options = {}) {
  const { requireTool = false } = options;

  // Gather context — parallel API calls
  const [accountInfo, stateSummary, ...marketData] = await Promise.all([
    getAccountInfo().catch(e => { log("warn", `Account fetch: ${e.message}`); return null; }),
    getStateSummary(),
    ...config.trading.coins.map(coin => getMarketData(coin).catch(e => {
      log("warn", `Market data for ${coin}: ${e.message}`);
      return null;
    })),
  ]).then(results => {
    const [account, state, ...markets] = results;
    return [account, state, markets.filter(Boolean)];
  });

  const lessons = getLessonsForPrompt({ limit: 10 });
  const perfSummary = getPerformanceSummary();

  const systemPrompt = buildSystemPrompt(accountInfo, marketData, stateSummary, lessons, perfSummary);

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: goal },
  ];

  // Track write tools to prevent duplicates — keyed by tool:coin so different coins are independent
  const WRITE_TOOLS = new Set(["place_limit_order", "place_market_order", "close_position"]);
  const usedThisCycle = {}; // { "place_limit_order:BTC": 2, ... }
  let sawToolCall = false;

  for (let step = 0; step < maxSteps; step++) {
    log("agent", `Step ${step + 1}/${maxSteps}`);

    try {
      // Force tool call on step 0 for action intents
      const ACTION_INTENT = /\b(buy|sell|long|short|open|close|place|cancel|deploy|enter)\b/i;
      // Some free models don't support tool_choice: "required"
      const supportsToolChoice = !config.llm.model.includes(":free");
      const toolChoice = (supportsToolChoice && step === 0 && ACTION_INTENT.test(goal)) ? "required" : "auto";

      // Handle system role compatibility for providers that don't support it
      let compatMessages = messages;
      // Check if current model is a ":free" tier that may have role restrictions
      const mayNeedCompat = config.llm.model.includes(":free");

      const response = await createCompletion(
        getClient(),
        {
          model: config.llm.model,
          messages: compatMessages,
          tools,
          tool_choice: toolChoice,
          temperature: config.llm.temperature,
          max_tokens: config.llm.maxTokens,
        },
      );

      // If compatibility fallback was needed and we got no choices, retry with role-fix
      if (!response.choices?.length && mayNeedCompat) {
        const errMsg = response.error?.message || "";
        if (errMsg.includes("invalid message role") || (errMsg.includes("role") && errMsg.includes("system"))) {
          log("agent", "Provider rejected role:system — retrying with compatibility fallback");
          const [sys, ...rest] = messages;
          const firstUser = rest.findIndex(m => m.role === "user");
          if (firstUser >= 0 && sys?.role === "system") {
            compatMessages = [...rest];
            compatMessages[firstUser] = {
              ...compatMessages[firstUser],
              content: `[System]\n${sys.content}\n\n[User]\n${compatMessages[firstUser].content}`,
            };
          }
          const retryResponse = await createCompletion(
            getClient(),
            {
              model: config.llm.model,
              messages: compatMessages,
              tools,
              tool_choice: toolChoice,
              temperature: config.llm.temperature,
              max_tokens: config.llm.maxTokens,
            },
          );
          Object.assign(response, retryResponse);
        }
      }

      if (!response.choices?.length) {
        const errMsg = response.error?.message || "empty response";
        log("error", `LLM returned no choices: ${errMsg}`);
        return { content: "LLM unavailable — cycle skipped", toolCalls: 0, skipped: true };
      }

      const msg = response.choices[0].message;

      // Repair malformed tool call JSON
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
          if (tc.function?.arguments) {
            try {
              JSON.parse(tc.function.arguments);
            } catch {
              try {
                tc.function.arguments = JSON.stringify(JSON.parse(jsonrepair(tc.function.arguments)));
              } catch {
                tc.function.arguments = "{}";
              }
            }
          }
        }
      }

      // Push the response to the active message set
      const targetMessages = compatMessages !== messages ? compatMessages : messages;
      targetMessages.push(msg);

      // No tool calls → done
      if (!msg.tool_calls || msg.tool_calls.length === 0) {
        if (!msg.content) {
          messages.pop();
          continue;
        }
        if (requireTool && !sawToolCall) {
          messages.pop();
          messages.push({
            role: "system",
            content: "You must use a tool for this request. Do not answer from memory.",
          });
          continue;
        }
        log("agent", `Final answer: ${msg.content.slice(0, 200)}`);
        return { content: msg.content, toolCalls: 0 };
      }

      sawToolCall = true;

      // Execute tool calls
      const toolResults = await Promise.all(msg.tool_calls.map(async (tc) => {
        const name = tc.function.name.replace(/<.*$/, "").trim();

        // Prevent duplicate write tools — check by tool:coin key, use configurable limit
        if (WRITE_TOOLS.has(name)) {
          // Extract coin from arguments for per-coin tracking
          let coinArg = "";
          try {
            const args = JSON.parse(tc.function.arguments);
            coinArg = args.coin || "";
          } catch { /**/ }

          const key = `${name}:${coinArg}`;
          const currentCount = usedThisCycle[key] || 0;
          const limit = config.cooldowns?.testMode ? 0 : (config.cooldowns?.cycleToolLimit ?? 1);

          if (limit > 0 && currentCount >= limit) {
            log("agent", `Blocked duplicate ${key} (${currentCount}/${limit} this cycle)`);
            return {
              role: "tool",
              tool_call_id: tc.id,
              content: JSON.stringify({ blocked: true, reason: `${name} already used ${limit}x this cycle for ${coinArg}` }),
            };
          }
          usedThisCycle[key] = currentCount + 1;
        }

        let args;
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          args = {};
        }

        const result = await executeTool(name, args);

        return {
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        };
      }));

      targetMessages.push(...toolResults);

    } catch (error) {
      log("error", `Agent loop error at step ${step}: ${error.message}`);
      // Don't crash the entire cycle — log and gracefully exit
      log("error", `Cycle aborted at step ${step}: ${error.message}`);
      return { content: `Error at step ${step}: ${error.message}`, toolCalls: 0, error: true };
    }
  }

  log("agent", "Max steps reached");
  return { content: "Max steps reached. Review logs.", toolCalls: 0 };
}
