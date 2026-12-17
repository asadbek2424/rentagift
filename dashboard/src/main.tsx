import { GraphCard, GraphTimeline } from "./ui/GraphUi";
import { CosmosControls, initCosmos } from "./ui/Cosmos";
import { initLabels } from "./lib/focus";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Universe } from "./scene/Universe";
import { AgentPanel } from "./ui/AgentPanel";
import { ToolPanel } from "./ui/ToolPanel";
import { ChatOverlay } from "./ui/chat/ChatOverlay";
import { ActivityFeed, Header, Legend, LockScreen } from "./ui/Hud";
import { ConversationModal, Drawer } from "./ui/Control";
import { NodeCard } from "./ui/NodeCard";
import { DevPanel } from "./ui/DevPanel";
import { Studio, useStudioRoute } from "./ui/studio/Studio";
import { Stickers, useStickersRoute } from "./ui/stickers/Stickers";
import { CommandCenter, useCommandRoute } from "./ui/command/CommandCenter";
import { Workflows, useWorkflowsRoute } from "./ui/workflows/Workflows";
import { EventCard, LinkCard } from "./ui/Neural";
import { useStore } from "./lib/store";
import { NeuralUniverse, useNeuralRoute } from "./neural/NeuralUniverse";
import { useAres } from "./lib/useAres";
import { setState } from "./lib/store";
import "./styles.css";

function App() {
  useAres();
  useStudioRoute();
  useStickersRoute();
  useCommandRoute();
  useWorkflowsRoute();
  useNeuralRoute();
  const stickersOpen = useStore((s) => s.stickersOpen);
  const studio = useStore((s) => s.studio);
  const command = useStore((s) => s.command);
  const workflows = useStore((s) => s.workflows);
  const neuralOpen = useStore((s) => s.neuralOpen);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState({ selected: null, drawer: null, selectedNode: null, selectedEvent: null, selectedLink: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const locked = useStore((s) => s.link === "locked");
  const cosmos = useStore((s) => s.cosmos);
  useEffect(() => (initCosmos(), initLabels()), []);
  return (
    <>
      <div className="stage">
        <Universe />
      </div>
      {locked ? (
        <LockScreen />
      ) : (
        <div className={`hud ${cosmos ? "cosmos" : ""}`}>
          <Header />
          <ActivityFeed />
          <Legend />
          <NodeCard />
          <GraphCard />
          <GraphTimeline />
          <CosmosControls />
          <EventCard />
          <LinkCard />
          <DevPanel />
          <AgentPanel />
          <ToolPanel />
          <ChatOverlay />
          <Drawer />
          <ConversationModal />
        </div>
      )}
      {!locked && studio && <Studio />}
      {!locked && stickersOpen && <Stickers />}
      {!locked && command && <CommandCenter />}
      {!locked && workflows && <Workflows />}
      {!locked && neuralOpen && <NeuralUniverse />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
