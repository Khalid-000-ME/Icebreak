// Freighter, Stellar's browser wallet: connect, check the network, sign.
// The site never sees a secret key: Freighter shows each transaction and signs it itself.
import { getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";
import { NETWORK, Signer } from "./userflow";

export const FREIGHTER_URL = "https://www.freighter.app/";

export class WalletError extends Error {}

export async function installed(): Promise<boolean> {
  try {
    return (await isConnected()).isConnected === true;
  } catch {
    return false;
  }
}

async function checkNetwork() {
  const n = await getNetworkDetails();
  if (n.error) throw new WalletError(n.error.message ?? "Freighter couldn't report its network");
  if (n.networkPassphrase !== NETWORK)
    throw new WalletError(`Freighter is on ${n.network || "another network"}. Switch it to Testnet (Freighter > Settings > Network) and try again.`);
}

/** Ask Freighter for access. Returns the user's public address. */
export async function connect(): Promise<string> {
  if (!(await installed())) throw new WalletError("Freighter isn't installed in this browser.");
  const r = await requestAccess();
  if (r.error || !r.address) throw new WalletError(r.error?.message ?? "Access was not granted in Freighter.");
  await checkNetwork();
  localStorage.setItem("rwaguard.connected", "1");
  return r.address;
}

/** The address if this site was already allowed and the user hasn't disconnected here. */
export async function reconnect(): Promise<string | null> {
  if (localStorage.getItem("rwaguard.connected") !== "1" || !(await installed())) return null;
  const r = await getAddress();
  return r.address || null;
}

export function disconnect() {
  localStorage.removeItem("rwaguard.connected");
}

/** Signs with Freighter: the wallet shows the transaction and the user approves or rejects it. */
export function freighterSigner(address: string): Signer {
  return async (txXdr) => {
    await checkNetwork();
    const r = await signTransaction(txXdr, { networkPassphrase: NETWORK, address });
    if (r.error || !r.signedTxXdr) throw new WalletError(r.error?.message ?? "The transaction was rejected in Freighter.");
    return r.signedTxXdr;
  };
}
