import type { Signer } from "../stellar/sign";
import { WalletError, extension, type Account, type WalletDriver } from "../wallet/extension";

let live: Signer | undefined,
  opening: Promise<Account> | undefined,
  generation = 0;

const account = (source: string): Account => ({ address: source, network: "testnet" });

export const testWallet: WalletDriver & { address(): string | undefined } = {
  address: () => live?.source,
  async restore() {
    return live && account(live.source);
  },
  async disconnect() {
    generation++;
    live = opening = undefined;
  },
  async connect() {
    if (live) return account(live.source);
    if (opening) return opening;
    const mine = generation;
    opening = fund(mine)
      .catch(() => {
        throw new WalletError("silent");
      })
      .finally(() => {
        if (mine === generation) opening = undefined;
      });
    return opening;
  },
};

async function fund(mine: number) {
  const [
    { Keypair },
    { disposableSigner },
    { testnet, ensureTestnet, FRIEND_BOT },
    { runtime },
    { pending },
    { readJson },
  ] = await Promise.all([
    import("@stellar/stellar-sdk/base"),
    import("../stellar/sign"),
    import("../stellar/network"),
    import("./service"),
    import("./submission"),
    import("./ledger"),
  ]);
  return runtime.exclusive(async () => {
    const signal = AbortSignal.timeout(45_000);
    await Promise.all([ensureTestnet(), runtime.issuer(signal)]);
    if (mine !== generation || pending(runtime.store())) throw new WalletError("silent");
    const signer = disposableSigner(Keypair.random());
    await readJson(FRIEND_BOT + "/?addr=" + signer.source, signal);
    for (let i = 0; i < 6; i++) {
      signal.throwIfAborted();
      if (mine !== generation) break;
      const found = await testnet.getAccount(signer.source).catch(() => undefined);
      if (found?.accountId() === signer.source && mine === generation) {
        live = signer;
        return account(signer.source);
      }
      await new Promise((done) => setTimeout(done, 1000));
    }
    throw new WalletError("silent");
  });
}

export const currentAccount = () => (live ? testWallet.restore() : extension.restore());

export async function currentSigner(): Promise<Signer> {
  const source = live?.source,
    mine = generation;
  if (!source) {
    const signer = await (await import("../stellar/sign")).connectVarial();
    return {
      ...signer,
      async check() {
        if (live || mine !== generation) throw new WalletError("silent");
        await signer.check();
      },
    };
  }
  function active() {
    if (!live || mine !== generation || live.source !== source) throw new WalletError("silent");
    return live;
  }
  return {
    source,
    kind: "disposable",
    check: async () => active().check(),
    sign: async (xdr) => active().sign(xdr),
  };
}
