import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { AgentPanel } from "./ui/AgentPanel";
import { ToolPanel } from "./ui/ToolPanel";
import { ChatOverlay } from "./ui/chat/ChatOverlay";
import { LockScreen } from "./ui/Login";
import { ConversationModal, Drawer } from "./ui/Control";
import { Studio, useStudioRoute } from "./ui/studio/Studio";
import { Stickers, useStickersRoute } from "./ui/stickers/Stickers";
import { CommandCenter, useCommandRoute } from "./ui/command/CommandCenter";
import { Workflows, useWorkflowsRoute } from "./ui/workflows/Workflows";
import { EventCard } from "./ui/Neural";
import { NeuralUniverse } from "./neural/NeuralUniverse";
import { setState, useStore } from "./lib/store";
import { useAres } from "./lib/useAres";
import "./styles.css";

/** ARES — yagona asosiy ko'rinish: Neural Universe. Bo'limlar (navbat, kontaktlar, chat, studio…) uning ustida ochiladi. */
function App() {
  useAres();
  useStudioRoute();
  useStickersRoute();
  useCommandRoute();
  useWorkflowsRoute();
  const stickersOpen = useStore((s) => s.stickersOpen);
  const studio = useStore((s) => s.studio);
  const command = useStore((s) => s.command);
  const workflows = useStore((s) => s.workflows);
  const locked = useStore((s) => s.link === "locked");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState({ selected: null, drawer: null, selectedNode: null, selectedEvent: null, selectedLink: null, selectedTool: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (locked) return <LockScreen />;
  return (
    <>
      <NeuralUniverse />
      <div className="hud nu-over">
        <EventCard />
        <AgentPanel />
        <ToolPanel />
        <ChatOverlay />
        <Drawer />
        <ConversationModal />
      </div>
      {studio && <Studio />}
      {stickersOpen && <Stickers />}
      {command && <CommandCenter />}
      {workflows && <Workflows />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
