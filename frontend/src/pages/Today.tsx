import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { Markdown } from "../components/Markdown";
import {
  addWorkout, askCoach, clearChat, loadChat, loadFormSessions, loadPlan, loadProfile, loadTargets, loadWorkouts,
  type CoachSource,
} from "../lib/data";
import { OfflineError } from "../lib/http";
import { describeEntry, parseQuickLog } from "../lib/quickLog";
import { useCoachStatus } from "../lib/status";
import { todaysSession, type TodaySession } from "../lib/todayPlan";
import type { ChatMessage, FormSession, Plan, Profile, Targets, Workout } from "../lib/types";

type FeedItem = (ChatMessage & { source?: CoachSource }) | { role: "note"; content: string };

export const TEMPLATE_KEY = "wa.session.template";

/** Remember what to pre-fill when the session screen opens. */
export function startSession(s: TodaySession | null) {
  if (s) sessionStorage.setItem(TEMPLATE_KEY, JSON.stringify(s));
  else sessionStorage.removeItem(TEMPLATE_KEY);
  location.hash = "session";
}

type Recognition = { lang: string; interimResults: boolean; onresult: (e: any) => void; onend: () => void; onerror: () => void; start(): void; stop(): void };
const SpeechRecognition: (new () => Recognition) | undefined =
  (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export default function Today() {
  const status = useCoachStatus();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [forms, setForms] = useState<FormSession[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [asked, setAsked] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<Recognition | null>(null);

  useEffect(() => {
    loadProfile().then((p) => setProfile(p ?? null)).catch(() => {});
    loadTargets().then((t) => setTargets(t ?? null)).catch(() => {});
    loadWorkouts().then(setWorkouts).catch(() => {});
    loadFormSessions().then(setForms).catch(() => {});
    loadPlan("workout").then(setPlan).catch(() => {});
    loadChat().then((c) => setFeed(c.slice(-30))).catch(() => {});
    return () => recRef.current?.stop();
  }, []);

  const scrollDown = () => setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);

  const weekStart = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
    return d.getTime();
  }, []);
  const doneThisWeek = workouts.filter((w) => w.performed_at && Date.parse(w.performed_at) >= weekStart).length;
  const goal = profile?.days_per_week ?? 3;
  const today = todaysSession(plan?.content, new Date(), doneThisWeek + 1);
  const needsProfile = profile && profile.age === 30 && profile.height_cm === 170 && profile.weight_kg === 70;

  const lastForm = forms[0];
  const prevSame = forms.slice(1).find((f) => f.exercise === lastForm?.exercise);
  const formDelta = lastForm && prevSame ? Math.round(lastForm.avg_score - prevSame.avg_score) : null;
  const topIssue = lastForm ? Object.entries(lastForm.issues).sort((a, b) => b[1] - a[1])[0]?.[0] : undefined;

  // A first message built from the user's own data, so the feed is never empty (no AI call needed).
  const opener = useMemo(() => {
    const parts: string[] = [];
    const last = workouts[0];
    if (last?.performed_at) {
      const days = Math.floor((Date.now() - Date.parse(last.performed_at)) / 864e5);
      parts.push(days === 0 ? `You already trained today (${last.title}). Nice.` : `Your last workout was ${last.title}, ${days === 1 ? "yesterday" : `${days} days ago`}.`);
    } else parts.push("Welcome! Log your first workout, or ask me what to train.");
    parts.push(`That's ${doneThisWeek} of ${goal} sessions this week.`);
    if (lastForm) {
      parts.push(`Your last ${lastForm.exercise} form check scored ${Math.round(lastForm.avg_score)}/100${topIssue ? `; the main thing to fix was “${topIssue.toLowerCase()}”` : ""}.`);
    }
    return parts.join(" ");
  }, [workouts, doneThisWeek, goal, lastForm, topIssue]);

  const chips = [
    today && today.title !== "Rest day" ? `Adjust "${today.title}" for today` : "What should I train today?",
    "I only have 25 minutes",
    "What should I eat today?",
    topIssue ? `How do I fix: ${topIssue.toLowerCase()}?` : "Review my last week",
  ].filter((c) => !asked.includes(c));

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setInput("");
    setError(null);

    const entry = parseQuickLog(text);
    if (entry) {
      await addWorkout({ title: entry.name, exercises: [entry] });
      setWorkouts(await loadWorkouts());
      setFeed((f) => [...f, { role: "user", content: text }, { role: "note", content: `Logged ${describeEntry(entry)}` }]);
      scrollDown();
      return;
    }

    setAsked((a) => [...a, text]);
    setBusy(true);
    const history = feed.filter((m): m is ChatMessage => m.role !== "note");
    setFeed((f) => [...f, { role: "user", content: text }, { role: "assistant", content: "" }]);
    scrollDown();
    const updateLast = (patch: Partial<ChatMessage & { source: CoachSource }>) =>
      setFeed((f) => [...f.slice(0, -1), { ...(f[f.length - 1] as ChatMessage), ...patch }]);
    const r = await askCoach(text, history, (t) => updateLast({ content: t }), (source) => updateLast({ source, content: "" }));
    if (r.error) {
      setError(r.error);
      if (!r.text) setFeed((f) => f.slice(0, -1));
    }
    setBusy(false);
    scrollDown();
  };

  const clear = async () => {
    try {
      await clearChat();
      setFeed([]);
      setAsked([]);
    } catch (e) {
      setError(e instanceof OfflineError ? "Clearing the chat needs your PC to be online." : (e as Error).message);
    }
  };

  const toggleMic = () => {
    if (!SpeechRecognition) return;
    if (listening) return recRef.current?.stop();
    const rec = new SpeechRecognition();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.onresult = (e) => setInput(Array.from(e.results as ArrayLike<any>).map((r: any) => r[0].transcript).join(""));
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
  const ring = Math.min(1, doneThisWeek / Math.max(1, goal));
  const C = 2 * Math.PI * 23;

  return (
    <>
      <header className="topbar">
        <div className="titles">
          <span className="eyebrow">{dateLabel}</span>
          <h1>{profile?.name ? `Hi ${profile.name}` : "Today"}</h1>
        </div>
        <a href="#settings" className={`pill ${status.tone}`}>
          <span className="dot" />{status.label}{status.pending > 0 && ` · ${status.pending} to sync`}
        </a>
        <a className="icon-btn" href="#history" aria-label="History"><Icon name="history" /></a>
        <a className="icon-btn" href="#profile" aria-label="Profile"><Icon name="user" /></a>
      </header>

      <main className="page with-dock">
        {status.notice && (
          <div className="card small">
            {status.notice.text} {status.notice.action && <a href="#settings">{status.notice.action}</a>}
          </div>
        )}
        {needsProfile && (
          <a className="card highlight" href="#profile" style={{ color: "var(--text)", textDecoration: "none" }}>
            <b>Tell your coach about you →</b>
            <div className="muted small">Age, height, weight and goal make every plan and answer personal.</div>
          </a>
        )}

        <section className="hero">
          <div className="row between" style={{ alignItems: "flex-start" }}>
            <div className="grow">
              <div className="eyebrow">{today ? (plan?.pending ? "Your plan · made on phone" : "From your plan") : "Today"}</div>
              <h2>{today ? today.title : plan ? "Free day in your plan" : "No plan yet"}</h2>
              <div className="small">
                {today?.exercises.length
                  ? `${today.exercises.length} exercises${profile ? ` · ~${profile.session_minutes} min` : ""}`
                  : today?.title === "Rest day" ? "Recover: walk, stretch, sleep well." : plan ? "Train anything you like, or ask the coach." : "Ask the coach to plan your week."}
              </div>
            </div>
            <svg width="56" height="56" viewBox="0 0 56 56" role="img" aria-label={`${doneThisWeek} of ${goal} sessions this week`}>
              <circle cx="28" cy="28" r="23" fill="none" stroke="#0e0f12" strokeOpacity="0.15" strokeWidth="6" />
              {ring > 0 && (
                <circle cx="28" cy="28" r="23" fill="none" stroke="#0e0f12" strokeWidth="6" strokeLinecap="round"
                        strokeDasharray={`${ring * C} ${C}`} transform="rotate(-90 28 28)" />
              )}
              <text x="28" y="33" textAnchor="middle" fontFamily="Space Grotesk, sans-serif" fontWeight="700" fontSize="15" fill="#0e0f12">
                {doneThisWeek}/{goal}
              </text>
            </svg>
          </div>
          {!!today?.exercises.length && (
            <div className="chips" style={{ gap: 6 }}>
              {today.exercises.slice(0, 3).map((e) => (
                <span key={e.name} className="tag">{e.name}{e.sets && e.reps ? ` ${e.sets}×${e.reps}` : ""}</span>
              ))}
              {today.exercises.length > 3 && <span className="tag">+{today.exercises.length - 3}</span>}
            </div>
          )}
          <div className="row">
            <button className="btn dark grow" onClick={() => startSession(today?.exercises.length ? today : null)}>
              <Icon name="play" size={18} />{today?.title === "Rest day" ? "Train anyway" : "Start session"}
            </button>
            {!plan && <a className="btn dark" href="#week">Plan my week</a>}
          </div>
        </section>

        <section className="tiles">
          <a className="tile" href="#week?food">
            <span className="label">Protein / day</span>
            <span className="value">{targets ? targets.protein_g : "–"}<small> g</small></span>
            <span className="label">Food plan ›</span>
          </a>
          <a className="tile" href="#week?food">
            <span className="label">Calories / day</span>
            <span className="value">{targets ? targets.target_kcal.toLocaleString() : "–"}</span>
            <span className="label">{targets ? `${targets.water_l} L water` : ""}</span>
          </a>
          <a className="tile" href="#history">
            <span className="label">Form score</span>
            <span className="value">
              {lastForm ? Math.round(lastForm.avg_score) : "–"}
              {formDelta !== null && formDelta !== 0 && (
                <small style={{ color: formDelta > 0 ? "var(--accent)" : "var(--warn)" }}> {formDelta > 0 ? "▲" : "▼"}{Math.abs(formDelta)}</small>
              )}
            </span>
            <span className="label">{lastForm ? lastForm.exercise : "No checks yet"}</span>
          </a>
        </section>

        <div className="divider">Coach</div>

        <section className="feed" aria-live="polite">
          <div className="bubble coach">{opener}</div>
          {feed.map((m, i) =>
            m.role === "note" ? (
              <div key={i} className="bubble note"><Icon name="check" size={14} /> {m.content}</div>
            ) : m.role === "user" ? (
              <div key={i} className="bubble me">{m.content}</div>
            ) : (
              <div key={i} className="bubble coach">
                {m.source === "phone" && <div className="tag">On-phone coach</div>}
                {m.content ? <Markdown>{m.content}</Markdown> : (
                  <span className="muted typing">{m.source === "phone" ? "Thinking on your phone" : "Thinking"}</span>
                )}
              </div>
            ),
          )}
          {error && <div className="error">{error}</div>}
          <div className="chips">
            {chips.map((c) => <button key={c} className="chip" onClick={() => send(c)} disabled={busy}>{c}</button>)}
          </div>
          {feed.length > 0 && (
            <button className="link" style={{ alignSelf: "center" }} onClick={clear}>Clear chat</button>
          )}
          <div ref={endRef} />
        </section>
      </main>

      <div className="dock">
        <form onSubmit={(e) => { e.preventDefault(); void send(input); }}>
          <a className="cam" href="#session?camera" aria-label="Camera form check"><Icon name="camera" size={22} /></a>
          <label className="field">
            <span className="sr-only">Ask your coach, or log a set</span>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask, or log “squat 3×8 60kg”"
                   enterKeyHint="send" autoComplete="off" />
            {input.trim() || !SpeechRecognition ? (
              <button className="send" type="submit" aria-label="Send" disabled={busy || !input.trim()}><Icon name="send" size={18} /></button>
            ) : (
              <button className={`send ${listening ? "listening" : ""}`} type="button" onClick={toggleMic}
                      aria-label={listening ? "Stop listening" : "Speak"}><Icon name="mic" size={18} /></button>
            )}
          </label>
        </form>
      </div>
    </>
  );
}
