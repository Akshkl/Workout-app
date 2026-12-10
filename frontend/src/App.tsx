import { Component as ReactComponent, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { startBackgroundSync } from "./lib/data";
import { getServerUrl, isStandalone, useAuth } from "./lib/http";
import { checkLocalModel } from "./lib/localLLM";
import AuthScreen from "./pages/AuthScreen";
import Connect from "./pages/Connect";
import History from "./pages/History";
import ProfilePage from "./pages/Profile";
import Settings from "./pages/Settings";
import Today from "./pages/Today";
import Week from "./pages/Week";

// The session screen pulls in the pose-detection library; load it only when it's opened.
const Session = lazy(() => import("./pages/Session"));

const PAGES = { today: Today, session: Session, week: Week, history: History, profile: ProfilePage, settings: Settings };
type PageId = keyof typeof PAGES;
// Links from older versions of the app.
const OLD: Record<string, PageId> = { dashboard: "today", coach: "today", plans: "week", form: "session", workouts: "history" };

const currentPage = (): PageId => {
  const h = location.hash.slice(1).split("?")[0];
  if (h in PAGES) return h as PageId;
  return OLD[h] ?? "today";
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

  useEffect(() => {
    const onHash = () => {
      setPage(currentPage());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    void checkLocalModel();
    const stop = startBackgroundSync();
    return () => {
      window.removeEventListener("hashchange", onHash);
      stop();
    };
  }, []);

  const Page = PAGES[page];
  return (
    <div className="app">
      <ErrorBoundary key={page}>
        <Suspense fallback={<p className="muted" style={{ padding: 16 }}>Loading…</p>}>
          <Page />
        </Suspense>
      </ErrorBoundary>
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
      <div className="page" style={{ paddingTop: 24 }}>
        <div className="error">Something went wrong on this screen: {this.state.error.message}</div>
        <a className="btn ghost" href="#today">Back to Today</a>
      </div>
    ) : (
      this.props.children
    );
  }
}
