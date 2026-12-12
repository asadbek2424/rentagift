import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Universe } from "./scene/Universe";
import { AgentPanel } from "./ui/AgentPanel";
import { ActivityFeed, Header, Legend, LockScreen } from "./ui/Hud";
import { ConversationModal, Drawer } from "./ui/Control";
import { NodeCard } from "./ui/NodeCard";
import { DevPanel } from "./ui/DevPanel";
import { useStore } from "./lib/store";
import { useAres } from "./lib/useAres";
import { setState } from "./lib/store";
import "./styles.css";

function App() {
  useAres();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState({ selected: null, drawer: null, selectedNode: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const locked = useStore((s) => s.link === "locked");
  return (
    <>
      <div className="stage">
        <Universe />
      </div>
      {locked ? (
        <LockScreen />
      ) : (
        <div className="hud">
          <Header />
          <ActivityFeed />
          <Legend />
          <NodeCard />
          <DevPanel />
          <AgentPanel />
          <Drawer />
          <ConversationModal />
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
