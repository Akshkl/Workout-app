import { Component as ReactComponent, type ReactNode, useEffect, useState } from "react";
import { api, type Health } from "./api";
import Coach from "./pages/Coach";
import Dashboard from "./pages/Dashboard";
import FormCheck from "./pages/FormCheck";
import Plans from "./pages/Plans";
import ProfilePage from "./pages/Profile";
import Workouts from "./pages/Workouts";

const PAGES = {
  dashboard: { label: "Dashboard", Component: Dashboard },
  coach: { label: "Coach", Component: Coach },
  plans: { label: "Plans", Component: Plans },
  form: { label: "Form check", Component: FormCheck },
  workouts: { label: "Workouts", Component: Workouts },
  profile: { label: "Profile", Component: ProfilePage },
} as const;

export type PageId = keyof typeof PAGES;

const currentPage = (): PageId => {
  const h = location.hash.slice(1);
  return h in PAGES ? (h as PageId) : "dashboard";
};

export default function App() {
  const [page, setPage] = useState<PageId>(currentPage);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    const onHash = () => setPage(currentPage());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, [page]);

  const { Component } = PAGES[page];
  const llm = health?.llm;
  return (
    <div className="app">
      <header>
        <div className="brand">🏋️ Personal Trainer</div>
        <nav>
          {(Object.keys(PAGES) as PageId[]).map((id) => (
            <a key={id} href={`#${id}`} className={id === page ? "active" : ""}>
              {PAGES[id].label}
            </a>
          ))}
        </nav>
        <span className={`status ${llm?.reachable && llm.model_available ? "ok" : "bad"}`}
              title={llm?.error ?? llm?.base_url}>
          {!health ? "API offline" : !llm?.reachable ? "Model offline" : !llm.model_available
            ? `Model ${llm.model} not pulled` : `Model: ${llm.model}`}
        </span>
      </header>
      {health && llm && (!llm.reachable || !llm.model_available) && (
        <div className="banner">
          The coach needs a local model. Install <a href="https://ollama.com" target="_blank">Ollama</a>, then
          run <code>ollama pull {llm.model}</code>. Form check, logging and targets still work without it.
        </div>
      )}
      <main>
        <ErrorBoundary key={page}>
          <Component />
        </ErrorBoundary>
      </main>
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
