// Any Stellar wallet that works on testnet, through Stellar Wallets Kit: Varial (formerly Freighter),
// xBull, LOBSTR, Albedo, Hana and Rabet. (The kit's MetaMask module signs for Stellar mainnet only,
// so it can't be used here.) The site never sees a secret key: the wallet shows each
// transaction and signs it itself.
import { StellarWalletsKit } from "@stellar-wallets-kit/kit/sdk";
import { Networks } from "@stellar-wallets-kit/kit";
import { VarialModule } from "@stellar-wallets-kit/kit/modules/varial";
import { xBullModule } from "@stellar-wallets-kit/kit/modules/xbull";
import { LobstrModule } from "@stellar-wallets-kit/kit/modules/lobstr";
import { AlbedoModule } from "@stellar-wallets-kit/kit/modules/albedo";
import { HanaModule } from "@stellar-wallets-kit/kit/modules/hana";
import { RabetModule } from "@stellar-wallets-kit/kit/modules/rabet";
import { NETWORK, Signer } from "./userflow";

const KEY = "rwaguard.wallet"; // { id, address } of the wallet this browser connected

export class WalletError extends Error {
  cancelled = false;
}

let ready = false;
function kit() {
  if (!ready) {
    StellarWalletsKit.init({
      modules: [new VarialModule(), new xBullModule(), new LobstrModule(), new AlbedoModule(), new HanaModule(), new RabetModule()],
      network: Networks.TESTNET,
      authModal: { showInstallLabel: true, hideUnsupportedWallets: false },
    });
    ready = true;
  }
  return StellarWalletsKit;
}

const message = (e: any) => String(e?.message ?? e?.error?.message ?? e ?? "");

/** The wallet's network, when the wallet can report it; refuses anything but testnet. */
async function checkNetwork() {
  let n: { network: string; networkPassphrase: string };
  try {
    n = await kit().getNetwork();
  } catch {
    return; // some wallets can't report a network; signing still names testnet explicitly
  }
  if (n.networkPassphrase && n.networkPassphrase !== NETWORK)
    throw new WalletError(`Your wallet is on ${n.network || "another network"}. Switch it to Testnet and try again.`);
}

/** Opens the wallet picker. Returns the user's public address. */
export async function connect(): Promise<string> {
  let address: string;
  try {
    ({ address } = await kit().authModal());
  } catch (e) {
    const err = new WalletError(message(e) || "No wallet was connected.");
    err.cancelled = /closed|cancel|rejected/i.test(err.message);
    throw err;
  }
  if (!address) throw new WalletError("The wallet didn't share an address.");
  await checkNetwork();
  localStorage.setItem(KEY, JSON.stringify({ id: kit().selectedModule.productId, address }));
  return address;
}

/** The address this browser connected before, without opening any wallet window. */
export async function reconnect(): Promise<string | null> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!saved?.id || !saved?.address) return null;
    kit().setWallet(saved.id);
    return saved.address;
  } catch {
    localStorage.removeItem(KEY); // a wallet this page no longer offers
    return null;
  }
}

/** Name of the connected wallet, for messages like "Approve in Varial". */
export function walletName(): string {
  try {
    return ready ? kit().selectedModule.productName : "your wallet";
  } catch {
    return "your wallet";
  }
}

export function disconnect() {
  localStorage.removeItem(KEY);
  if (ready) kit().disconnect().catch(() => {});
}

/** Signs with the connected wallet: it shows the transaction and the user approves or rejects it. */
export function walletSigner(address: string): Signer {
  return async (txXdr) => {
    await checkNetwork();
    try {
      const r = await kit().signTransaction(txXdr, { networkPassphrase: NETWORK, address });
      if (!r.signedTxXdr) throw new Error("no signature");
      return r.signedTxXdr;
    } catch (e) {
      throw new WalletError(message(e) || `The transaction was rejected in ${walletName()}.`);
    }
  };
}
