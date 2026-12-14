// Which models can plan a trip.
//
// Claude is the default and runs on Anthropic's API with its own tool loop
// (prompt caching, adaptive thinking, task budgets, server-side fallbacks).
// Any other model runs through OpenRouter (https://openrouter.ai), which
// serves hundreds of models behind one OpenAI-compatible API. OpenRouter ids
// have a slash, e.g. "openai/gpt-5.2" or "google/gemini-3-pro"; Claude ids
// don't ("claude-haiku-5-5").
//
//   CLAUDE_MODEL     the default model (default claude-haiku-5-5). It can be
//                    an OpenRouter id too.
//   PLANNER_MODELS   more models a request may pick, comma-separated, e.g.
//                    "claude-sonnet-5-5,openai/gpt-5.2". Requests can only use
//                    the default or these, so nobody can pick an expensive model.

export const DEFAULT_MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";

export type Provider = "anthropic" | "openrouter";

export const providerFor = (model: string): Provider =>
  model.includes("/") ? "openrouter" : "anthropic";

export function allowedModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const extra = (env.PLANNER_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return [...new Set([env.CLAUDE_MODEL || DEFAULT_MODEL, ...extra])];
}

export const modelList = (env: NodeJS.ProcessEnv = process.env) =>
  allowedModels(env).map((id) => ({ id, provider: providerFor(id) }));
