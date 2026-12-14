import OpenAI from "openai";

// OpenRouter speaks the OpenAI chat completions API, so the OpenAI SDK talks
// to it with a different base URL and key.
export const OPENROUTER_BASE_URL =
  process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";

export class MissingOpenRouterKeyError extends Error {
  status = 500;
  code = "openrouter_auth";
  constructor() {
    super("OPENROUTER_API_KEY is not set, so only Claude models can plan");
  }
}

let client: OpenAI | null = null;
export function openrouter(): OpenAI {
  if (!process.env.OPENROUTER_API_KEY) throw new MissingOpenRouterKeyError();
  client ??= new OpenAI({
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: OPENROUTER_BASE_URL,
    // Optional app attribution on openrouter.ai.
    defaultHeaders: { "X-Title": "Credit Hunter" },
  });
  return client;
}

/** For tests: forget the client so the next call reads the env again. */
export function resetOpenRouterClient() {
  client = null;
}
