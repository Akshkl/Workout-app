import { DrawingUtils, PoseLandmarker } from "@mediapipe/tasks-vision";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "../components/Markdown";
import { addFormSession, formFeedback, loadFormSessions } from "../lib/data";
import type { FormSession } from "../lib/types";
import { EXERCISES, exerciseById } from "../pose/exercises";
import { loadLandmarker, releaseLandmarkers, type ModelVariant } from "../pose/landmarker";
import { RepCounter, type Rep } from "../pose/repCounter";
import { bestSide, toPixels } from "../pose/skeleton";

const MIN_VISIBILITY = 0.5;

interface Live {
  reps: number;
  angle: number | null;
  cue: string;
  lastRep: Rep | null;
  visible: boolean;
}

const initialLive: Live = { reps: 0, angle: null, cue: "", lastRep: null, visible: true };

function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

export default function FormCheck() {
  const [exerciseId, setExerciseId] = useState(EXERCISES[0].id);
  const [variant, setVariant] = useState<ModelVariant>("lite");
  const [voice, setVoice] = useState(true);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [aspect, setAspect] = useState(16 / 9);
  const [status, setStatus] = useState<"idle" | "loading" | "running">("idle");
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<Live>(initialLive);
  const [result, setResult] = useState<FormSession | null>(null);
  const [feedback, setFeedback] = useState("");
  const [feedbackFailed, setFeedbackFailed] = useState(false);
  const [history, setHistory] = useState<FormSession[]>([]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef<() => void>(() => {});
  const counterRef = useRef<RepCounter | null>(null);
  const startedAt = useRef(0);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  const exercise = exerciseById(exerciseId);

  useEffect(() => {
    loadFormSessions().then(setHistory);
    return () => stopRef.current();
  }, []);

  const start = async () => {
    setError(null);
    setResult(null);
    setFeedback("");
    setLive(initialLive);
    setStatus("loading");
    let stream: MediaStream;
    let landmarker: PoseLandmarker;
    try {
      [stream, landmarker] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        }),
        loadLandmarker(variant),
      ]);
    } catch (e) {
      setError(`Couldn't start: ${(e as Error).message}. Allow camera access and try again.`);
      setStatus("idle");
      return;
    }
    const video = videoRef.current!;
    const canvas = canvasRef.current!;
    video.srcObject = stream;
    await video.play();
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    setAspect(video.videoWidth / video.videoHeight);
    // Keep the phone screen on during the set.
    const wakeLock = await navigator.wakeLock?.request("screen").catch(() => null);
    const ctx = canvas.getContext("2d")!;
    const draw = new DrawingUtils(ctx);

    const counter = new RepCounter(exercise);
    counterRef.current = counter;
    startedAt.current = performance.now();
    setStatus("running");
    if (voiceRef.current) speak(`Get into your starting position for ${exercise.name}`);

    let raf = 0;
    let lastVideoTime = -1;
    let stickyCue = "";
    let stickyUntil = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;
      const res = landmarker.detectForVideo(video, performance.now());
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const lms = res.landmarks[0];
      if (!lms) {
        setLive((l) => ({ ...l, visible: false, cue: "Step into the frame" }));
        return;
      }
      const points = toPixels(lms, canvas.width, canvas.height);
      const { side, visibility } = bestSide(points, exercise.joints);
      const visible = visibility >= MIN_VISIBILITY;
      draw.drawConnectors(lms, PoseLandmarker.POSE_CONNECTIONS, { color: visible ? "#4ade80" : "#f87171", lineWidth: 3 });
      draw.drawLandmarks(lms, { color: "#ffffff", radius: 3 });
      if (!visible) {
        setLive((l) => ({ ...l, visible: false, cue: "Turn side-on so the camera sees your " + exercise.joints.join(", ") }));
        return;
      }
      const angle = exercise.primaryAngle(side);
      const frameIssues = counter.state === "moving" ? exercise.checks(side, angle) : [];
      const rep = counter.update(angle, frameIssues);
      const now = performance.now();
      if (rep) {
        // Keep the verdict for a finished rep on screen for a moment.
        stickyCue = rep.issues[0] ?? "Good rep!";
        stickyUntil = now + 2000;
        if (voiceRef.current) speak(rep.issues[0] ? `${counter.reps.length}. ${rep.issues[0]}` : `${counter.reps.length}`);
      }
      const cue =
        frameIssues[0] ??
        (now < stickyUntil ? stickyCue : counter.state === "waiting" ? "Get into the start position" : "");
      setLive((l) => ({ reps: counter.reps.length, angle: counter.angle, cue, lastRep: rep ?? l.lastRep, visible: true }));
    };
    raf = requestAnimationFrame(loop);

    stopRef.current = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      void wakeLock?.release();
      stopRef.current = () => {};
    };
  };

  const stop = async () => {
    stopRef.current();
    setStatus("idle");
    const counter = counterRef.current;
    if (!counter) return;
    const summary = counter.summary();
    if (summary.reps === 0) {
      setError("No reps detected, so nothing was saved. Check the camera setup tips and try again.");
      return;
    }
    const saved = await addFormSession({
      exercise: exercise.name,
      duration_s: (performance.now() - startedAt.current) / 1000,
      ...summary,
    });
    setResult(saved);
    setHistory((h) => [saved, ...h]);
    // On a phone the pose model and the backup coach can't both fit in GPU memory: free the pose model first.
    await releaseLandmarkers();
    await getFeedback(saved);
  };

  const getFeedback = async (s: FormSession) => {
    setFeedback("");
    setFeedbackFailed(false);
    const { error } = await formFeedback(s, setFeedback);
    if (error) {
      setFeedback((f) => f || `⚠️ Coach feedback unavailable: ${error}`);
      setFeedbackFailed(true);
    }
  };

  return (
    <div className="stack">
      <h1>Form check</h1>
      <div className="row wrap">
        <select value={exerciseId} onChange={(e) => setExerciseId(e.target.value)} disabled={status !== "idle"}>
          {EXERCISES.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <select value={variant} onChange={(e) => setVariant(e.target.value as ModelVariant)} disabled={status !== "idle"}
                title="Lite is faster; Full is more accurate">
          <option value="lite">Pose model: Lite (fast)</option>
          <option value="full">Pose model: Full (accurate)</option>
        </select>
        <select value={facing} onChange={(e) => setFacing(e.target.value as "user" | "environment")} disabled={status !== "idle"}>
          <option value="user">Front camera</option>
          <option value="environment">Back camera</option>
        </select>
        <label className="inline"><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Voice cues</label>
        {status === "running" ? (
          <button onClick={stop}>Stop & get feedback</button>
        ) : (
          <button onClick={start} disabled={status === "loading"}>{status === "loading" ? "Loading model…" : "Start camera"}</button>
        )}
      </div>
      <p className="muted">📷 {exercise.setup} Video is analysed on this phone and never uploaded. Prop the phone up so it can see you.</p>
      {error && <div className="error">{error}</div>}

      <div className={`stage ${status === "idle" ? "hidden" : ""} ${facing === "user" ? "mirror" : ""}`}
           style={{ aspectRatio: String(aspect) }}>
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} />
        {status === "running" && (
          <div className="hud">
            <div className="reps">{live.reps}<small> reps</small></div>
            {live.angle !== null && <div className="muted">Angle {Math.round(live.angle)}°</div>}
            {live.lastRep && <div>Last rep: {live.lastRep.score}/100</div>}
            {live.cue && <div className={`cue ${live.visible ? "" : "warn"}`}>{live.cue}</div>}
          </div>
        )}
      </div>

      {result && (
        <div className="card">
          <h3>{result.exercise}: {result.reps} reps · score {result.avg_score}/100</h3>
          {result.pending && <p className="muted">📱 Saved on your phone; syncs to your PC when it's reachable.</p>}
          {Object.keys(result.issues).length > 0 ? (
            <ul>{Object.entries(result.issues).map(([k, v]) => <li key={k}>{k} <span className="muted">({v} of {result.reps} reps)</span></li>)}</ul>
          ) : <p>No form issues detected. Nice work!</p>}
          <h4>Coach feedback</h4>
          {feedback ? <Markdown>{feedback}</Markdown> : <span className="muted">Your coach is reviewing…</span>}
          {feedbackFailed && <button onClick={() => void getFeedback(result)}>Try feedback again</button>}
        </div>
      )}

      {history.length > 0 && (
        <>
          <h3>Past form checks</h3>
          {history.filter((h) => h !== result && (h.id === undefined || h.id !== result?.id)).slice(0, 10).map((h) => (
            <details key={h.id ?? h.client_id} className="card">
              <summary>
                {new Date(h.created_at).toLocaleDateString()} · {h.exercise} · {h.reps} reps · {h.avg_score}/100
                {h.pending && " · 📱"}
              </summary>
              {Object.entries(h.issues).map(([k, v]) => <div key={k}>• {k} ({v}x)</div>)}
              {h.ai_feedback && <Markdown>{h.ai_feedback}</Markdown>}
            </details>
          ))}
        </>
      )}
    </div>
  );
}
