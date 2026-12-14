import { useEffect, useRef, useState } from "react";
import { fetchModels, planTripStream } from "./api.js";
import QueryForm from "./components/QueryForm.jsx";
import Progress from "./components/Progress.jsx";
import Itinerary from "./components/Itinerary.jsx";
import logo from "./assets/icon_coaster.svg";

import { THINKING_BUFFER, thinkingSnippet } from "./thinkingSnippet.js";
import { EXAMPLES, exampleFromUrl, urlWithExample } from "./examples.js";

const setUrlExample = (id) =>
  window.history.replaceState(
    null,
    "",
    urlWithExample(window.location.href, id),
  );

export default function App() {
  // A shared example link (?example=<id>) opens straight on that plan.
  const [initialExample] = useState(() => exampleFromUrl(window.location.href));
  const [result, setResult] = useState(initialExample?.result ?? null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [steps, setSteps] = useState([]);
  const [thinking, setThinking] = useState("");
  const [text, setText] = useState("");
  const abortRef = useRef(null);
  // Models the API offers; the picker only shows when there's a choice.
  const [models, setModels] = useState(null);
  const [model, setModel] = useState("");

  useEffect(() => {
    fetchModels().then((list) => {
      if (!list) return;
      setModels(list.models);
      setModel(list.default);
    });
  }, []);

  useEffect(() => {
    if (!loading) return;
    setElapsed(0);
    const started = Date.now();
    const id = setInterval(
      () => setElapsed(Math.round((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, [loading]);

  function handleEvent(event, data) {
    if (event === "thinking") {
      setThinking((t) => (t + data.delta).slice(-THINKING_BUFFER));
    } else if (event === "text") {
      setText((t) => t + data.delta);
    } else if (event === "tool_call") {
      // A new step of work: clear the previous reasoning snippet.
      setThinking("");
      setSteps((s) => [
        ...s,
        { id: s.length, name: data.name, status: "running" },
      ]);
    } else if (event === "tool_end") {
      setSteps((s) => {
        // Tools run in the order Claude called them, so close the oldest
        // running step with this name.
        const i = s.findIndex(
          (step) => step.name === data.name && step.status === "running",
        );
        if (i === -1) return s;
        const next = [...s];
        next[i] = {
          ...next[i],
          status: data.ok ? "done" : "failed",
          summary: data.summary,
        };
        return next;
      });
    }
  }

  function showExample(example) {
    abortRef.current?.abort();
    setError(null);
    setResult(example.result);
    setUrlExample(example.id);
  }

  async function handleSubmit(query) {
    setUrlExample(null);

    // Hold on to the abort so we can cancel
    const controller = new AbortController();
    abortRef.current = controller;

    // Reset state
    setLoading(true);
    setError(null);
    setResult(null);
    setSteps([]);
    setThinking("");
    setText("");

    try {
      setResult(
        await planTripStream(query, {
          model: model || undefined,
          onEvent: handleEvent,
          signal: controller.signal,
        }),
      );
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  }

  return (
    <div className="app-frame">
      <header className="topbar">
        <a className="brand" href="/">
          <img className="brand-logo" src={logo} alt="" />
          <span>CREDIT HUNTER</span>
        </a>
        <span className="topbar-note">
          from{" "}
          <a href="https://themeparkatlas.app" target="_blank">
            Theme Park Atlas
          </a>
        </span>
      </header>

      <main className="app">
        <section className="intro">
          <p className="eyebrow">Trip planner</p>
          <h1>Hunt down new credits</h1>
          <p className="tagline">
            Tell us where and when you&apos;re going. We&apos;ll plan the days
            that get you the most coasters you haven&apos;t ridden yet.
          </p>
        </section>

        <QueryForm
          onSubmit={handleSubmit}
          disabled={loading}
          initialQuery={initialExample?.query}
          models={models}
          model={model}
          onModelChange={setModel}
        />

        <nav className="example-plans" aria-label="Example plans">
          <span>No time to wait? See an example plan:</span>
          {EXAMPLES.map((example) => (
            <a
              key={example.id}
              href={`?example=${example.id}`}
              onClick={(e) => {
                e.preventDefault();
                showExample(example);
              }}
            >
              {example.label}
            </a>
          ))}
        </nav>

        {loading && (
          <Progress
            steps={steps}
            thinking={thinkingSnippet(thinking)}
            text={text}
            elapsed={elapsed}
            onCancel={() => abortRef.current?.abort()}
          />
        )}
        {error && <p className="error">{error}</p>}

        {result && <Itinerary result={result} />}
      </main>
    </div>
  );
}
