import { useEffect, useState } from "react";
import { authConfig, login, signup } from "../lib/data";
import { getServerUrl, OfflineError } from "../lib/http";
import type { AuthConfig } from "../lib/types";

export default function AuthScreen({ onChangeServer }: { onChangeServer: () => void }) {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    authConfig()
      .then((c) => {
        setConfig(c);
        // First run on a fresh server: go straight to creating the owner's account.
        if (c.signup_open && !c.signup_code_required) setMode("signup");
      })
      .catch((e) => setError(e instanceof OfflineError ? "Can't reach your PC server. Is serve.py running?" : e.message));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await login(username, password);
      else await signup(username, password, code);
    } catch (err) {
      setError(err instanceof OfflineError ? "Can't reach your PC server. Is serve.py running?" : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <form className="card stack auth-card" onSubmit={submit}>
        <h1>{mode === "login" ? "Log in" : "Create your account"}</h1>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
                 autoCapitalize="off" autoCorrect="off" required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
                 autoComplete={mode === "login" ? "current-password" : "new-password"}
                 minLength={mode === "signup" ? 8 : undefined} />
        </label>
        {mode === "signup" && config?.signup_code_required && (
          <label>
            Sign-up code (from the server owner)
            <input value={code} onChange={(e) => setCode(e.target.value)} required />
          </label>
        )}
        {error && <div className="error">{error}</div>}
        <button type="submit" disabled={busy}>{busy ? "…" : mode === "login" ? "Log in" : "Create account"}</button>
        {config?.signup_open && (
          <button type="button" className="link" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
            {mode === "login" ? "New here? Create an account" : "Already have an account? Log in"}
          </button>
        )}
        <p className="muted small">
          Server: {getServerUrl() || "this computer"} ·{" "}
          <button type="button" className="link inline-link" onClick={onChangeServer}>change</button>
        </p>
      </form>
    </div>
  );
}
