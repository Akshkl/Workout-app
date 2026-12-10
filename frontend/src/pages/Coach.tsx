import { useEffect, useRef, useState } from "react";
import { api, streamCoach, type ChatMessage } from "../api";
import { Markdown } from "../components/Markdown";

const SUGGESTIONS = [
  "What should I train today?",
  "Review my last week of training",
  "How do I fix the issues from my form checks?",
  "Give me a high-protein meal for after my workout",
];

export default function Coach() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.chatHistory().then(setMessages);
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    setInput("");
    setError(null);
    setBusy(true);
    setMessages((m) => [...m, { role: "user", content: text }, { role: "assistant", content: "" }]);
    const update = (t: string) =>
      setMessages((m) => [...m.slice(0, -1), { role: "assistant", content: t }]);
    const { text: reply, error } = await streamCoach("/api/chat", { message: text }, update);
    if (error) {
      setError(error);
      if (!reply) setMessages((m) => m.slice(0, -1));
    }
    setBusy(false);
  };

  const clear = async () => {
    await api.clearChat();
    setMessages([]);
  };

  return (
    <div className="chat">
      <div className="row between">
        <h1>Coach</h1>
        {messages.length > 0 && <button className="secondary" onClick={clear}>Clear chat</button>}
      </div>
      <div className="messages">
        {messages.length === 0 && (
          <div className="suggestions">
            {SUGGESTIONS.map((s) => <button key={s} className="secondary" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === "assistant" ? (m.content ? <Markdown>{m.content}</Markdown> : <span className="muted">Thinking…</span>) : m.content}
          </div>
        ))}
        {error && <div className="error">⚠️ {error}</div>}
        <div ref={endRef} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <textarea rows={2} value={input} placeholder="Ask about training, diet, recovery…"
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }} />
        <button type="submit" disabled={busy || !input.trim()}>{busy ? "…" : "Send"}</button>
      </form>
    </div>
  );
}
