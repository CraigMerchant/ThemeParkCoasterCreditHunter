import Anthropic from "@anthropic-ai/sdk";

// The SDK reads ANTHROPIC_API_KEY from the environment (loaded from .env).
export const anthropic = new Anthropic();

// Sonnet 5.5 is the cheaper default. Set CLAUDE_MODEL=claude-opus-5-5 for the
// strongest planner, or claude-haiku-5-5 for the cheapest.
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

// low | medium | high | xhigh | max. Medium is the suggested start for
// multi-step tool use on Sonnet 5.5; higher costs more tokens.
export const CLAUDE_EFFORT = process.env.CLAUDE_EFFORT || "medium";

// Prompt caching: CLAUDE_PROMPT_CACHE=true caches the tool definitions and
// system prompt, and each turn of the tool loop, so repeated input is billed
// at the cheaper cache-read rate.
export const PROMPT_CACHE = /^(1|true|yes|on)$/i.test(
  process.env.CLAUDE_PROMPT_CACHE ?? "",
);
