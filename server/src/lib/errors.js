import Anthropic from "@anthropic-ai/sdk";

const hasClaudeCredentials = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

function isCredentialProblem(err) {
  if (err?.code === "plan_limit") return false;
  return (
    err instanceof Anthropic.AuthenticationError ||
    (!hasClaudeCredentials() && !(err instanceof Anthropic.APIError))
  );
}

// Message that's safe to show the client.
export function publicErrorMessage(err) {
  if (isCredentialProblem(err)) return "Claude API key is missing or invalid";
  if (err instanceof Anthropic.RateLimitError)
    return "Claude API rate limit reached, try again shortly";
  if (err instanceof Anthropic.APIError) return "Claude API request failed";
  return err.message || "Internal server error";
}

export function errorStatus(err) {
  if (isCredentialProblem(err)) return 500;
  if (err instanceof Anthropic.RateLimitError) return 503;
  if (err instanceof Anthropic.APIError) return 502;
  return err.status || 500;
}

export function errorCode(err) {
  if (err?.code === "plan_limit") return `plan_limit_${err.limit}`;
  if (isCredentialProblem(err)) return "claude_auth";
  if (err instanceof Anthropic.RateLimitError) return "claude_rate_limited";
  if (err instanceof Anthropic.APIError) return "claude_error";
  return "server_error";
}
