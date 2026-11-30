import Markdown from "./Markdown.jsx";
const TOOL_LABELS = {
  get_ride_log: "Checking your ride log",
  find_parks_near: "Finding parks nearby",
  get_coasters: "Looking up coasters",
  get_travel_time: "Working out drive times",
  check_opening: "Checking opening days",
  save_itinerary: "Writing up your itinerary",
};

export default function Progress({ steps, thinking, text, elapsed, onCancel }) {
  return (
    <section className="progress" aria-live="polite">
      <div className="progress-head">
        <span className="spinner" aria-hidden="true" />
        <strong>Planning your trip…</strong>
        <span className="elapsed">{elapsed}s</span>
        <button type="button" className="link" onClick={onCancel}>
          Cancel
        </button>
      </div>

      {steps.length > 0 && (
        <ol className="steps">
          {steps.map((step) => (
            <li key={step.id} className={step.status}>
              <span className="step-icon" aria-hidden="true">
                {step.status === "done"
                  ? "✓"
                  : step.status === "failed"
                    ? "↻"
                    : "…"}
              </span>
              {TOOL_LABELS[step.name] ?? step.name}
              {step.summary && (
                <span className="step-summary"> · {step.summary}</span>
              )}
            </li>
          ))}
        </ol>
      )}

      {thinking && <p className="thinking">{thinking}</p>}
      {text && <Markdown className="answer streaming">{text}</Markdown>}
    </section>
  );
}
