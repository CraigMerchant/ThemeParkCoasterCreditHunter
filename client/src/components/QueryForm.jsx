import { useState } from "react";

const MAX_LENGTH = 1000; // matches the API's limit

const EXAMPLES = [
  "I've got 4 days in May, flying into Amsterdam. Get me as many new credits as possible, and I'd rather skip kiddie coasters.",
  "A long weekend from Brussels in June, big thrill coasters only.",
];

const PROVIDER_LABELS = { anthropic: "Claude", openrouter: "OpenRouter" };

export default function QueryForm({
  onSubmit,
  disabled,
  initialQuery,
  models,
  model,
  onModelChange,
}) {
  const [query, setQuery] = useState(initialQuery ?? EXAMPLES[0]);

  function handleSubmit(e) {
    e.preventDefault();
    if (query.trim()) onSubmit(query.trim());
  }

  return (
    <form className="query-form" onSubmit={handleSubmit}>
      <label htmlFor="query">Where and when are you going?</label>
      <textarea
        id="query"
        rows={4}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        disabled={disabled}
        maxLength={MAX_LENGTH}
        aria-describedby="query-hint"
      />
      <p id="query-hint" className="query-hint">
        Ask about a theme park trip: where you're starting, when, how long, and
        what you like.
        <span
          className={
            query.length > MAX_LENGTH * 0.9 ? "count near-limit" : "count"
          }
        >
          {query.length}/{MAX_LENGTH}
        </span>
      </p>
      <div className="form-row">
        <div className="examples">
          {EXAMPLES.map((ex) => (
            <button
              type="button"
              key={ex}
              className="link"
              onClick={() => setQuery(ex)}
              disabled={disabled}
            >
              {ex.slice(0, 40)}…
            </button>
          ))}
        </div>
        <div className="submit-row">
          {models?.length > 1 && (
            <label className="model-picker">
              <span>Model</span>
              <select
                value={model}
                onChange={(e) => onModelChange(e.target.value)}
                disabled={disabled}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} ({PROVIDER_LABELS[m.provider] ?? m.provider})
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="submit" disabled={disabled || !query.trim()}>
            {disabled ? "Planning…" : "Plan my trip"}
          </button>
        </div>
      </div>
    </form>
  );
}
