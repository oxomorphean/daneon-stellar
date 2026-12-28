import {
  Address,
  Contract,
  Networks,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk/base";
import { Api, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { decimal, units } from "../payments/amount";
import { hex, nowSeconds, testnet } from "../stellar/network";
import { requireState } from "./errors";
import { builder, spend, type Coin, type View } from "./ledger";
import { sizing } from "./sizing";
import type { Prepared, PrepareRequest } from "./testnet";

export const BLEND = {
  pool: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF",
  hash: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e",
  XLM: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  USDC: "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU",
};

const addr = (id: string) => Address.fromString(id).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

const entry = (name: string, val: xdr.ScVal) =>
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });

export async function verifyPool() {
  const contract = Address.fromString(BLEND.pool).toScAddress();
  const keys = [xdr.ScVal.scvLedgerKeyContractInstance(), xdr.ScVal.scvSymbol("ResList")].map(
    (key) =>
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract,
          key,
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
  );
  const { entries } = await testnet.getLedgerEntries(...keys);
  const [pool, list] = keys.map((key) => {
    const row = entries.find((e) => e.key.toXdr("base64") === key.toXdr("base64"))?.val;
    requireState(
      row?.type === "contractData" &&
        row.value.contract.toXdr("base64") === contract.toXdr("base64"),
      "unavailable",
    );
    return row.value.val;
  });
  requireState(pool.type === "scvContractInstance" && list.type === "scvVec", "unavailable");
  const code = pool.instance.executable,
    reserves = scValToNative(list);
  requireState(
    code.type === "contractExecutableWasm" &&
      hex(code.wasmHash.value) === BLEND.hash &&
      Array.isArray(reserves) &&
      reserves.includes(BLEND.XLM) &&
      reserves.includes(BLEND.USDC),
    "unavailable",
  );
}

export type BlendMove = {
  kind: "lend" | "borrow" | "repay" | "withdraw";
  asset: Coin;
  input: bigint;
  /** A deposit that a loan leans on. */
  collateral?: boolean;
};

/** One submit call. Every movement of tokens in it must match what the simulation asks to authorize. */
export function submitCall(view: View, moves: BlendMove[]) {
  const transfers = new Map<string, bigint>();
  const requests = moves.map(({ kind, asset: coin, input, collateral }) => {
    const asset = BLEND[coin],
      type =
        kind === "borrow"
          ? 4
          : kind === "repay"
            ? 5
            : kind === "withdraw"
              ? collateral
                ? 3
                : 1
              : collateral
                ? 2
                : 0;
    requireState(view.assets[coin].contractId(Networks.TESTNET) === asset, "unavailable");
    if (kind === "lend" || kind === "repay") {
      spend(view.funds, coin, input);
      transfers.set(asset, (transfers.get(asset) ?? 0n) + input);
    } else if (coin === "USDC") {
      requireState(view.funds.authorized && view.funds.room >= input, "trustline");
      view.funds.room -= input;
    }
    return xdr.ScVal.scvMap([
      entry("address", addr(asset)),
      entry("amount", i128(input)),
      entry("request_type", xdr.ScVal.scvU32(type)),
    ]);
  });
  const user = addr(view.source),
    args = [user, user, user, xdr.ScVal.scvVec(requests)];
  const tx = builder(view)
    .addOperation(new Contract(BLEND.pool).call("submit", ...args))
    .build();
  const call = (id: string, functionName: string, args: xdr.ScVal[]) =>
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(id).toScAddress(),
      functionName,
      args,
    }).toXdr("base64");
  const allowed = new Set(
    [...transfers].map(([id, n]) => call(id, "transfer", [user, addr(BLEND.pool), i128(n)])),
  );
  function verifyAuth(auth: xdr.SorobanAuthorizationEntry[]) {
    requireState(
      auth.length === 1 && auth[0].credentials.type === "sorobanCredentialsSourceAccount",
      "unavailable",
    );
    const root = auth[0].rootInvocation;
    requireState(
      root.function.type === "sorobanAuthorizedFunctionTypeContractFn" &&
        root.function.contractFn.toXdr("base64") === call(BLEND.pool, "submit", args),
      "changed",
    );
    for (const sub of root.subInvocations)
      requireState(
        !sub.subInvocations.length &&
          sub.function.type === "sorobanAuthorizedFunctionTypeContractFn" &&
          allowed.delete(sub.function.contractFn.toXdr("base64")),
        "changed",
      );
    requireState(!allowed.size, "changed");
  }
  return { tx, verifyAuth };
}

export function blendCall(view: View, request: PrepareRequest, prior: Prepared["minimums"]) {
  const { size, available } = sizing(request, prior);
  const inputs: NonNullable<Prepared["inputs"]> = [];
  const moves = request.group.steps.map((id): BlendMove => {
    const { from, kind, input } = size(id);
    requireState(kind === "lend" || kind === "borrow", "unavailable");
    inputs.push({ stepId: id, asset: from, amount: decimal(input) });
    available.set(id, input);
    return {
      kind,
      asset: from,
      input,
      collateral: request.plan.steps.some((step) => step.parent === id && step.kind === "borrow"),
    };
  });
  return { ...submitCall(view, moves), inputs };
}

// A same-ledger update can skip both the reserve and user emission writes.
// Missing, disabled and finished emission schedules legitimately stay read-only.
async function skippedEmission(sim: Api.SimulateTransactionSuccessResponse) {
  const pool = Address.fromString(BLEND.pool).toScAddress().toXdr("base64");
  const keys = sim.transactionData.getReadOnly().filter((k) => {
    if (k.type !== "contractData" || k.value.contract.toXdr("base64") !== pool) return false;
    const name = scValToNative(k.value.key);
    return Array.isArray(name) && name[0] === "EmisData";
  });
  if (!keys.length) return false;
  const { entries, latestLedger } = await testnet.getLedgerEntries(...keys);
  requireState(latestLedger >= sim.latestLedger, "network");
  return entries.some(({ val }) => {
    requireState(val.type === "contractData");
    const { eps, last_time, expiration } = scValToNative(val.value.val);
    requireState(
      typeof eps === "bigint" && typeof last_time === "bigint" && typeof expiration === "bigint",
    );
    return eps > 0n && last_time < expiration;
  });
}

export async function simulateSubmit(tx: ReturnType<typeof submitCall>["tx"]) {
  let previous = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (previous) {
      let advanced = false;
      for (let i = 0; i < 10; i++) {
        if ((await testnet.getHealth()).latestLedger > previous) {
          advanced = true;
          break;
        }
        await new Promise((done) => setTimeout(done, 900));
      }
      requireState(advanced, "network");
    }
    requireState(nowSeconds() < Number(tx.timeBounds?.maxTime), "changed");
    const sim = await testnet.simulateTransaction(tx);
    requireState(
      Api.isSimulationSuccess(sim) && !Api.isSimulationRestore(sim) && sim.result,
      "unavailable",
    );
    requireState(sim.latestLedger > previous, "network");
    if (!(await skippedEmission(sim))) return sim;
    previous = sim.latestLedger;
  }
  requireState(false, "changed");
}

/** The network's own fee and footprint, and only if it asks for exactly these transfers. */
export async function simulated(
  view: View,
  call: ReturnType<typeof submitCall>,
  inspect?: (value: unknown) => void,
) {
  await verifyPool();
  const sim = await simulateSubmit(call.tx);
  requireState(sim.result, "unavailable");
  call.verifyAuth(sim.result.auth);
  inspect?.(scValToNative(sim.result.retval));
  const tx = assembleTransaction(call.tx, sim).build();
  requireState(
    BigInt(tx.fee) === view.bid + BigInt(sim.minResourceFee) && BigInt(tx.fee) <= units("1"),
    "unavailable",
  );
  spend(view.funds, "XLM", BigInt(tx.fee));
  return tx;
}

/** What Blend itself thinks a token is worth. Loans are sized and closed on this, not on the market. */
export async function readContract(
  view: Pick<View, "source" | "sequence" | "closed" | "bid">,
  id: string,
  name: string,
  ...args: xdr.ScVal[]
) {
  const sim = await testnet.simulateTransaction(
    builder(view)
      .addOperation(new Contract(id).call(name, ...args))
      .build(),
  );
  requireState(Api.isSimulationSuccess(sim) && sim.result, "unavailable");
  return scValToNative(sim.result.retval);
}

export async function blendPrices(view: Pick<View, "source" | "sequence" | "closed" | "bid">) {
  const read = readContract.bind(null, view);
  const { oracle } = (await read(BLEND.pool, "get_config")) as { oracle: string };
  const [xlm, usdc] = await Promise.all(
    (["XLM", "USDC"] as const).map(async (coin) => {
      const last = (await read(
        oracle,
        "lastprice",
        xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(BLEND[coin])]),
      )) as { price: bigint } | undefined;
      requireState(last && last.price > 0n, "unavailable");
      return Number(last.price);
    }),
  );
  return { XLM: xlm / usdc, USDC: 1 };
}

export async function blend(view: View, request: PrepareRequest, prior: Prepared["minimums"]) {
  const call = blendCall(view, request, prior),
    tx = await simulated(view, call);
  return { tx, minimums: [], inputs: call.inputs };
}
