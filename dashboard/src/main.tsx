import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Universe } from "./scene/Universe";
import { AgentPanel } from "./ui/AgentPanel";
import { ActivityFeed, Header, Legend } from "./ui/Hud";
import { useAres } from "./lib/useAres";
import { setState } from "./lib/store";
import "./styles.css";

function App() {
  useAres();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState({ selected: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <div className="stage">
        <Universe />
      </div>
      <div className="hud">
        <Header />
        <ActivityFeed />
        <Legend />
        <AgentPanel />
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
