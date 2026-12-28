import { balance, type DemoAccount, type Inventory } from "../demo/ledger";
import { known } from "../market/types";
import type { Drawing, FlowNode } from "../strategy/compiler";

/** One signature. Steps in a payment group settle together or not at all. */
export type SigningGroup = { id: number; kind: "payments" | "blend"; steps: number[] };
export type Signing = { groups: SigningGroup[]; kept: number[]; unsupported: number[] };

// Classic Stellar operations can share one transaction. A contract call must be
// the only operation in its transaction, so Blend always needs its own signature.
// Even stages hold classic operations, odd stages hold one Blend submit call.
export function signingGroups(drawing: Drawing): Signing {
  const stages = new Map<number, number>([[0, 0]]);
  const steps = new Map<number, number[]>();
  const kept: number[] = [],
    unsupported: number[] = [];
  for (const node of drawing.nodes.slice(1)) {
    const { kind, target } = node.step!;
    const from = stages.get(node.parent);
    // An unnamed loan belongs to the deposit that backs it.
    const unnamed = kind === "lend" && target !== "Blend";
    if (kind === "reserve") {
      kept.push(node.id);
      continue;
    }
    // Recurring buys happen later and cannot be covered by a signature today.
    if (
      from === undefined ||
      kind === "dca" ||
      unnamed ||
      !known(node.source) ||
      !known(node.asset)
    ) {
      unsupported.push(node.id);
      continue;
    }
    const stage = kind === "borrow" ? from : kind === "lend" ? from + 1 : from + (from % 2);
    stages.set(node.id, stage);
    steps.set(stage, [...(steps.get(stage) ?? []), node.id]);
  }
  const groups = [...steps.entries()]
    .sort(([a], [b]) => a - b)
    .map(([stage, ids], i): SigningGroup => ({
      id: i + 1,
      kind: stage % 2 ? "blend" : "payments",
      steps: ids,
    }));
  return { groups, kept, unsupported };
}

function movements(node: FlowNode): Array<[DemoAccount, string, bigint]> {
  const { source, asset } = node,
    input = node.input ?? 0n,
    output = node.output ?? 0n;
  switch (node.step?.kind) {
    case "lend":
      return [
        ["wallet", source, -input],
        ["supply", source, input],
      ];
    case "borrow":
      return [
        ["wallet", source, output],
        ["debt", source, output],
      ];
    case "pay":
      return [["wallet", source, -input]];
    case "swap":
    case "dca":
      return [
        ["wallet", source, -input],
        ["wallet", asset, output],
      ];
    case "pool":
      return [
        ["wallet", source, -input],
        ["lp", source, input - input / 2n],
        ["lp", asset, output],
      ];
    default:
      return [];
  }
}

export type BalanceChange = { account: DemoAccount; asset: string; before: bigint; after: bigint };

/** Display only. The ledger or the network decides the balances that are recorded. */
export function projectBalances(
  inventory: Inventory,
  drawing: Drawing,
  completed = 0,
): BalanceChange[] {
  const changes = new Map<string, BalanceChange>();
  for (const node of drawing.nodes.slice(completed + 1)) {
    for (const [account, asset, delta] of movements(node)) {
      const key = account + "/" + asset,
        before = balance(inventory, asset, account);
      const row = changes.get(key) ?? { account, asset, before, after: before };
      changes.set(key, { ...row, after: row.after + delta });
    }
  }
  return [...changes.values()];
}
