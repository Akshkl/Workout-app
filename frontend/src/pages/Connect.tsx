import { useState } from "react";
import { setServerUrl } from "../lib/http";

export default function Connect({ onConnected }: { onConnected: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="center-screen">
      <form className="card stack auth-card" onSubmit={connect}>
        <h1>🏋️ Personal Trainer</h1>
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
