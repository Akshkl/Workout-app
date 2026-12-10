import { Component as ReactComponent, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { health, startBackgroundSync } from "./lib/data";
import { getServerUrl, isStandalone, useAuth, useConnection } from "./lib/http";
import { checkLocalModel, useLocalStatus } from "./lib/localLLM";
import { usePendingCount } from "./lib/store";
import type { Health } from "./lib/types";
import AuthScreen from "./pages/AuthScreen";
import Coach from "./pages/Coach";
import Connect from "./pages/Connect";
import Dashboard from "./pages/Dashboard";
import Plans from "./pages/Plans";
import ProfilePage from "./pages/Profile";
import Settings from "./pages/Settings";
import Workouts from "./pages/Workouts";

// The pose-detection library is large; load it only when the camera page is opened.
const FormCheck = lazy(() => import("./pages/FormCheck"));

const PAGES = {
  dashboard: { label: "Home", icon: "🏠", Component: Dashboard },
  coach: { label: "Coach", icon: "💬", Component: Coach },
  plans: { label: "Plans", icon: "📋", Component: Plans },
  form: { label: "Form", icon: "📷", Component: FormCheck },
  workouts: { label: "Log", icon: "🏋️", Component: Workouts },
  profile: { label: "Profile", icon: "👤", Component: ProfilePage },
  settings: { label: "Settings", icon: "⚙️", Component: Settings },
} as const;
type PageId = keyof typeof PAGES;
const TABS: PageId[] = ["dashboard", "coach", "plans", "form", "workouts"];

const currentPage = (): PageId => {
  const h = location.hash.slice(1);
  return h in PAGES ? (h as PageId) : "dashboard";
};

export default function App() {
  const auth = useAuth();
  const [server, setServer] = useState(getServerUrl);
  if (server === null && !isStandalone()) return <Connect onConnected={() => setServer(getServerUrl())} />;
  if (!auth) return <AuthScreen onChangeServer={() => { localStorage.removeItem("wa.server"); setServer(null); }} />;
  return <Shell key={auth.user.id} />;
}

function Shell() {
  const [page, setPage] = useState<PageId>(currentPage);
  const [pcHealth, setPcHealth] = useState<Health | null>(null);
  const connection = useConnection();
  const pending = usePendingCount();
  const local = useLocalStatus();

  useEffect(() => {
    const onHash = () => setPage(currentPage());
    window.addEventListener("hashchange", onHash);
    void checkLocalModel();
    const stop = startBackgroundSync();
    return () => {
      window.removeEventListener("hashchange", onHash);
      stop();
    };
  }, []);

  const [configVersion, setConfigVersion] = useState(0);
  useEffect(() => {
    const bump = () => setConfigVersion((v) => v + 1);
    window.addEventListener("wa-config-changed", bump);
    return () => window.removeEventListener("wa-config-changed", bump);
  }, []);
  useEffect(() => {
    health().then(setPcHealth).catch(() => setPcHealth(null));
  }, [page, connection, configVersion]);

  const llm = pcHealth?.llm;
  const standalone = isStandalone();
  const offline = !standalone && connection === "offline";
  const pcModelReady = !offline && llm?.reachable && llm.model_available;
  const backupReady = local.state === "ready" || local.state === "downloaded";
  const { Component } = PAGES[page];

  return (
    <div className="app">
      <header>
        <a className="brand" href="#dashboard">🏋️ <span>Trainer</span></a>
        <nav className="top-nav">
          {TABS.map((id) => (
            <a key={id} href={`#${id}`} className={id === page ? "active" : ""}>{PAGES[id].label}</a>
          ))}
        </nav>
        <a href="#settings" className={`status ${offline ? "bad" : pcModelReady ? "ok" : "warn"}`}>
          {standalone
            ? pcModelReady ? `☁️ ${llm?.provider}` : "Add AI key"
            : offline ? (backupReady ? "📱 Backup coach" : "PC offline") : pcModelReady ? "PC coach" : "PC: no model"}
          {pending > 0 && ` · ${pending}⏳`}
        </a>
        <a href="#profile" className="icon-link" aria-label="Profile">👤</a>
        <a href="#settings" className="icon-link" aria-label="Settings">⚙️</a>
      </header>
      {offline && (
        <div className="banner">
          Can't reach your PC, so you're seeing data saved on this phone. New workouts and form checks are kept here
          and sync automatically when the PC is back.{" "}
          {backupReady ? "The backup coach on your phone answers for now." : <a href="#settings">Set up the backup coach</a>}
        </div>
      )}
      {standalone && llm && !pcModelReady && (
        <div className="banner">
          To use the coach, <a href="#settings">add a free AI provider key in Settings</a>. Everything else works already.
        </div>
      )}
      {!standalone && !offline && llm && !pcModelReady && (
        <div className="banner">
          The coach model isn't running on your PC (start Ollama and run <code>ollama pull {llm.model}</code>).
          {backupReady ? " Using the backup coach on your phone meanwhile." : ""}
        </div>
      )}
      <main>
        <ErrorBoundary key={page}>
          <Suspense fallback={<p className="muted">Loading…</p>}>
            <Component />
          </Suspense>
        </ErrorBoundary>
      </main>
      <nav className="bottom-nav">
        {TABS.map((id) => (
          <a key={id} href={`#${id}`} className={id === page ? "active" : ""}>
            <span>{PAGES[id].icon}</span>
            {PAGES[id].label}
          </a>
        ))}
      </nav>
    </div>
  );
}

class ErrorBoundary extends ReactComponent<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <div className="error">Something went wrong on this page: {this.state.error.message}</div>
    ) : (
      this.props.children
    );
  }
}
