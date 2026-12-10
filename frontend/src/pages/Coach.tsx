import { useEffect, useRef, useState } from "react";
import { Markdown } from "../components/Markdown";
import { askCoach, clearChat, loadChat, type CoachSource } from "../lib/data";
import { OfflineError } from "../lib/http";
import type { ChatMessage } from "../lib/types";

const SUGGESTIONS = [
  "What should I train today?",
  "Review my last week of training",
  "How do I fix the issues from my form checks?",
  "Give me a high-protein meal for after my workout",
];

type Msg = ChatMessage & { source?: CoachSource };

export default function Coach() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadChat().then(setMessages);
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    const history = messages;
    setInput("");
    setError(null);
    setBusy(true);
    setMessages((m) => [...m, { role: "user", content: text }, { role: "assistant", content: "" }]);
    const updateLast = (patch: Partial<Msg>) => setMessages((m) => [...m.slice(0, -1), { ...m[m.length - 1], ...patch }]);
    const r = await askCoach(text, history, (t) => updateLast({ content: t }), (source) => updateLast({ source, content: "" }));
    if (r.error) {
      setError(r.error);
      if (!r.text) setMessages((m) => m.slice(0, -1));
    }
    setBusy(false);
  };

  const clear = async () => {
    try {
      await clearChat();
      setMessages([]);
    } catch (e) {
      setError(e instanceof OfflineError ? "Clearing the chat needs your PC to be online." : (e as Error).message);
    }
  };

  return (
    <div className="chat">
      <div className="row between">
        <h1>Coach</h1>
        {messages.length > 0 && <button className="secondary" onClick={clear}>Clear</button>}
      </div>
      <div className="messages">
        {messages.length === 0 && (
          <div className="suggestions">
            {SUGGESTIONS.map((s) => <button key={s} className="secondary" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === "assistant" ? (
              <>
                {m.source === "phone" && <div className="tag">📱 Backup coach</div>}
                {m.content ? <Markdown>{m.content}</Markdown> : (
                  <span className="muted">{m.source === "phone" ? "Thinking on your phone…" : "Thinking…"}</span>
                )}
              </>
            ) : m.content}
          </div>
        ))}
        {error && <div className="error">⚠️ {error}</div>}
        <div ref={endRef} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <textarea rows={1} value={input} placeholder="Ask about training, diet, recovery…"
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) { e.preventDefault(); send(input); } }} />
        <button type="submit" disabled={busy || !input.trim()}>{busy ? "…" : "Send"}</button>
      </form>
    </div>
  );
}
