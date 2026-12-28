import {
  Keypair,
  LiquidityPoolAsset,
  LiquidityPoolId,
  Operation,
  type TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk/base";
import { decimal, SCALE } from "../payments/amount";
import { testnet } from "../stellar/network";
import { requireState } from "./errors";
import { spend, type View } from "./ledger";

export async function poolFor(view: View) {
  const asset = new LiquidityPoolAsset(view.assets.XLM, view.assets.USDC, 30);
  const id = asset.toString().split(":")[1],
    share = new LiquidityPoolId(id).toXdrObject();
  requireState(share.type === "assetTypePoolShare");
  const accountId = Keypair.fromPublicKey(view.source).xdrPublicKey();
  const line = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset: share }));
  const pool = xdr.LedgerKey.liquidityPool(
    new xdr.LedgerKeyLiquidityPool({ liquidityPoolId: share.liquidityPoolId }),
  );
  const { entries } = await testnet.getLedgerEntries(line, pool);
  const data = entries.find((e) => e.key.toXdr("base64") === pool.toXdr("base64"))?.val;
  requireState(
    !data ||
      (data.type === "liquidityPool" && data.value.body.type === "liquidityPoolConstantProduct"),
  );
  const reserves = data?.value.body.constantProduct;
  const balance = entries.find((e) => e.key.toXdr("base64") === line.toXdr("base64"))?.val;
  const shares = balance?.type === "trustline" ? balance.value.balance : 0n;
  let opened = balance?.type === "trustline";
  function portion(n: bigint) {
    requireState(
      reserves && n > 0n && n <= shares && shares <= reserves.totalPoolShares,
      "changed",
    );
    return {
      XLM: (n * reserves.reserveA) / reserves.totalPoolShares,
      USDC: (n * reserves.reserveB) / reserves.totalPoolShares,
    };
  }
  /** Up to `a` XLM and `b` USDC at the pool's price today. What does not fit stays in the wallet. */
  function atPrice(tx: TransactionBuilder, a: bigint, b: bigint) {
    if (!reserves?.reserveB || !reserves.reserveA) {
      deposit(tx, a, b);
      return { XLM: a, USDC: b };
    }
    const { reserveA: A, reserveB: B } = reserves,
      wide = a * B > b * A;
    const fit = { XLM: wide ? (b * A) / B : a, USDC: wide ? b : (a * B) / A };
    requireState(fit.XLM > 0n && fit.USDC > 0n, "funds");
    open(tx);
    spend(view.funds, "XLM", a);
    spend(view.funds, "USDC", b);
    tx.addOperation(
      Operation.liquidityPoolDeposit({
        liquidityPoolId: id,
        maxAmountA: decimal(a),
        maxAmountB: decimal(b),
        minPrice: decimal((A * 99n * SCALE) / (B * 100n)),
        maxPrice: decimal((A * 101n * SCALE) / (B * 100n) + 1n),
      }),
    );
    return fit;
  }
  function open(tx: TransactionBuilder) {
    if (opened) return;
    spend(view.funds, "XLM", view.reserve * 2n);
    tx.addOperation(Operation.changeTrust({ asset }));
    opened = true;
  }
  function deposit(tx: TransactionBuilder, a: bigint, b: bigint) {
    // Stellar prices the deposit in A/B. Round the 1% band inward.
    const low = (a * 99n * SCALE + b * 100n - 1n) / (b * 100n),
      high = (a * 101n * SCALE) / (b * 100n);
    requireState(low > 0n && high >= low, "changed");
    if (reserves && reserves.reserveB)
      requireState(
        reserves.reserveA * SCALE >= low * reserves.reserveB &&
          reserves.reserveA * SCALE <= high * reserves.reserveB,
        "changed",
      );
    open(tx);
    spend(view.funds, "XLM", a);
    spend(view.funds, "USDC", b);
    tx.addOperation(
      Operation.liquidityPoolDeposit({
        liquidityPoolId: id,
        maxAmountA: decimal(a),
        maxAmountB: decimal(b),
        minPrice: decimal(low),
        maxPrice: decimal(high),
      }),
    );
  }
  return Object.assign(deposit, { atPrice, id, shares, portion });
}
