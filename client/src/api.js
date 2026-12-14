import { apiBase } from "./apiBase.js";

// Where the API lives. Set VITE_API_URL when building for a deployed API (see
// client/.env.example); without it the app talks to the API on localhost.
const API_BASE = apiBase(import.meta.env.VITE_API_URL);

// The models the API lets a request pick, and its default:
// { default, models: [{ id, provider }] }. Resolves null if it can't be read.
export async function fetchModels() {
  try {
    const res = await fetch(`${API_BASE}/api/models`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export async function planTrip(query) {
  const res = await fetch(`${API_BASE}/api/trips/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body;
}

// Streams a plan from /api/trips/plan/stream (server-sent events over POST).
// onEvent(name, data) is called for each event; resolves with the final result.
export async function planTripStream(query, { onEvent, signal, model } = {}) {
  const res = await fetch(`${API_BASE}/api/trips/plan/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ query, ...(model && { model }) }),
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let result = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let event = "message";
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (!data) continue; // heartbeat comment
      const payload = JSON.parse(data);
      if (event === "error") throw new Error(payload.error);
      if (event === "done") result = payload.result;
      else onEvent?.(event, payload);
    }
  }
  if (!result) throw new Error("The plan stream ended early");
  return result;
}
