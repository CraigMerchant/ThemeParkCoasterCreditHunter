import { useState } from "react";
import { exampleCredit } from "../examples.js";
import Markdown from "./Markdown.jsx";
import TripMap, { dayColor } from "./TripMap.jsx";

const STATUS_LABELS = {
  open: "Open",
  likely_open: "Likely open",
  closed: "Closed",
  likely_closed: "Likely closed",
  unknown: "Unknown",
  private_event: "Private event",
};

const RIDE_ALL = {
  comfortable: { label: "Time for all of them", tone: "ok" },
  tight: { label: "Tight on time", tone: "warn" },
  unlikely: { label: "Unlikely to ride them all", tone: "bad" },
};

function Conditions({ conditions }) {
  if (!conditions) return null;
  return (
    <div className="conditions">
      {conditions.crowdLevel != null && (
        <span className="crowd" title="Predicted crowd level, 1 to 10">
          <span className="crowd-bar" aria-hidden="true">
            <span style={{ width: `${conditions.crowdLevel * 10}%` }} />
          </span>
          Crowds {conditions.crowdLevel}/10
          {conditions.crowdLabel ? ` · ${conditions.crowdLabel}` : ""}
        </span>
      )}
      {conditions.highC != null && (
        <span title="Climate average for this day of the year">
          {Math.round(conditions.highC)}°C / {Math.round(conditions.lowC)}°C
        </span>
      )}
      {conditions.rainChancePct != null && (
        <span>{Math.round(conditions.rainChancePct)}% chance of rain</span>
      )}
      <p className="conditions-summary">{conditions.summary}</p>
    </div>
  );
}

// Opens Theme Park Atlas in a new tab; plain text when there's no link.
function AtlasLink({ href, children }) {
  if (!href) return children;
  return (
    <a
      className="atlas-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <span className="visually-hidden">
        {" "}
        (opens Theme Park Atlas in a new tab)
      </span>
    </a>
  );
}

function Stop({ stop }) {
  const rideAll = stop.rideAll && RIDE_ALL[stop.rideAll.verdict];
  const verified =
    stop.openingStatus === "open" && stop.openingConfidence !== "low";
  return (
    <div className="stop">
      <div className="stop-head">
        <h4>
          <AtlasLink href={stop.parkUrl}>{stop.parkName}</AtlasLink>
        </h4>
        <span className={`badge ${verified ? "ok" : "warn"}`}>
          {STATUS_LABELS[stop.openingStatus] ?? stop.openingStatus}
          {stop.openingConfidence && stop.openingConfidence !== "high"
            ? ` (${stop.openingConfidence} confidence)`
            : ""}
        </span>
      </div>
      <p className="meta">
        {stop.hours && <span>{stop.hours}</span>}
        {stop.driveMinutesFromPrevious != null && (
          <span>{stop.driveMinutesFromPrevious} min drive</span>
        )}
        <span>
          {stop.newCoasters.length} new credit
          {stop.newCoasters.length === 1 ? "" : "s"}
        </span>
      </p>
      <Conditions conditions={stop.conditions} />
      {stop.queueSource && (
        <p className="queue-source">
          {stop.queueSource === "queue_history"
            ? "Queue times based on recorded waits at this park"
            : "Queue times estimated from the crowd level (no recorded waits yet)"}
        </p>
      )}
      {rideAll && (
        <p className={`ride-all ${rideAll.tone}`}>
          <strong>{rideAll.label}</strong>
          {stop.rideAll.estMinutesNeeded != null &&
            ` · about ${Math.round(stop.rideAll.estMinutesNeeded / 6) / 10} h needed`}
          {stop.rideAll.note && <span> · {stop.rideAll.note}</span>}
        </p>
      )}
      <ul className="coasters">
        {stop.newCoasters.map((c) => (
          <li key={c.rideId}>
            <AtlasLink href={c.url}>{c.name}</AtlasLink>
            {c.typicalWaitMin != null && (
              <span className="wait"> · ~{c.typicalWaitMin} min wait</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Shown on a saved example plan instead of a live one.
function ExampleBanner({ result }) {
  const [copied, setCopied] = useState(false);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the link is still in the address bar.
    }
  }
  return (
    <div className="example-banner">
      <p>
        <strong>Example plan.</strong>{" "}
        {exampleCredit(result.model, result.example)}. Opening days, crowds and
        ride logs are as of then; plan your own trip above for live results.
      </p>
      <button type="button" className="link" onClick={copyLink}>
        {copied ? "Link copied" : "Copy link"}
      </button>
    </div>
  );
}

export default function Itinerary({ result }) {
  const { itinerary, answer, usage, refusal } = result;

  if (refusal) {
    return (
      <p className="error">
        Claude declined this request
        {refusal.explanation ? `: ${refusal.explanation}` : "."}
      </p>
    );
  }

  // No structured plan came back: show Claude's text answer instead.
  if (!itinerary) {
    return (
      <section className="result">
        <Markdown className="answer">
          {answer || "No plan was returned."}
        </Markdown>
      </section>
    );
  }

  return (
    <section className="result">
      {result.example && <ExampleBanner result={result} />}
      <div className="summary">
        <h2>{itinerary.title}</h2>
        <p className="total">
          <strong>{itinerary.totalNewCredits}</strong> new credits from{" "}
          {itinerary.startLocation}
        </p>
        <p>{itinerary.summary}</p>
      </div>

      {itinerary.warnings.length > 0 && (
        <div className="warnings">
          <h3>Things to check</h3>
          <ul>
            {itinerary.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <TripMap days={itinerary.days} />

      <div className="days">
        {itinerary.days.map((day, i) => (
          <article className="day" key={day.dayNumber}>
            <h3>
              <span
                className="day-swatch"
                style={{ background: dayColor(i) }}
                aria-hidden="true"
              />
              Day {day.dayNumber}
              {day.date && (
                <span className="date">
                  {new Date(`${day.date}T12:00:00`).toLocaleDateString(
                    undefined,
                    { weekday: "short", day: "numeric", month: "short" },
                  )}
                </span>
              )}
            </h3>
            {day.stops.map((stop) => (
              <Stop key={stop.parkId} stop={stop} />
            ))}
            {day.notes && <p className="notes">{day.notes}</p>}
          </article>
        ))}
      </div>

      {answer && (
        <details className="answer-details">
          <summary>Claude's notes</summary>
          <Markdown className="answer">{answer}</Markdown>
        </details>
      )}

      {usage && (
        <p className="usage">
          {result.model} · {usage.apiCalls} calls ·{" "}
          {usage.inputTokens.toLocaleString()} input /{" "}
          {usage.outputTokens.toLocaleString()} output tokens
          {result.promptCache &&
            ` · ${usage.cacheReadTokens.toLocaleString()} read from cache`}
        </p>
      )}
    </section>
  );
}
