import { useEffect, useRef, useState } from "react";
import { askCoach, formFeedback } from "../lib/data";
import type { FormSession } from "../lib/types";
import { Markdown } from "./Markdown";

/** Score, a bar per rep, and the coach's feedback, with follow-up questions in place. */
export function FormResult({ session, previous }: { session: FormSession; previous?: FormSession }) {
  const reps = session.rep_details;
  const worst = reps.length ? reps.reduce((w, r, i) => (r.score < reps[w].score ? i : w), 0) : 0;
  const [sel, setSel] = useState(worst);
  const [feedback, setFeedback] = useState(session.ai_feedback ?? "");
  const [failed, setFailed] = useState<string | null>(null);
  const [thread, setThread] = useState<{ q: string; a: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const getFeedback = async () => {
    setFeedback("");
    setFailed(null);
    const { error } = await formFeedback(session, setFeedback);
    if (error) setFailed(error);
  };
  useEffect(() => {
    if (!session.ai_feedback && !started.current) {
      started.current = true;
      void getFeedback();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const topIssue = Object.entries(session.issues).sort((a, b) => b[1] - a[1])[0]?.[0];
  const questions = [topIssue ? "Give me a drill for that" : "How do I make this harder?", "Why does that happen?"]
    .filter((q) => !thread.some((t) => t.q === q));

  const ask = async (q: string) => {
    setBusy(true);
    const context = `About my ${session.exercise} form check (score ${Math.round(session.avg_score)}/100${topIssue ? `, main issue: ${topIssue}` : ""}): ${q}`;
    setThread((t) => [...t, { q, a: "" }]);
    const setA = (a: string) => setThread((t) => [...t.slice(0, -1), { q, a }]);
    const r = await askCoach(context, [], setA, () => setA(""));
    if (r.error && !r.text) setA(`⚠️ ${r.error}`);
    setBusy(false);
  };

  const delta = previous ? Math.round(session.avg_score - previous.avg_score) : null;
  const max = Math.max(100, ...reps.map((r) => r.score));
  const cur = reps[sel];

  return (
    <section className="card stack">
      <div className="row between" style={{ alignItems: "flex-end" }}>
        <div>
          <div className="muted small" style={{ textTransform: "uppercase", letterSpacing: 1 }}>{session.exercise} form score</div>
          <div className="score-big">{Math.round(session.avg_score)}<span className="muted" style={{ fontSize: 18 }}>/100</span></div>
        </div>
        {delta !== null && delta !== 0 && (
          <span className={`pill ${delta > 0 ? "ok" : "warn"}`}>{delta > 0 ? "+" : ""}{delta} vs last time</span>
        )}
      </div>

      {reps.length > 0 && (
        <>
          <div className="rep-bars" role="group" aria-label="Score per rep. Tap a rep for details.">
            {reps.map((r, i) => (
              <button key={i} className={i === sel ? "sel" : ""} onClick={() => setSel(i)} aria-label={`Rep ${i + 1}, score ${r.score}`} aria-pressed={i === sel}>
                <div className={`b ${r.score < 80 ? "low" : ""}`} style={{ height: `${Math.max(6, (r.score / max) * 76)}px` }} />
                {i + 1}
              </button>
            ))}
          </div>
          {cur && (
            <div className="inset">
              <b>Rep {sel + 1} · {cur.score}/100</b>
              <span className="muted"> · {cur.issues.length ? cur.issues.join(", ") : "clean rep"}</span>
            </div>
          )}
        </>
      )}

      <div className="bubble coach" style={{ maxWidth: "100%" }}>
        {feedback ? <Markdown>{feedback}</Markdown> : failed ? (
          <span>⚠️ Coach feedback unavailable: {failed}</span>
        ) : <span className="muted typing">Your coach is reviewing</span>}
      </div>
      {failed && <button className="secondary" onClick={() => void getFeedback()}>Try feedback again</button>}

      {thread.map((t, i) => (
        <div key={i} className="feed">
          <div className="bubble me">{t.q}</div>
          <div className="bubble coach">{t.a ? <Markdown>{t.a}</Markdown> : <span className="muted typing">Thinking</span>}</div>
        </div>
      ))}
      {feedback && (
        <div className="chips">
          {questions.map((q) => <button key={q} className="chip" disabled={busy} onClick={() => ask(q)}>{q}</button>)}
        </div>
      )}
    </section>
  );
}
