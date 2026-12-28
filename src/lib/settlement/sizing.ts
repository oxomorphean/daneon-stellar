import { compile, split } from "../strategy/compiler";
import { requireState } from "./errors";
import { signingGroups } from "./groups";
import { amount, coin, type Coin } from "./ledger";
import type { Prepared, PrepareRequest } from "./testnet";

export type Sized = {
  id: number;
  from: Coin;
  to: Coin;
  input: bigint;
  kind: PrepareRequest["plan"]["steps"][number]["kind"];
};

export function sizing(request: PrepareRequest, prior: Prepared["minimums"]) {
  const { group, minimums = [], completed } = request;
  const drawing = compile(request.plan),
    { nodes, plan } = drawing;
  const { groups, unsupported } = signingGroups(drawing);
  const expected = groups[completed.length];
  requireState(
    !unsupported.length &&
      expected &&
      expected.id === group.id &&
      group.kind === expected.kind &&
      expected.steps.length === group.steps.length &&
      expected.steps.every((id, i) => id === group.steps[i]),
    "unavailable",
  );
  requireState(
    minimums.every(
      (m, i) =>
        group.steps.includes(m.stepId) &&
        ["swap", "pool"].includes(nodes[m.stepId].step!.kind) &&
        m.asset === nodes[m.stepId].asset &&
        minimums.findIndex((n) => n.stepId === m.stepId) === i,
    ),
    "changed",
  );
  const available = new Map([[0, amount(plan.capital)]]);
  prior.forEach((m) => available.set(m.stepId, amount(m.amount)));
  for (const previous of groups.slice(0, completed.length)) {
    for (const id of previous.steps) {
      const node = nodes[id];
      if (node.step!.kind === "lend" || node.step!.kind === "borrow")
        available.set(id, size(id).input);
    }
  }

  function size(id: number): Sized {
    const node = nodes[id],
      siblings = nodes[node.parent].children;
    const total = available.get(node.parent);
    requireState(total, "changed");
    const { short, shares } = split(
      total,
      siblings.map((i) => nodes[i].step!),
    );
    const input = shares[siblings.indexOf(id)];
    requireState(!short && input && input > 0n, "funds");
    return { id, from: coin(node.source), to: coin(node.asset), input, kind: node.step!.kind };
  }
  return { size, available };
}
