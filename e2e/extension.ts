import { expect, type Page } from "@playwright/test";
import { type Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk/base";

/** Stands in for the Varial extension: the page talks to it as it would to the real one, and it signs with `key`. Returns what it was asked to sign. */
export async function extension(page: Page, key: Keypair) {
  const asked: string[] = [];
  await page.exposeFunction("signForTest", (xdr: string) => {
    asked.push(xdr);
    const tx = TransactionBuilder.fromXdr(xdr, Networks.TESTNET);
    tx.sign(key);
    return tx.toXdr();
  });
  await page.addInitScript(
    ({ address, passphrase }) =>
      addEventListener("message", async (event) => {
        if (event.data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        const refuse =
          (window as unknown as { refuseOnce?: boolean }).refuseOnce &&
          event.data.type === "SUBMIT_TRANSACTION";
        if (refuse) {
          (window as unknown as { refuseOnce?: boolean }).refuseOnce = false;
          return postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: event.data.messageId,
              error: "declined",
              apiError: { code: -4, message: "declined" },
            },
            location.origin,
          );
        }
        const signed =
          event.data.type === "SUBMIT_TRANSACTION"
            ? await (
                window as unknown as { signForTest: (xdr: string) => Promise<string> }
              ).signForTest(event.data.transactionXdr)
            : undefined;
        postMessage(
          {
            source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
            messagedId: event.data.messageId,
            isConnected: true,
            isAllowed: true,
            publicKey: address,
            signedTransaction: signed,
            signerAddress: address,
            networkDetails: { network: "TESTNET", networkUrl: "", networkPassphrase: passphrase },
          },
          location.origin,
        );
      }),
    { address: key.publicKey(), passphrase: Networks.TESTNET },
  );
  return asked;
}

export async function connect(page: Page) {
  await page.locator(".account summary").click();
  await page.locator(".account").getByRole("button", { name: "Kết nối Varial" }).click();
  await expect(page.locator(".account")).toContainText("Testnet");
  await page.keyboard.press("Escape");
}
