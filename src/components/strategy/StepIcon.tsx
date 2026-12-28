import type { FlowNode } from "@/lib/strategy/compiler";
import { ControlIcon } from "./ControlIcon";

// People keep their initial. Every other step shows what happens to the money.
export function StepIcon({ node }: { node: FlowNode }) {
  const kind = node.step!.kind;
  return kind === "pay" ? <>{node.title[0]}</> : <ControlIcon name={kind} size={20} />;
}
