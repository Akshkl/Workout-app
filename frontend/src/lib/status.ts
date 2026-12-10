import { useEffect, useState } from "react";
import { health } from "./data";
import { isStandalone, useConnection } from "./http";
import { useLocalStatus } from "./localLLM";
import { usePendingCount } from "./store";
import type { Health } from "./types";

export interface CoachStatus {
  label: string;
  tone: "ok" | "warn" | "bad";
  /** A sentence to show when something needs the user's attention. */
  notice: { text: string; action?: string } | null;
  pending: number;
}

/** Which coach will answer right now, in words for the status pill. */
export function useCoachStatus(): CoachStatus {
  const connection = useConnection();
  const pending = usePendingCount();
  const local = useLocalStatus();
  const [pc, setPc] = useState<Health | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener("wa-config-changed", bump);
    return () => window.removeEventListener("wa-config-changed", bump);
  }, []);
  useEffect(() => {
    health().then(setPc).catch(() => setPc(null));
  }, [connection, version]);

  const llm = pc?.llm;
  const standalone = isStandalone();
  const offline = !standalone && connection === "offline";
  const pcReady = !offline && !!llm?.reachable && !!llm.model_available;
  const backup = local.state === "ready" || local.state === "downloaded";

  if (standalone) {
    if (pcReady) return { label: `${llm?.provider ?? "Cloud"} coach`, tone: "ok", notice: null, pending };
    return {
      label: backup ? "On-phone coach" : "Add AI key", tone: backup ? "ok" : "warn", pending,
      notice: backup ? null : { text: "To chat with the coach, add a free AI key or download the on-phone coach.", action: "Open settings" },
    };
  }
  if (offline) {
    return {
      label: backup ? "On-phone coach" : "PC offline", tone: backup ? "ok" : "bad", pending,
      notice: {
        text: `Your PC isn't reachable, so you're seeing data saved on this phone. New entries sync when it's back.${backup ? "" : " Set up the on-phone coach to keep chatting."}`,
        action: backup ? undefined : "Set up",
      },
    };
  }
  if (llm && !pcReady) {
    return {
      label: backup ? "On-phone coach" : "PC: no model", tone: "warn", pending,
      notice: { text: `The coach model isn't running on your PC (start Ollama and run ollama pull ${llm.model}).${backup ? " The on-phone coach answers meanwhile." : ""}` },
    };
  }
  return { label: "PC coach", tone: "ok", notice: null, pending };
}
