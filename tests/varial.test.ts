import { beforeEach, describe, expect, it, vi } from "vitest";
import { Networks } from "@stellar/stellar-sdk/base";
import { authorizePayment, connectVarial } from "@/lib/stellar/sign";
import { buildPayments } from "@/lib/stellar/transaction";
import { setup } from "./fixtures";

const wallet = vi.hoisted(() => ({
  isConnected: vi.fn(),
  requestAccess: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/varial-sdk", () => wallet);

let session: ReturnType<typeof setup>;

beforeEach(() => {
  vi.resetAllMocks();
  session = setup();
  const address = session.book.source;
  wallet.isConnected.mockResolvedValue({ isConnected: true });
  wallet.requestAccess.mockResolvedValue({ address });
  wallet.getAddress.mockResolvedValue({ address });
  wallet.getNetwork.mockResolvedValue({ networkPassphrase: Networks.TESTNET });
  wallet.signTransaction.mockImplementation(async (tx: string) => ({
    signedTxXdr: await session.signer.sign(tx),
    signerAddress: address,
  }));
});

describe("Varial Testnet adapter with a simulated browser extension", () => {
  it("requests only the reviewed source and network, verifies a real SDK signature", async () => {
    const signer = await connectVarial();
    const { review, storage, io, spec, book } = session;
    const response = await authorizePayment(review, signer, storage, io);
    expect(response.record.hash).toBe(review.hash);
    expect(wallet.signTransaction).toHaveBeenCalledWith(buildPayments(spec).toXdr(), {
      address: book.source,
      networkPassphrase: Networks.TESTNET,
    });
  });

  it.each(["unavailable", "permission", "wrong network", "wrong account"])(
    "blocks %s before review",
    async (failure) => {
      if (failure === "unavailable") wallet.isConnected.mockResolvedValue({ isConnected: false });
      if (failure === "permission") wallet.requestAccess.mockResolvedValue({ error: "declined" });
      if (failure === "wrong network")
        wallet.getNetwork.mockResolvedValue({ networkPassphrase: Networks.PUBLIC });
      if (failure === "wrong account")
        wallet.getAddress.mockResolvedValue({ address: session.book.an });
      await expect(connectVarial()).rejects.toThrow();
      expect(wallet.signTransaction).not.toHaveBeenCalled();
    },
  );

  it.each(["cancel", "mismatched signer", "network switch", "wallet switch", "provider failure"])(
    "blocks a late %s",
    async (failure) => {
      const signer = await connectVarial();
      const { review, storage, io, book } = session;
      if (failure === "cancel") wallet.signTransaction.mockResolvedValue({ error: "cancelled" });
      if (failure === "mismatched signer")
        wallet.signTransaction.mockResolvedValue({ signerAddress: book.an, signedTxXdr: "bad" });
      if (failure === "network switch")
        wallet.getNetwork
          .mockResolvedValueOnce({ networkPassphrase: Networks.TESTNET })
          .mockResolvedValueOnce({ networkPassphrase: Networks.PUBLIC });
      if (failure === "wallet switch")
        wallet.getAddress
          .mockResolvedValueOnce({ address: book.source })
          .mockResolvedValueOnce({ address: book.binh });
      if (failure === "provider failure")
        wallet.signTransaction.mockRejectedValue(new Error("provider details"));
      const send = vi.fn(io.send);
      await expect(authorizePayment(review, signer, storage, { ...io, send })).rejects.toThrow(
        /wallet|account|Testnet|sign|cancelled/i,
      );
      expect(send).not.toHaveBeenCalled();
      expect(session.store.size).toBe(0);
    },
  );
});
