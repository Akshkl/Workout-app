import { DrawingUtils, PoseLandmarker } from "@mediapipe/tasks-vision";
import { useEffect, useRef, useState } from "react";
import type { ExerciseDef } from "../pose/exercises";
import { loadLandmarker, releaseLandmarkers, type ModelVariant } from "../pose/landmarker";
import { RepCounter, type Rep, type Summary } from "../pose/repCounter";
import { bestSide, toPixels } from "../pose/skeleton";
import { Icon } from "./Icon";

const MIN_VISIBILITY = 0.5;

function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

interface Props {
  exercise: ExerciseDef;
  facing: "user" | "environment";
  variant: ModelVariant;
  voice: boolean;
  targetReps?: number;
  onFlip: () => void;
  onClose: () => void;
  /** Called when the user stops; the pose model has already been freed. */
  onDone: (summary: Summary, durationS: number) => void;
}

/** Live camera with pose skeleton, rep counter and spoken cues. Starts as soon as it mounts. */
export function FormCamera({ exercise, facing, variant, voice, targetReps, onFlip, onClose, onDone }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const counterRef = useRef<RepCounter | null>(null);
  const stopRef = useRef<() => void>(() => {});
  const startedAt = useRef(0);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const [phase, setPhase] = useState<"loading" | "running" | "error">("loading");
  const [error, setError] = useState("");
  const [aspect, setAspect] = useState(3 / 4);
  const [live, setLive] = useState({ reps: 0, cue: "", warn: false, last: null as Rep | null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let stream: MediaStream;
      let landmarker: PoseLandmarker;
      try {
        [stream, landmarker] = await Promise.all([
          navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
          loadLandmarker(variant),
        ]);
      } catch (e) {
        if (!cancelled) {
          setError(`Couldn't start the camera: ${(e as Error).message}. Allow camera access and try again.`);
          setPhase("error");
        }
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current!;
      const canvas = canvasRef.current!;
      video.srcObject = stream;
      await video.play();
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      // Portrait phones get a tall preview; landscape cameras a wide one.
      setAspect(Math.max(0.6, Math.min(16 / 9, video.videoWidth / video.videoHeight)));
      const wakeLock = await navigator.wakeLock?.request("screen").catch(() => null);
      const ctx = canvas.getContext("2d")!;
      const draw = new DrawingUtils(ctx);
      const counter = new RepCounter(exercise);
      counterRef.current = counter;
      startedAt.current = performance.now();
      setPhase("running");
      if (voiceRef.current) speak(`Get into your starting position for ${exercise.name}`);

      let raf = 0;
      let lastVideoTime = -1;
      let stickyCue = "";
      let stickyWarn = false;
      let stickyUntil = 0;
      const loop = () => {
        raf = requestAnimationFrame(loop);
        if (video.currentTime === lastVideoTime) return;
        lastVideoTime = video.currentTime;
        const res = landmarker.detectForVideo(video, performance.now());
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const lms = res.landmarks[0];
        if (!lms) {
          setLive((l) => ({ ...l, cue: "Step into the frame", warn: true }));
          return;
        }
        const points = toPixels(lms, canvas.width, canvas.height);
        const { side, visibility } = bestSide(points, exercise.joints);
        const visible = visibility >= MIN_VISIBILITY;
        draw.drawConnectors(lms, PoseLandmarker.POSE_CONNECTIONS, { color: visible ? "#c6f432" : "#ff9f43", lineWidth: 4 });
        draw.drawLandmarks(lms, { color: "#0e0f12", fillColor: "#f2f3f5", radius: 3 });
        if (!visible) {
          setLive((l) => ({ ...l, cue: "Turn side-on so the camera sees your " + exercise.joints.join(", "), warn: true }));
          return;
        }
        const angle = exercise.primaryAngle(side);
        const frameIssues = counter.state === "moving" ? exercise.checks(side, angle) : [];
        const rep = counter.update(angle, frameIssues);
        const now = performance.now();
        if (rep) {
          stickyCue = rep.issues[0] ?? "Good rep!";
          stickyWarn = !!rep.issues[0];
          stickyUntil = now + 2000;
          if (voiceRef.current) speak(rep.issues[0] ? `${counter.reps.length}. ${rep.issues[0]}` : `${counter.reps.length}`);
        }
        const cue = frameIssues[0] ?? (now < stickyUntil ? stickyCue : counter.state === "waiting" ? "Get into the start position" : "");
        const warn = frameIssues[0] ? true : now < stickyUntil ? stickyWarn : false;
        setLive((l) => ({ reps: counter.reps.length, cue, warn, last: rep ?? l.last }));
      };
      raf = requestAnimationFrame(loop);
      stopRef.current = () => {
        cancelAnimationFrame(raf);
        stream.getTracks().forEach((t) => t.stop());
        video.srcObject = null;
        void wakeLock?.release();
        if ("speechSynthesis" in window) speechSynthesis.cancel();
        stopRef.current = () => {};
      };
    })();
    return () => {
      cancelled = true;
      stopRef.current();
    };
  }, [exercise, facing, variant]);

  const finish = async () => {
    stopRef.current();
    // On a phone the pose model and the on-phone coach can't both fit in GPU memory.
    await releaseLandmarkers();
    const counter = counterRef.current;
    onDone(counter ? counter.summary() : { reps: 0, avg_score: 0, issues: {}, rep_details: [] }, (performance.now() - startedAt.current) / 1000);
  };

  return (
    <>
    <div className={`stage ${facing === "user" ? "mirror" : ""}`} style={{ aspectRatio: String(aspect), maxHeight: "62dvh" }}>
      <video ref={videoRef} playsInline muted />
      <canvas ref={canvasRef} />
      <div className="over top">
        <button className="icon-btn glass" onClick={() => { stopRef.current(); void releaseLandmarkers(); onClose(); }} aria-label="Close camera">
          <Icon name="close" />
        </button>
        <span className="pill" style={{ background: "rgba(14,15,18,0.7)", color: "var(--text)" }}>{exercise.name} form check</span>
        <button className="icon-btn glass" onClick={onFlip} aria-label={facing === "user" ? "Use back camera" : "Use front camera"}>
          <Icon name="flip" />
        </button>
      </div>
      {phase === "loading" && <div className="over bottom"><span className="muted">Starting camera and pose model…</span></div>}
      {phase === "error" && <div className="over bottom"><div className="error">{error}</div></div>}
      {phase === "running" && (
        <div className="over bottom">
          <div>
            <div className="reps">{live.reps}</div>
            <div className="reps-sub">{targetReps ? `of ${targetReps} reps` : "reps"}{live.last ? ` · last ${live.last.score}/100` : ""}</div>
          </div>
          {live.cue && <div className={`cue ${live.warn ? "warn" : ""}`}>{live.cue}</div>}
        </div>
      )}
    </div>
    {phase === "running" && (
      <div className="stage-done"><button className="btn block" onClick={finish}><Icon name="check" size={18} /> Done · get feedback</button></div>
    )}
    </>
  );
}
