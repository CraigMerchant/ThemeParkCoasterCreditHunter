import Anthropic from "@anthropic-ai/sdk";

// The SDK reads ANTHROPIC_API_KEY from the environment (loaded from .env).
export const anthropic = new Anthropic();

// Haiku 5.5 is the default (cheapest). Set CLAUDE_MODEL=claude-sonnet-5-5 for a
// stronger planner, or claude-opus-5-5 for the strongest.
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";

// Models whose refusals the API can retry on another model (server-side
// fallbacks). Haiku 5.5 has none: a list of fallbacks there returns a 400.
const SERVER_FALLBACK_MODELS = new Set([
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
]);
export const supportsServerFallbacks = (model: string) =>
  SERVER_FALLBACK_MODELS.has(model);

// low | medium | high | xhigh | max. Medium is the suggested start for
// multi-step tool use on Sonnet 5.5; higher costs more tokens.
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const CLAUDE_EFFORT = (process.env.CLAUDE_EFFORT || "medium") as Effort;

// Prompt caching: CLAUDE_PROMPT_CACHE=true caches the tool definitions and
// system prompt, and each turn of the tool loop, so repeated input is billed
// at the cheaper cache-read rate.
export const PROMPT_CACHE = /^(1|true|yes|on)$/i.test(
  process.env.CLAUDE_PROMPT_CACHE ?? "",
);
