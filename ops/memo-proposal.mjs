// memo-proposal.mjs — builds ONE Memo instruction signed by vault 0 of a Squads v4
// multisig and prints the transaction as base58 for the Squads transaction builder. NEVER
// sends. The monthly exercise's proposal is one (incident playbook, the ritual).
//
//   node ops/memo-proposal.mjs <MULTISIG_ACCOUNT> --memo "<any text>" [--rpc URL]
//
// <MULTISIG_ACCOUNT> is the multisig ACCOUNT of the smart-contract multisig (what
// squad-check.mjs takes), not vault 0: the script reads the account, refuses anything
// that is not a Squads v4 multisig, and derives vault 0 itself — the Memo names vault 0
// as its signer, so the Memo program checks the signature and the transaction shows in
// the vault's history.
//
// The transaction is simulated first, signatures not verified (the multisig signs
// later). A fee payer must hold SOL for that: vault 0 if it does, otherwise a member
// stands in FOR THE SIMULATION ONLY — the import always has vault 0. A Memo costs
// vault 0 nothing: the member who executes the proposal pays the fee.
import * as multisig from "@sqds/multisig";
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { checkArgs } from "../scripts/args.mjs";

const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const USAGE = 'usage: node memo-proposal.mjs <MULTISIG_ACCOUNT> --memo <text> [--rpc URL]';
const args = process.argv.slice(2);
checkArgs(args, { usage: USAGE, values: { '--memo': 1, '--rpc': 1 }, positional: 1, code: 2 });
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const usage = (m) => { console.error(`${m}\n\n${USAGE}`); process.exit(2); };
const die = (m) => { console.error(`\nABORTED: ${m}`); process.exit(1); };
const rpcArg = opt("--rpc");
if (rpcArg !== undefined && !/^https?:\/\//.test(rpcArg)) usage(`--rpc needs a URL (http:// or https://) — got "${rpcArg}"`);
const rpc = rpcArg ?? "https://api.mainnet-beta.solana.com";
const text = opt("--memo");
const [msArg] = args;
if (!msArg) usage("give the multisig account");
if (text === undefined) usage("give --memo <text>");
const data = Buffer.from(text, "utf8");
if (data.length === 0) usage("the memo is empty");
if (data.length > 400) usage(`the memo is too long (${data.length} bytes; at most 400 — it must fit a multisig transaction)`);
let msPda;
try { msPda = new PublicKey(msArg); } catch { usage(`not an address: ${msArg}`); }

const noAnswer = (e) => {
  console.error(`\nthe RPC does not answer, or answered what cannot be read (${rpc}): ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160)}`);
  console.error("Nothing was built. Ask again, or another endpoint with --rpc <url>.");
  process.exit(1);
};
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, noAnswer);
const conn = new Connection(rpc, { commitment: "confirmed", fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) });
const genesis = await conn.getGenesisHash().catch(e => { console.error(`the RPC does not answer (${rpc}): ${String(e?.message ?? e).slice(0, 120)} — nothing was built; another endpoint with --rpc <url>`); process.exit(1); });
console.log(`rpc              : ${rpc}  ${genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ? "(mainnet)" : `(NOT mainnet: genesis ${genesis})`}`);

// 1. the multisig account, and vault 0 derived from it
const info = await conn.getAccountInfo(msPda);
if (!info) die(`no account at ${msArg}`);
let ms;
if (info.owner.equals(multisig.PROGRAM_ID) && !Buffer.from(info.data.subarray(0, 8)).equals(Buffer.from(multisig.accounts.multisigDiscriminator)))
  die(`NOT a multisig account: ${msArg} belongs to the Squads v4 program but is another kind of account (a proposal, a transaction, a spending limit, the program's own config) — give the multisig ACCOUNT (what squad-check.mjs takes)`);
try { if (!info.owner.equals(multisig.PROGRAM_ID)) throw new Error(`its owner is ${info.owner.toBase58()}`); [ms] = multisig.accounts.Multisig.fromAccountInfo(info); }
catch (e) { die(`${msArg} is NOT a Squads v4 multisig account (${String(e?.message ?? e).slice(0, 100)}) — give the multisig ACCOUNT (what squad-check.mjs takes), not vault 0`); }
const [vault0] = multisig.getVaultPda({ multisigPda: msPda, index: 0 });
const vaultBalance = await conn.getBalance(vault0);
console.log(`multisig account : ${msPda.toBase58()}  (threshold ${ms.threshold} of ${ms.members.length}, time lock ${ms.timeLock} s)`);
console.log(`vault 0          : ${vault0.toBase58()}  ${vaultBalance / 1e9} SOL  <== the signer of the Memo`);
console.log(`memo             : "${text}"  (${data.length} bytes)`);

// 2. the instruction: the Memo program, vault 0 as the one signer
const build = (feePayer, blockhash) => {
  const tx = new Transaction();
  tx.add(new TransactionInstruction({ programId: MEMO, keys: [{ pubkey: vault0, isSigner: true, isWritable: false }], data }));
  tx.feePayer = feePayer; tx.recentBlockhash = blockhash;
  return tx;
};
const { blockhash } = await conn.getLatestBlockhash("confirmed");
const tx = build(vault0, blockhash);

// 3. simulated, signatures not verified; a fee payer that holds nothing cannot be simulated with
let simPayer = vault0, standIn = "";
if (vaultBalance === 0) {
  for (const m of ms.members) { if (await conn.getBalance(m.key) > 0) { simPayer = m.key; break; } }
  if (simPayer.equals(vault0)) die("vault 0 holds no SOL and no member does either: the transaction cannot be simulated on this endpoint — nothing was built");
  standIn = `  (vault 0 holds no SOL: fee payer FOR THE SIMULATION ONLY = member ${simPayer.toBase58()}; the import below has vault 0)`;
}
const sim = await conn.simulateTransaction(build(simPayer, blockhash), undefined, false).catch((e) => ({ value: { err: String(e.message), logs: [] } }));
const err = sim.value.err;
console.log(`\nsimulation       : ${err ? "FAILED " + JSON.stringify(err) : "clean"}  ${sim.value.unitsConsumed ?? "?"} CU${standIn}`);
for (const l of (sim.value.logs ?? []).slice(-4)) console.log(`                   ${l}`);
if (err) die("the transaction does not simulate clean — nothing to import.");

// 4. the import for the Squads transaction builder: the whole unsigned transaction, base58
const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
console.log(`\nIMPORT THIS in the Squads transaction builder (base58, ${bytes.length} bytes; the builder decodes it — compare the text and the 44 characters of vault 0):\n`);
console.log(bs58.encode(bytes));
console.log(`\nWhat it does: one Memo instruction signed by vault 0 (${vault0.toBase58()}): "${text}". Nothing was sent.`);
