import { useState } from "react";
import { setServerUrl, startStandalone } from "../lib/http";

export default function Connect({ onConnected }: { onConnected: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = url.trim().replace(/\/+$/, "");
    if (!/^https:\/\//.test(clean) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(clean)) {
      setError("Use the https:// address printed by serve.py on your PC.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`${clean}/api/health`);
      if (!r.ok) throw new Error(String(r.status));
      setServerUrl(clean);
      onConnected();
    } catch {
      setError("Couldn't reach that server. Is serve.py running on your PC?");
    } finally {
      setBusy(false);
    }
  };

  const usePhoneOnly = (e: React.FormEvent) => {
    e.preventDefault();
    startStandalone(name.trim());
    location.hash = "#settings"; // first stop: connect the AI coach
    onConnected();
  };

  return (
    <div className="center-screen stack">
      <form className="card stack auth-card" onSubmit={usePhoneOnly}>
        <h1>🏋️ Personal Trainer</h1>
        <h3>Use on this phone</h3>
        <p className="muted">
          No PC needed. Your data stays on this phone, and the coach uses a cloud AI service with a free API key you
          set up in the next step.
        </p>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex" autoComplete="given-name" />
        </label>
        <button type="submit">Start without a PC</button>
      </form>
      <form className="card stack auth-card" onSubmit={connect}>
        <h3>Or connect to your PC</h3>
        <p className="muted">
          This app talks to the trainer server running on your PC. On the PC, run <code>python serve.py</code> in
          the <code>backend</code> folder and open the link it prints (or scan its QR code) on this phone.
        </p>
        <label>
          Or paste the server address
          <input type="url" inputMode="url" placeholder="https://something.trycloudflare.com" value={url}
                 onChange={(e) => setUrl(e.target.value)} autoCapitalize="off" autoCorrect="off" />
        </label>
        {error && <div className="error">{error}</div>}
        <button type="submit" disabled={busy || !url.trim()}>{busy ? "Connecting…" : "Connect"}</button>
      </form>
    </div>
  );
}
