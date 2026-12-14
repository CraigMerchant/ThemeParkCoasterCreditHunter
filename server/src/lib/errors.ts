import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

// Errors arrive from anywhere (SDK, pg, our own); read their fields loosely.
type AnyError =
  | {
      code?: string;
      limit?: string;
      status?: number;
      message?: string;
    }
  | null
  | undefined;

const hasClaudeCredentials = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

function isCredentialProblem(err: AnyError) {
  if (err?.code === "plan_limit") return false;
  return (
    err instanceof Anthropic.AuthenticationError ||
    (!hasClaudeCredentials() && !(err instanceof Anthropic.APIError))
  );
}

// Message that's safe to show the client.
export function publicErrorMessage(err: AnyError): string {
  if (
    err?.code === "openrouter_auth" ||
    err instanceof OpenAI.AuthenticationError
  )
    return "OpenRouter API key is missing or invalid";
  if (err instanceof OpenAI.RateLimitError)
    return "OpenRouter rate limit reached, try again shortly";
  if (err instanceof OpenAI.APIError) return "OpenRouter request failed";
  if (isCredentialProblem(err)) return "Claude API key is missing or invalid";
  if (err instanceof Anthropic.RateLimitError)
    return "Claude API rate limit reached, try again shortly";
  if (err instanceof Anthropic.APIError) return "Claude API request failed";
  return err?.message || "Internal server error";
}

export function errorStatus(err: AnyError): number {
  if (err instanceof OpenAI.AuthenticationError) return 500;
  if (err instanceof OpenAI.RateLimitError) return 503;
  if (err instanceof OpenAI.APIError) return 502;
  if (isCredentialProblem(err)) return 500;
  if (err instanceof Anthropic.RateLimitError) return 503;
  if (err instanceof Anthropic.APIError) return 502;
  return err?.status || 500;
}

export function errorCode(err: AnyError): string {
  if (err?.code === "plan_limit") return `plan_limit_${err.limit}`;
  if (
    err?.code === "openrouter_auth" ||
    err instanceof OpenAI.AuthenticationError
  )
    return "openrouter_auth";
  if (err instanceof OpenAI.RateLimitError) return "openrouter_rate_limited";
  if (err instanceof OpenAI.APIError) return "openrouter_error";
  if (isCredentialProblem(err)) return "claude_auth";
  if (err instanceof Anthropic.RateLimitError) return "claude_rate_limited";
  if (err instanceof Anthropic.APIError) return "claude_error";
  return "server_error";
}
