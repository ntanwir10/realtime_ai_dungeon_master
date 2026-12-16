import "./App.css";
import { useCallback, useState } from "react";
import { ThemeProvider } from "./components/theme-provider";
import { ToastProvider } from "./components/ToastProvider";
import GameView from "./components/GameView";
import LandingPage from "./components/LandingPage";
import ErrorBoundary from "./components/ErrorBoundary";

function App() {
  // The URL is the one source of truth: a shared link or a refresh opens that session.
  // "new" means GameView should create a session.
  const [currentSession, setCurrentSession] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("session")
  );

  const [campaign, setCampaign] = useState<string | undefined>();

  const handleExit = useCallback(() => {
    window.history.replaceState({}, "", "/");
    setCurrentSession(null);
  }, []);

  return (
    <ThemeProvider>
      <ToastProvider>
        <ErrorBoundary>
          <div className="App">
            {!currentSession ? (
              <LandingPage
                onJoinSession={setCurrentSession}
                onCreateSession={(campaignId) => {
                  setCampaign(campaignId);
                  setCurrentSession("new");
                }}
              />
            ) : (
              <GameView
                key={currentSession}
                sessionId={currentSession}
                campaign={campaign}
                onExit={handleExit}
              />
            )}
          </div>
        </ErrorBoundary>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
