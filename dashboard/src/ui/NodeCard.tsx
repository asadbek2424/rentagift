import { AnimatePresence, motion } from "framer-motion";
import { setState, useStore } from "../lib/store";
import { NODE_TYPES, STATUS_LABEL } from "../lib/universe";
import { timeAgo } from "./format";
import { NodeConnections } from "./Neural";

/** Haqiqiy yulduz bosilganda: nomi, turi, holati va tafsiloti. */
export function NodeCard() {
  const id = useStore((s) => s.selectedNode);
  const node = useStore((s) => s.universe.find((n) => n.id === id) ?? null);
  const parent = useStore((s) => s.universe.find((n) => n.id === node?.parent) ?? null);
  return (
    <AnimatePresence>
      {node && (
        <motion.aside
          key={node.id}
          className="node-card"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 14 }}
        >
          <div className="node-card-head">
            <span className="dot" style={{ background: NODE_TYPES[node.type].color, boxShadow: `0 0 10px ${NODE_TYPES[node.type].color}` }} />
            <small>{NODE_TYPES[node.type].label.toUpperCase()}</small>
            <button onClick={() => setState({ selectedNode: null })} aria-label="Yopish">✕</button>
          </div>
          <h3>{node.name}</h3>
          <div className={`node-status s-${node.status}`}>{STATUS_LABEL[node.status]}</div>
          {node.detail && <p>{node.detail}</p>}
          <dl>
            {parent && (
              <>
                <dt>Bog'langan</dt>
                <dd>
                  <button className="link" onClick={() => setState({ selectedNode: parent.type === "agent" || parent.type === "core" ? null : parent.id })}>
                    {parent.name}
                  </button>
                </dd>
              </>
            )}
            {node.created_at && (
              <>
                <dt>Paydo bo'lgan</dt>
                <dd>{timeAgo(node.created_at)}</dd>
              </>
            )}
          </dl>
          <NodeConnections id={node.id} />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
