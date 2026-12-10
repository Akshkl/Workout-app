import { useEffect, useState } from "react";
import { logout, syncNow } from "../lib/data";
import { getAuth, getServerUrl, setServerUrl, useConnection } from "../lib/http";
import { checkLocalModel, deleteLocalModel, loadLocalModel, useLocalStatus } from "../lib/localLLM";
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

  return (
    <div className="stack">
      <h1>Settings</h1>

      <div className="card stack">
        <h3>Account</h3>
        <p>Logged in as <b>{auth?.user.username}</b></p>
        <div className="row wrap">
          <a href="#profile"><button className="secondary">Edit profile</button></a>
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

      <div className="card stack">
        <h3>Backup coach (on this phone)</h3>
        <p className="muted">
          A small AI model that runs on your phone when your PC is off. It's downloaded once from this site and stored on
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
      </div>

      <div className="card">
        <h3>Install on your home screen</h3>
        <p className="muted">
          Android (Chrome): menu ⋮ → <b>Add to Home screen</b>. iPhone (Safari): Share → <b>Add to Home Screen</b>.
          It then opens full-screen like an app.
        </p>
      </div>
    </div>
  );
}
