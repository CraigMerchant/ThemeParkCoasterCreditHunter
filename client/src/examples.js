// Example plans: real plans saved from an eval run (see server/eval/), shown
// instantly with no API call, so anyone can see what Credit Hunter does
// without waiting or spending anything. Each has a link: ?example=<id>.
import examples from "./examples/examples.json" with { type: "json" };

export const EXAMPLES = examples;

export function findExample(id, list = EXAMPLES) {
  return list.find((e) => e.id === id) ?? null;
}

/** The example named in a URL's ?example= parameter, or null. */
export function exampleFromUrl(href, list = EXAMPLES) {
  const id = new URL(href).searchParams.get("example");
  return id ? findExample(id, list) : null;
}

/** The same URL with ?example= set to id, or removed when id is null. */
export function urlWithExample(href, id) {
  const url = new URL(href);
  if (id) url.searchParams.set("example", id);
  else url.searchParams.delete("example");
  return url.toString();
}

/** "Planned by claude-haiku-5-5 on 30 Nov 2026 in 52s for $0.011" */
export function exampleCredit(model, example, locale) {
  const date = new Date(example.plannedAt).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return `Planned by ${model} on ${date} in ${example.seconds}s for $${example.costUsd.toFixed(3)}`;
}
