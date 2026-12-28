import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { rehearsal, rehearsalWallet } from "@/lib/settlement/rehearsal";
import { testnetPositions } from "@/lib/settlement/positions";
import { testWallet } from "@/lib/settlement/session";
import { testnetSettlement, type TestnetSettlement } from "@/lib/settlement/testnet";
import {
  extension,
  WalletError,
  type Account,
  type WalletDriver,
  type WalletFault,
} from "@/lib/wallet/extension";

export type Signing = "on" | "off" | "rehearsal";
export type Signer = "demo" | "wallet";

type Value = {
  account?: Account;
  busy: boolean;
  fault?: WalletFault | "trial";
  connect: () => void;
  disconnect: () => void;
  /** Undefined until a backend exists or while writes are switched off. */
  settlement?: TestnetSettlement;
  /** Which wallet the next review uses. */
  signer: Signer;
  choose: (signer: Signer) => void;
  /** Spendable amounts of the connected wallet, when the settlement can read them. */
  balances?: Record<string, string>;
  reload: () => void;
  /** Loans, deposits and pool shares on Testnet. */
  positions?: Holdings;
  positionsFailed: boolean;
  /** The network is being read again, so an amount on screen may be old. */
  positionsBusy: boolean;
  /** Opens a funded Testnet wallet that lives in this tab only. */
  tryOut?: () => void;
  trial: boolean;
};

export type Holdings = Awaited<ReturnType<typeof testnetPositions.read>>;

const KEY = "daneon.stellar.wallet.v1",
  Context = createContext<Value | undefined>(undefined);

const remember = (value?: string) => {
  try {
    if (value) localStorage.setItem(KEY, value);
    else localStorage.removeItem(KEY);
  } catch {
    /* The wallet then has to be connected again. */
  }
};

const remembered = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export function AccountProvider({ signing, children }: { signing: Signing; children: ReactNode }) {
  const practice = signing === "rehearsal",
    driver = practice ? rehearsalWallet : extension,
    name = practice ? "rehearsal" : "varial";
  const settlement = practice ? rehearsal : signing === "on" ? testnetSettlement : undefined;
  const [account, setAccount] = useState<Account>(),
    [busy, setBusy] = useState(false),
    [fault, setFault] = useState<WalletFault | "trial">(),
    [pick, setPick] = useState<Signer>("wallet");
  const [held, setHeld] = useState<{ of: string; rows: Record<string, string> }>(),
    [open, setOpen] = useState<{ of: string; turn: number; data?: Holdings }>(),
    [turn, setTurn] = useState(0),
    task = useRef(0);
  const settle = useCallback(
    (next?: Account) =>
      setAccount((old) =>
        old?.address === next?.address && old?.network === next?.network ? old : next,
      ),
    [],
  );
  // A wallet can be locked or switched in the extension, which takes focus away from the page.
  useEffect(() => {
    let live = true;
    const read = () => {
      if (testWallet.address() || remembered() !== name) return;
      const mine = task.current;
      void driver.restore().then((next) => {
        if (live && mine === task.current) settle(next);
      });
    };
    read();
    addEventListener("focus", read);
    return () => {
      live = false;
      removeEventListener("focus", read);
    };
  }, [driver, name, settle]);
  const join = useCallback(
    (from: WalletDriver, keep?: string) => {
      const mine = ++task.current;
      setBusy(true);
      setFault(undefined);
      from
        .connect()
        .then(
          (next) => {
            if (mine === task.current) {
              remember(keep);
              setPick("wallet");
              settle(next);
            }
          },
          (error) => {
            if (mine === task.current)
              setFault(
                from === testWallet
                  ? "trial"
                  : error instanceof WalletError
                    ? error.code
                    : "silent",
              );
          },
        )
        .finally(() => {
          if (mine === task.current) setBusy(false);
        });
    },
    [settle],
  );
  const connect = useCallback(() => join(driver, name), [join, driver, name]),
    tryOut = useMemo(
      () => (signing === "on" ? () => join(testWallet) : undefined),
      [join, signing],
    );
  const disconnect = useCallback(() => {
    task.current++;
    remember();
    setBusy(false);
    setFault(undefined);
    settle();
    void (testWallet.address() ? testWallet : driver).disconnect();
  }, [driver, settle]);
  const signer: Signer = settlement && account?.network === "testnet" ? pick : "demo",
    address = account?.address;
  useEffect(() => {
    if (signer !== "wallet" || !address || !settlement?.balances) return;
    const stop = new AbortController();
    settlement.balances(stop.signal).then(
      (rows) => {
        if (!stop.signal.aborted) setHeld({ of: address, rows });
      },
      () => {},
    );
    return () => stop.abort();
  }, [signer, address, settlement, turn]);
  useEffect(() => {
    if (signer !== "wallet" || !address || practice) return;
    const stop = new AbortController();
    testnetPositions.read(stop.signal).then(
      (data) => {
        if (!stop.signal.aborted) setOpen({ of: address, turn, data });
      },
      () => {
        if (!stop.signal.aborted)
          setOpen((old) =>
            old?.of === address && old.data ? { ...old, turn } : { of: address, turn },
          );
      },
    );
    return () => stop.abort();
  }, [signer, address, practice, turn]);
  const reload = useCallback(() => setTurn((n) => n + 1), []),
    balances = held && held.of === address ? held.rows : undefined,
    mine = open?.of === address && signer === "wallet" ? open : undefined,
    positions = mine?.data,
    positionsFailed = !!mine && !mine.data,
    positionsBusy = !!mine && mine.turn !== turn,
    trial = !!address && testWallet.address() === address;
  const value = useMemo(
    () => ({
      account,
      busy,
      fault,
      connect,
      disconnect,
      settlement,
      signer,
      choose: setPick,
      balances,
      reload,
      positions,
      positionsFailed,
      positionsBusy,
      tryOut,
      trial,
    }),
    [
      account,
      busy,
      fault,
      connect,
      disconnect,
      settlement,
      signer,
      balances,
      reload,
      positions,
      positionsFailed,
      positionsBusy,
      tryOut,
      trial,
    ],
  );
  return <Context value={value}>{children}</Context>;
}

export function useAccount() {
  const value = useContext(Context);
  if (!value) throw new Error("No account provider");
  return value;
}

export const brief = (address: string) => address.slice(0, 4) + "…" + address.slice(-4);
