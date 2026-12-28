import { Asset, Operation, type TransactionBuilder } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { decimal, MAX_AMOUNT, units } from "../payments/amount";
import { poolFor } from "./pool";
import { direct } from "./direct";
import { sizing } from "./sizing";
import { requireState } from "./errors";
import { address, amount, builder, horizon, spend, type Coin, type View } from "./ledger";
import type { Prepared, PrepareRequest } from "./testnet";

const hop = z.object({
  asset_type: z.string(),
  asset_code: z.string().optional(),
  asset_issuer: z.string().optional(),
});

const paths = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          source_asset_type: z.string(),
          source_asset_code: z.string().optional(),
          source_asset_issuer: z.string().optional(),
          destination_asset_type: z.string(),
          destination_asset_code: z.string().optional(),
          destination_asset_issuer: z.string().optional(),
          source_amount: z.string(),
          destination_amount: z.string(),
          path: z.array(hop).max(5),
        }),
      )
      .max(200),
  }),
});

export async function quote(from: Asset, to: Asset, input: bigint, signal: AbortSignal) {
  const params = new URLSearchParams({
    source_asset_type: from.getAssetType(),
    source_amount: decimal(input),
    destination_assets: to.isNative() ? "native" : to.toString(),
  });
  if (from.issuer) {
    params.set("source_asset_code", from.code);
    params.set("source_asset_issuer", from.issuer);
  }
  const rows = paths.parse(await horizon("/paths/strict-send?" + params, signal))._embedded.records;
  const routes = rows.map((row) => {
    requireState(
      row.source_asset_type === from.getAssetType() &&
        row.source_asset_code === (from.isNative() ? undefined : from.code) &&
        row.source_asset_issuer === from.issuer &&
        row.destination_asset_type === to.getAssetType() &&
        row.destination_asset_code === (to.isNative() ? undefined : to.code) &&
        row.destination_asset_issuer === to.issuer &&
        amount(row.source_amount) === input,
    );
    const path = row.path.map((h) => {
      const asset =
        h.asset_type === "native"
          ? Asset.native()
          : new Asset(h.asset_code!, address(h.asset_issuer!));
      requireState(asset.getAssetType() === h.asset_type);
      return asset;
    });
    return { path, output: amount(row.destination_amount) };
  });
  // Stray Testnet offers make detours that pay hundreds of times the going rate. The direct market keeps figures sane.
  const listed = routes.filter((r) => !r.path.length);
  if (!listed.length) {
    const output = await direct(from, to, input, signal);
    if (output) return { path: [], output };
  }
  requireState(routes.length, "changed");
  return (listed.length ? listed : routes).reduce((a, b) => (a.output >= b.output ? a : b));
}

export function openLine(tx: TransactionBuilder, view: View) {
  const { funds } = view;
  if (!funds.trust) {
    requireState(view.canOpen, "trustline");
    spend(funds, "XLM", view.reserve);
    tx.addOperation(Operation.changeTrust({ asset: view.assets.USDC }));
    funds.trust = funds.authorized = true;
    funds.room = MAX_AMOUNT;
  }
  requireState(funds.authorized, "trustline");
}

export async function swap(
  tx: TransactionBuilder,
  view: View,
  from: Coin,
  to: Coin,
  input: bigint,
  stepId: number,
  promised: Prepared["minimums"][number] | undefined,
  signal: AbortSignal,
  slippage = 0.5,
) {
  const { assets, funds } = view,
    sendAsset = assets[from],
    destAsset = assets[to];
  spend(funds, from, input);
  if (to === "USDC") openLine(tx, view);
  const { path, output } = await quote(sendAsset, destAsset, input, signal);
  requireState(
    Number.isFinite(slippage) &&
      slippage >= 0 &&
      slippage < 100 &&
      Number(slippage.toFixed(7)) === slippage,
    "changed",
  );
  const hundred = units("100"),
    tolerance = units(slippage.toFixed(7), true);
  const quoted = (output * (hundred - tolerance)) / hundred;
  const min = promised ? amount(promised.amount) : quoted;
  requireState(
    (!promised || (promised.asset === to && promised.stepId === stepId)) &&
      min > 0n &&
      min <= output,
    "changed",
  );
  if (to === "USDC") {
    requireState(funds.room >= output, "trustline");
    funds.room -= output;
  }
  funds[to] += min;
  tx.addOperation(
    Operation.pathPaymentStrictSend({
      sendAsset,
      sendAmount: decimal(input),
      destination: view.source,
      destAsset,
      destMin: decimal(min),
      path,
    }),
  );
  return {
    minimum: { stepId, asset: to, amount: decimal(min) },
    via: path.map((asset) => asset.toString()),
  };
}

export async function build(
  request: PrepareRequest,
  view: View,
  signal: AbortSignal,
  prior: Prepared["minimums"] = [],
) {
  const { group, recipients } = request,
    { size, available } = sizing(request, prior);
  requireState(group.kind === "payments", "unavailable");
  const draft = builder(view),
    minimums: Prepared["minimums"] = [];
  const inputs: NonNullable<Prepared["inputs"]> = [];
  let lowestXlm = view.funds.XLM;
  let deposit: Awaited<ReturnType<typeof poolFor>> | undefined;
  for (const id of group.steps) {
    const { kind, input, from, to } = size(id);
    const budget = { stepId: id, asset: from, amount: decimal(input) };
    if (kind === "swap" || kind === "pool") {
      const sent = kind === "pool" ? input / 2n : input;
      const { minimum, via } = await swap(
        draft,
        view,
        from,
        to,
        sent,
        id,
        request.minimums?.find((m) => m.stepId === id),
        signal,
        request.slippage,
      );
      const received = amount(minimum.amount);
      if (kind === "pool") {
        deposit ??= await poolFor(view);
        if (from === "XLM") deposit(draft, input - sent, received);
        else deposit(draft, received, input - sent);
      } else available.set(id, received);
      minimums.push(minimum);
      inputs.push({ ...budget, via });
    } else if (kind === "pay") {
      const destination = address(recipients[id]),
        receiver = view.recipients.get(destination);
      requireState(receiver && destination !== view.source, "trustline");
      if (from === "USDC") {
        requireState(receiver.authorized && receiver.room >= input, "trustline");
        receiver.room -= input;
      }
      inputs.push(budget);
      spend(view.funds, from, input);
      draft.addOperation(
        Operation.payment({ destination, asset: view.assets[from], amount: decimal(input) }),
      );
    } else requireState(false, "unavailable");
    if (view.funds.XLM < lowestXlm) lowestXlm = view.funds.XLM;
  }
  const tx = draft.build();
  requireState(lowestXlm >= BigInt(tx.fee), "funds");
  return { tx, minimums, inputs };
}
