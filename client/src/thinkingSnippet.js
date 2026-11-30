// The latest part of Claude's reasoning, cut at a sentence (or at least a
// word) boundary so it never starts mid-word or mid-sentence.
export const THINKING_BUFFER = 4000; // how much of the current step's reasoning to keep
export const THINKING_SHOWN = 400; // roughly how much to show

export function thinkingSnippet(text, max = THINKING_SHOWN) {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;

  const tail = trimmed.slice(-max);
  // Prefer the start of a sentence or paragraph inside the tail.
  const sentence = tail.search(/(?<=[.!?])\s+(?=\S)|\n+(?=\S)/);
  if (sentence !== -1 && sentence < tail.length - 40) {
    return tail.slice(sentence).trimStart();
  }
  // Otherwise start at the next word and show that it's a continuation.
  const space = tail.indexOf(" ");
  return `…${space === -1 ? tail : tail.slice(space + 1)}`;
}
