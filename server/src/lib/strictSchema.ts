// Strict tool use guarantees Claude's tool input matches the schema, but only
// supports part of JSON Schema. This returns a copy without the unsupported
// keywords (the tool's own parse() still checks them), with
// additionalProperties: false on every object as strict mode requires.
const UNSUPPORTED = new Set([
  "$schema",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "default",
]);

type Json = any;

export function strictSchema(node: Json): Json {
  if (Array.isArray(node)) return node.map(strictSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, Json> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED.has(key)) continue;
    // Keep property names as they are; only clean the schemas inside them.
    out[key] =
      key === "properties" || key === "$defs"
        ? Object.fromEntries(
            Object.entries(value as Record<string, Json>).map(([k, v]) => [
              k,
              strictSchema(v),
            ]),
          )
        : strictSchema(value);
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}
