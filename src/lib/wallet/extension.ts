/** The browser wallet. It reads an address and a network. It never builds, signs or sends anything. */
export type Network = "testnet" | "mainnet" | "other";
export type Account = { address: string; network: Network };
export type WalletFault = "missing" | "rejected" | "silent";

export class WalletError extends Error {
  constructor(readonly code: WalletFault) {
    super(code);
  }
}

export interface WalletDriver {
  connect(): Promise<Account>;
  /** Reads a wallet that already allowed this site, without opening a prompt. */
  restore(): Promise<Account | undefined>;
  disconnect(): Promise<void>;
}

const networks: Record<string, Network> = {
  "Test SDF Network ; September 2015": "testnet",
  "Public Global Stellar Network ; September 2015": "mainnet",
};

async function within<T>(ms: number, call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call,
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new WalletError("silent")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const sdk = () => import("@stellar/varial-sdk");

async function read(address: string): Promise<Account> {
  const { networkPassphrase, error } = await within(10_000, (await sdk()).getNetwork());
  if (error) throw new WalletError("silent");
  return {
    address,
    network: Object.hasOwn(networks, networkPassphrase) ? networks[networkPassphrase] : "other",
  };
}

export const extension: WalletDriver = {
  async connect() {
    const wallet = await sdk(),
      found = await within(6_000, wallet.isConnected()).catch(() => undefined);
    if (!found?.isConnected || found.error) throw new WalletError("missing");
    const { address, error } = await within(90_000, wallet.requestAccess());
    if (error || !address) throw new WalletError("rejected");
    return read(address);
  },
  async restore() {
    try {
      const wallet = await sdk(),
        found = await within(6_000, wallet.isConnected());
      if (!found.isConnected || !(await within(6_000, wallet.isAllowed())).isAllowed) return;
      const { address, error } = await within(6_000, wallet.getAddress());
      return error || !address ? undefined : await read(address);
    } catch {
      return;
    }
  },
  async disconnect() {
    try {
      await within(6_000, (await sdk()).disconnect());
    } catch {
      /* The site forgets it either way. */
    }
  },
};
