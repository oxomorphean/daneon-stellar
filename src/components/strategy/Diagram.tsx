import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import type { Drawing, FlowNode } from "@/lib/strategy/compiler";

type Wire = {
  from: number;
  to: number;
  path: string;
  x: number;
  endX: number;
  width: number;
  tone: number;
};

/** Siblings run from flame to sun. Money that stays put gets the palest tone. */
export function toneOf(node: FlowNode, drawing: Drawing) {
  return node.step?.kind === "reserve"
    ? 3
    : Math.max(0, drawing.nodes[node.parent]?.children.indexOf(node.id) ?? 0) % 3;
}

const tones = ["var(--flame)", "var(--amber)", "var(--sun)", "var(--glow)"];

function waitingForRate(node: FlowNode, drawing: Drawing, loading: boolean) {
  if (!loading) return false;
  let source = node;
  while (source.issue?.startsWith("Waiting for ") && source.parent >= 0)
    source = drawing.nodes[source.parent];
  const step = source.step;
  return (
    !!step &&
    !step.rate &&
    (!source.issue || source.issue.startsWith("Set ")) &&
    (step.target === "Blend" || step.kind === "swap" || step.kind === "dca")
  );
}

// A ribbon is as thick as its share of the money. Side by side, the ribbons
// leaving a card add up to the amount in that card.
function measure(container: HTMLDivElement, drawing: Drawing): Wire[] {
  const bounds = container.getBoundingClientRect();
  const boxes = drawing.nodes.map((n) =>
    container.querySelector('[data-node="' + n.id + '"]')?.getBoundingClientRect(),
  );
  const first = drawing.nodes[0].children.map((id) => boxes[id]?.left ?? 0);
  const room = Math.min(...first) - (boxes[0]?.right ?? 0);
  const thickness = [Math.min(92, (boxes[0]?.height ?? 0) * 0.66, room > 0 ? room * 0.55 : 92)];
  const wires: Wire[] = [];
  for (const parent of drawing.nodes) {
    const a = boxes[parent.id];
    if (!a) continue;
    const total = thickness[parent.id] ?? 3;
    const widths = parent.children.map((id) => {
      const { input, issue } = drawing.nodes[id];
      const share =
        !issue && input !== undefined && parent.output
          ? Number((input * 1000n) / parent.output) / 1000
          : 0;
      return (thickness[id] = Math.max(3, total * Math.min(1, share)));
    });
    let offset = -widths.reduce((sum, w) => sum + w, 0) / 2;
    for (const [i, id] of parent.children.entries()) {
      const b = boxes[id];
      if (!b) continue;
      const down = b.left < a.right;
      const x = down
        ? a.left - bounds.left + Math.max(6, (b.left - a.left) / 2)
        : a.right - bounds.left;
      const y = down
        ? a.bottom - bounds.top
        : a.top + a.height / 2 - bounds.top + offset + widths[i] / 2;
      offset += widths[i];
      const endX = b.left - bounds.left,
        endY = b.top - bounds.top + b.height / 2;
      const d = endX - x,
        turn = Math.min(18, Math.max(0, endY - y));
      const path = down
        ? "M" + x + "," + y + " V" + (endY - turn) + " Q" + x + "," + endY + " " + endX + "," + endY
        : "M" +
          x +
          "," +
          y +
          " C" +
          (x + d * 0.5) +
          "," +
          y +
          " " +
          (x + d * 0.5) +
          "," +
          endY +
          " " +
          endX +
          "," +
          endY;
      wires.push({
        from: parent.id,
        to: id,
        path,
        x,
        endX,
        width: down ? 4 + (6 * widths[i]) / total : widths[i],
        tone: toneOf(drawing.nodes[id], drawing),
      });
    }
  }
  return wires;
}

function Connectors({
  frame,
  drawing,
  loading,
}: {
  frame: RefObject<HTMLDivElement | null>;
  drawing: Drawing;
  loading: boolean;
}) {
  const [wires, setWires] = useState<Wire[]>([]);
  const gradient = useId();
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let pending = 0;
    const redraw = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => setWires(measure(element, drawing)));
    };
    const observer = new ResizeObserver(redraw);
    observer.observe(element);
    for (const card of element.querySelectorAll("[data-node]")) observer.observe(card);
    redraw();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(pending);
    };
  }, [drawing, frame]);
  return (
    <svg className="sg-wires" aria-hidden="true" width="100%" height="100%">
      {wires.map((w) => {
        const node = drawing.nodes[w.to];
        if (!node || node.parent !== w.from) return null;
        const pending = waitingForRate(node, drawing, loading);
        return (
          <g
            key={w.to}
            data-from={w.from}
            data-to={w.to}
            data-pending={pending}
            data-blocked={!pending && !!node.issue}
          >
            <linearGradient
              id={gradient + w.to}
              gradientUnits="userSpaceOnUse"
              x1={w.x}
              x2={Math.max(w.endX, w.x + 1)}
              y1="0"
              y2="0"
            >
              <stop stopColor={tones[w.from ? toneOf(drawing.nodes[w.from], drawing) : 0]} />
              <stop offset="1" stopColor={tones[w.tone]} />
            </linearGradient>
            <path
              d={w.path}
              fill="none"
              stroke={"url(#" + gradient + w.to + ")"}
              strokeWidth={w.width}
            />
            {[0, 1, 2].map((i) => (
              <circle
                key={i}
                className="sg-spark"
                r={Math.min(3.5, Math.max(1.6, w.width / 5))}
                style={
                  {
                    offsetPath: 'path("' + w.path + '")',
                    animationDelay: -i * 1.1 - w.to * 0.37 + "s",
                  } as CSSProperties
                }
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

type BranchProps = { drawing: Drawing; renderCard: (node: FlowNode) => ReactNode };

function Branch({ id, drawing, renderCard }: BranchProps & { id: number }) {
  const node = drawing.nodes[id];
  return (
    <div className="sg-branch">
      {renderCard(node)}
      {node.children.length > 0 && (
        <div className="sg-children">
          {node.children.map((child) => (
            <Branch key={child} id={child} drawing={drawing} renderCard={renderCard} />
          ))}
        </div>
      )}
    </div>
  );
}

export function DiagramFrame({
  drawing,
  renderCard,
  label,
  loading = false,
}: BranchProps & { label: string; loading?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  return (
    <figure aria-label={label} className="sg-frame">
      <div
        ref={frame}
        className="sg-diagram"
        data-depth={Math.min(drawing.depth, 4)}
        style={{ "--levels": drawing.depth } as CSSProperties}
      >
        <Branch id={0} drawing={drawing} renderCard={renderCard} />
        <Connectors frame={frame} drawing={drawing} loading={loading} />
      </div>
    </figure>
  );
}
