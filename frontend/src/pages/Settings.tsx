import { useEffect, useState } from "react";
import { TopBar } from "../components/TopBar";
import { pendingPhoneData, uploadPhoneData, logout, syncNow } from "../lib/data";
import { getCloudConfig, PRESETS, setCloudConfig, testCloud, type CloudConfig } from "../lib/cloudLLM";
import { getAuth, getServerUrl, isStandalone, leaveStandalone, setServerUrl, useConnection } from "../lib/http";
import { checkLocalModel, deleteLocalModel, diagnostics, loadLocalModel, useLocalStatus } from "../lib/localLLM";
import { getCache, usePendingCount } from "../lib/store";

export default function Settings() {
  const auth = getAuth();
  const connection = useConnection();
  const pending = usePendingCount();
  const local = useLocalStatus();
  const [server, setServer] = useState(getServerUrl() ?? "");
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const syncedAt = getCache().syncedAt;

  useEffect(() => {
    void checkLocalModel();
  }, []);

  const sync = async () => {
    setSyncMsg("Syncing…");
    setSyncMsg((await syncNow()) ? "Synced ✓" : "Couldn't reach your PC");
  };

  const saveServer = () => {
    setServerUrl(server);
    location.reload();
  };

  const standalone = isStandalone();

  return (
    <>
    <TopBar title="Settings" back="#profile" />
    <div className="page">

      {standalone ? <PhoneOnlySettings /> : <>
      <UploadPhoneData />
      <div className="card stack">
        <h3>Account</h3>
        <p>Logged in as <b>{auth?.user.username}</b></p>
        <div className="row wrap">
          <a className="btn ghost" href="#profile">Edit profile</a>
          <button className="secondary" onClick={() => logout()}>Log out</button>
        </div>
      </div>

      <div className="card stack">
        <h3>PC server</h3>
        <p>
          Status: {connection === "online" ? "✅ connected" : connection === "offline" ? "⚠️ unreachable" : "checking…"}
          {syncedAt && <span className="muted"> · last synced {new Date(syncedAt).toLocaleString()}</span>}
        </p>
        <p className="muted">{pending ? `${pending} item(s) saved on this phone, waiting to sync.` : "Everything is synced."}</p>
        <div className="row wrap">
          <button className="secondary" onClick={sync}>Sync now</button>
          {syncMsg && <span className="muted">{syncMsg}</span>}
        </div>
        <label>
          Server address (changes each time serve.py restarts, unless you open its new link)
          <div className="row">
            <input className="grow" type="url" value={server} onChange={(e) => setServer(e.target.value)}
                   autoCapitalize="off" autoCorrect="off" />
            <button className="secondary" onClick={saveServer} disabled={server === getServerUrl()}>Save</button>
          </div>
        </label>
      </div>

      </>}

      <div className="card stack">
        <h3>Backup coach (on this phone)</h3>
        <p className="muted">
          Optional. A small AI model that runs on your phone when {standalone ? "the cloud AI can't be reached" : "your PC is off"}. It's downloaded once from this site and stored on
          the phone. It's less capable than the PC model: good for quick questions and feedback, weaker for detailed plans.
        </p>
        {local.state === "checking" && <p>Checking…</p>}
        {local.state === "unsupported" && <p>❌ Not available here: {local.reason}</p>}
        {local.state === "not-downloaded" && (
          <>
            <p>Model: {local.manifest.model_id} ({(local.manifest.size_mb / 1000).toFixed(1)} GB download, use Wi-Fi)</p>
            <button onClick={() => loadLocalModel().catch(() => {})}>Download backup coach</button>
          </>
        )}
        {local.state === "loading" && (
          <>
            <progress max={1} value={local.progress} />
            <p className="muted small">{local.text}</p>
          </>
        )}
        {(local.state === "downloaded" || local.state === "ready") && (
          <>
            <p>✅ Ready ({local.manifest.model_id}){local.state === "ready" ? ", loaded" : ", loads when needed"}</p>
            <div className="row wrap">
              {local.state === "downloaded" && (
                <button className="secondary" onClick={() => loadLocalModel().catch(() => {})}>Load now</button>
              )}
              <button className="secondary" onClick={() => confirm("Remove the backup coach from this phone?") && deleteLocalModel()}>
                Remove from phone
              </button>
            </div>
          </>
        )}
        {local.state === "error" && (
          <>
            <p className="error">Couldn't load the backup coach: {local.reason}</p>
            <button className="secondary" onClick={() => loadLocalModel().catch(() => {})}>Try again</button>
          </>
        )}
        <Diagnostics />
      </div>

      <div className="card">
        <h3>Install on your home screen</h3>
        <p className="muted">
          Android (Chrome): menu ⋮ → <b>Add to Home screen</b>. iPhone (Safari): Share → <b>Add to Home Screen</b>.
          It then opens full-screen like an app.
        </p>
      </div>
    </div>
    </>
  );
}

function UploadPhoneData() {
  const [data] = useState(pendingPhoneData);
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  if (!data || state === "done") return state === "done" ? <div className="card ok-text">Phone data uploaded to your PC ✓</div> : null;
  const upload = async () => {
    setState("busy");
    try {
      await uploadPhoneData();
      setState("done");
    } catch (e) {
      setState((e as Error).message);
    }
  };
  return (
    <div className="card stack highlight">
      <h3>Data from phone-only mode</h3>
      <p className="muted">
        This phone has {data.workouts.length} workout(s), {data.formSessions.length} form check(s), {data.plans.length} plan(s) and
        your profile from when you used the app without a PC. Upload them to this account?
      </p>
      <button onClick={upload} disabled={state === "busy"}>{state === "busy" ? "Uploading…" : "Upload to my PC"}</button>
      {!["idle", "busy"].includes(state) && <div className="error">{state}</div>}
    </div>
  );
}

function PhoneOnlySettings() {
  const saved = getCloudConfig();
  const [cfg, setCfg] = useState<CloudConfig>(
    saved ?? { provider: PRESETS[0].id, baseUrl: PRESETS[0].baseUrl, model: PRESETS[0].model, apiKey: "" },
  );
  const [status, setStatus] = useState<string | null>(saved ? "✅ Connected" : null);
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState("");
  const preset = PRESETS.find((p) => p.id === cfg.provider);

  const choose = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    setCfg(p ? { ...cfg, provider: id, baseUrl: p.baseUrl, model: p.model } : { ...cfg, provider: "custom" });
    setStatus(null);
  };

  const save = async () => {
    setBusy(true);
    setStatus("Testing…");
    const clean = { ...cfg, apiKey: cfg.apiKey.trim(), model: cfg.model.trim() };
    const error = await testCloud(clean);
    setBusy(false);
    if (error) return setStatus(`❌ ${error}`);
    setCloudConfig(clean);
    window.dispatchEvent(new Event("wa-config-changed"));
    setStatus("✅ Connected. The coach is ready.");
  };

  const connectPc = () => {
    if (!/^https?:\/\//.test(server.trim())) return;
    leaveStandalone();
    setServerUrl(server);
    location.hash = "#settings";
    location.reload();
  };

  return (
    <>
      <div className="card stack">
        <h3>AI coach (cloud)</h3>
        <p className="muted">
          Without a PC, the coach uses a cloud AI service. Create a free API key on the provider's website and paste it
          here. Your questions, profile and workout history are sent to that provider to answer you; the key is stored
          only on this phone.
        </p>
        <label>
          Provider
          <select value={cfg.provider} onChange={(e) => choose(e.target.value)}>
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="custom">Other (OpenAI-compatible)</option>
          </select>
        </label>
        {preset && (
          <p className="muted small">
            {preset.note} Get a key: <a href={preset.keyUrl} target="_blank" rel="noreferrer">{preset.keyUrl.replace("https://", "")}</a>
          </p>
        )}
        <label>
          API key
          <input type="password" value={cfg.apiKey} autoComplete="off" autoCapitalize="off" autoCorrect="off"
                 onChange={(e) => { setCfg({ ...cfg, apiKey: e.target.value }); setStatus(null); }} />
        </label>
        <label>
          Model
          <input value={cfg.model} autoCapitalize="off" autoCorrect="off"
                 onChange={(e) => { setCfg({ ...cfg, model: e.target.value }); setStatus(null); }} />
        </label>
        {cfg.provider === "custom" && (
          <label>
            API address (ends in /v1 or similar)
            <input type="url" value={cfg.baseUrl} autoCapitalize="off" autoCorrect="off"
                   onChange={(e) => { setCfg({ ...cfg, baseUrl: e.target.value }); setStatus(null); }} />
          </label>
        )}
        <div className="row wrap">
          <button onClick={save} disabled={busy || !cfg.apiKey.trim()}>Test & save</button>
          {saved && (
            <button className="secondary" onClick={() => { setCloudConfig(null); window.dispatchEvent(new Event("wa-config-changed")); setStatus("Key removed"); }}>
              Remove key
            </button>
          )}
        </div>
        {status && <p className={status.startsWith("❌") ? "error" : "muted"}>{status}</p>}
      </div>

      <div className="card stack">
        <h3>Your data</h3>
        <p className="muted">
          You're using the app without a PC, so your profile, workouts, form checks, plans and chat are stored only in
          this browser on this phone. Clearing the browser's site data deletes them.
        </p>
        <label>
          Got the PC server running? Paste its address (or just scan its QR code) to switch. Your phone data can be
          uploaded to your PC account after you log in.
          <div className="row">
            <input className="grow" type="url" value={server} placeholder="https://….trycloudflare.com"
                   onChange={(e) => setServer(e.target.value)} autoCapitalize="off" autoCorrect="off" />
            <button className="secondary" onClick={connectPc} disabled={!server.trim()}>Switch</button>
          </div>
        </label>
      </div>
    </>
  );
}

function Diagnostics() {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const show = async () => setText(await diagnostics());
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? "");
      setCopied(true);
    } catch { /* select-and-copy by hand instead */ }
  };
  return (
    <details onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !text && show()}>
      <summary className="muted small">Diagnostics (if the backup coach won't load)</summary>
      {text ? (
        <>
          <pre className="diag">{text}</pre>
          <button className="secondary" onClick={copy}>{copied ? "Copied ✓" : "Copy details"}</button>
        </>
      ) : <p className="muted small">Checking…</p>}
    </details>
  );
}
