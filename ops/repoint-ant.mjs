// repoint-ant.mjs — builds the ANT `set_record` transaction for the multisig and
// prints it as base58 for the Squads transaction builder. NEVER sends. Incident
// playbook D(ii) and launch checklist section B.
//
//   node ops/repoint-ant.mjs --name <arns name> --txid <43-char Arweave id> [--multisig <MULTISIG_ACCOUNT>] [--ttl 600]
//   node ops/repoint-ant.mjs --asset <ANT asset address> --txid <id> [--authority <vault 0>] [--undername @] [--rpc URL]
//
// --multisig <MULTISIG_ACCOUNT> names the smart-contract multisig, as squad-check takes it: the script then says whether the
// asset's owner IS vault 0 of that multisig (and builds nothing when it is not), and when vault 0 holds no SOL a member that
// does stands in as the fee payer FOR THE SIMULATION ONLY — the import always has the authority. Without it a vault 0 that
// holds no SOL cannot be simulated with, and the script says so.
//
// The ANT program (ario-ant, mainnet 2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5) has no on-chain
// IDL and Squads has no UI for it. Its `set_record` instruction, read in the published source
// (github.com/ar-io/ar-io-solana-contracts, programs/ario-ant/src/lib.rs; the same layout the
// launch checklist section B describes):
//   accounts: asset (Metaplex Core, read), ant_config PDA ["ant_config", asset] (mut),
//             ant_controllers PDA ["ant_controllers", asset] (mut),
//             record PDA ["ant_record", asset, sha256(lowercase undername)] (mut, init_if_needed),
//             caller (signer, mut — pays the record's rent only when it is new), system program
//   args (Borsh, after the 8-byte Anchor discriminator sha256("global:set_record")[0..8]):
//             undername: String, target: String, target_protocol: u8 (0 = Arweave),
//             ttl_seconds: u32 (60–86400), priority: Option<u32> (None for "@"),
//             record_owner: Option<Pubkey> (None)
// The caller must be the asset's owner or a controller; for the "@" record the priority stays 0.
// The script derives everything from the chain, simulates the transaction against the live program
// (signatures not verified — the multisig signs later) and prints the compute units and any error
// before the base58.
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import { createHash } from "node:crypto";
import bs58 from "bs58";

const ARNS = new PublicKey("2yCUx5edFvUrkibYaUa2ZXWyx9kuJkS8CwyzsgHPWdZZ"); // ario-arns, mainnet
const ANT = new PublicKey("2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5");  // ario-ant, mainnet
const MPL_CORE = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

import { checkArgs } from "../scripts/args.mjs";
const args = process.argv.slice(2);
checkArgs(args, { usage: 'usage: node repoint-ant.mjs --txid <43-character id> [--name <name> | --asset <ANT>] [--multisig <MULTISIG_ACCOUNT>] [--undername <label>] [--ttl <seconds>] [--authority <vault>] [--rpc URL]', values: { '--name': 1, '--asset': 1, '--txid': 1, '--ttl': 1, '--undername': 1, '--authority': 1, '--multisig': 1, '--rpc': 1 }, code: 2 });
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const die = (m) => { console.error(`\nABORTED: ${m}`); process.exit(1); };
if (args.some(a => a.startsWith("--rpc="))) die(`write --rpc <url> with a space — "${args.find(a => a.startsWith("--rpc="))}" is read as a word, not as the endpoint`);
const rpcGiven = args.includes("--rpc"), rpcArg = opt("--rpc");
if (rpcGiven && !/^https?:\/\//.test(rpcArg ?? "")) die(`--rpc needs a URL (http:// or https://) — got "${rpcArg ?? "(nothing)"}"`);
const rpc = rpcArg ?? "https://api.mainnet-beta.solana.com";
const name = opt("--name");
const assetArg = opt("--asset");
const txid = opt("--txid");
const ttl = Number(opt("--ttl") ?? 600);
const undername = (opt("--undername") ?? "@").toLowerCase();
const authorityArg = opt("--authority");
const multisigArg = opt("--multisig");
if (!txid) die("give --txid <the 43-character Arweave transaction id of the new site>");
if (!/^[A-Za-z0-9_-]{43}$/.test(txid)) die(`--txid is not a 43-character Arweave id: ${txid}`);
if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86400) die("--ttl must be a whole number of seconds, 60–86400");
for (const [flagName, value] of [["--asset", assetArg], ["--authority", authorityArg]]) {
  if (value !== undefined) { try { new PublicKey(value); } catch { die(`${flagName} is not an address: ${value}`); } }
}
if (!name && !assetArg) die("give --name <arns name> or --asset <ANT asset>");

const noAnswer = (e) => {
  console.error(`\nthe RPC does not answer, or answered what cannot be read (${rpc}): ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160)}`);
  console.error("Nothing was built. Ask again, or another endpoint with --rpc <url>.");
  process.exit(1);
};
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, noAnswer);
const conn = new Connection(rpc, { commitment: "confirmed", fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) });
const genesis = await conn.getGenesisHash().catch(e => { console.error(`the RPC does not answer (${rpc}): ${String(e?.message ?? e).slice(0, 120)} — nothing was built; another endpoint with --rpc <url>`); process.exit(1); });
console.log(`rpc              : ${rpc}  ${genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ? "(mainnet)" : `(NOT mainnet: genesis ${genesis})`}`);

// 1. the ANT asset: from the ArNS record (the same read as arns-check.mjs) or given
let asset = assetArg ? new PublicKey(assetArg) : null;
if (name) {
  const h = createHash("sha256").update(name.toLowerCase()).digest();
  const [recPda] = PublicKey.findProgramAddressSync([Buffer.from("arns_record"), h], ARNS);
  const rec = await conn.getAccountInfo(recPda);
  if (!rec) die(`name "${name}": no registry record on this chain`);
  const named = new PublicKey(rec.data.subarray(72, 104));
  if (asset && !asset.equals(named)) die(`--name "${name}" and --asset ${asset.toBase58()} do not belong together: the name's record names ${named.toBase58()}. Give one of the two, or the pair that matches. Nothing was built.`);
  asset = named;
  console.log(`name             : ${name}  record ${recPda.toBase58()}`);
}
const assetInfo = await conn.getAccountInfo(asset);
if (!assetInfo) die(`no account at the asset address ${asset.toBase58()}`);
if (!assetInfo.owner.equals(MPL_CORE) || assetInfo.data[0] !== 1) die(`${asset.toBase58()} is not a Metaplex Core asset (owner ${assetInfo.owner.toBase58()}, key byte ${assetInfo.data[0]})`);
const owner = new PublicKey(assetInfo.data.subarray(1, 33));   // AssetV1: key (1 byte), then the owner — what the ANT program itself reads
console.log(`ANT (Core asset) : ${asset.toBase58()}`);
console.log(`asset owner      : ${owner.toBase58()}  (vault 0 after the hand-over)`);
const authority = authorityArg ? new PublicKey(authorityArg) : owner;
if (!authority.equals(owner)) console.log(`authority        : ${authority.toBase58()}  <<<<< not the asset's owner — it must be a controller, or the program refuses`);
let members = [];
if (multisigArg) {
  let msPda; try { msPda = new PublicKey(multisigArg); } catch { die(`--multisig is not an address: ${multisigArg}`); }
  const msInfo = await conn.getAccountInfo(msPda);
  if (!msInfo) die(`--multisig: no account at ${multisigArg}`);
  if (!msInfo.owner.equals(multisig.PROGRAM_ID) || !Buffer.from(msInfo.data.subarray(0, 8)).equals(Buffer.from(multisig.accounts.multisigDiscriminator))) die(`--multisig: ${multisigArg} is NOT a multisig account of the Squads v4 program — give the multisig ACCOUNT (what squad-check.mjs takes), not vault 0`);
  const [ms] = multisig.accounts.Multisig.fromAccountInfo(msInfo);
  const [vault0] = multisig.getVaultPda({ multisigPda: msPda, index: 0 });
  if (!owner.equals(vault0)) die(`the asset's owner ${owner.toBase58()} is NOT vault 0 of the multisig given (${vault0.toBase58()}) — the wrong name or asset, or the wrong multisig: a transaction signed by that owner is none this multisig can execute. Nothing was built.`);
  console.log(`multisig         : ${msPda.toBase58()}  the asset's owner == vault 0 of this multisig  OK`);
  members = ms.members.map(m => m.key);
}

// 2. the PDAs
const [cfgPda] = PublicKey.findProgramAddressSync([Buffer.from("ant_config"), asset.toBuffer()], ANT);
const [ctlPda] = PublicKey.findProgramAddressSync([Buffer.from("ant_controllers"), asset.toBuffer()], ANT);
const uh = createHash("sha256").update(undername).digest();
const [recordPda] = PublicKey.findProgramAddressSync([Buffer.from("ant_record"), asset.toBuffer(), uh], ANT);
const [cfg, ctl, record] = await conn.getMultipleAccountsInfo([cfgPda, ctlPda, recordPda]);
if (!cfg || !ctl) die("the ANT's config or controllers account is missing — not an initialised ANT of this program");
const lastKnownOwner = (d) => {
  let o = 8 + 32;
  const skipStr = () => { o += 4 + d.readUInt32LE(o); };
  skipStr(); skipStr(); skipStr(); skipStr();
  const n = d.readUInt32LE(o); o += 4; for (let i = 0; i < n; i++) skipStr();
  return new PublicKey(d.subarray(o, o + 32));
};
console.log(`ant_config       : ${cfgPda.toBase58()}  last_known_owner ${lastKnownOwner(cfg.data).toBase58()}`);
console.log(`ant_controllers  : ${ctlPda.toBase58()}`);
console.log(`record "${undername}"${" ".repeat(Math.max(0, 12 - undername.length))}: ${recordPda.toBase58()}  ${record ? `exists (${record.data.length} bytes) — updated, no rent` : "NEW — the caller pays its rent (~0.003 SOL)"}`);

// 3. the instruction: Anchor discriminator + Borsh args
const disc = createHash("sha256").update("global:set_record").digest().subarray(0, 8);
const str = (s) => { const b = Buffer.from(s, "utf8"); const len = Buffer.alloc(4); len.writeUInt32LE(b.length); return Buffer.concat([len, b]); };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const data = Buffer.concat([
  disc,
  str(undername),            // undername
  str(txid),                 // target
  Buffer.from([0]),          // target_protocol: 0 = Arweave
  u32(ttl),                  // ttl_seconds
  Buffer.from([0]),          // priority: None ("@" stays 0)
  Buffer.from([0]),          // record_owner: None
]);
const setRecord = new TransactionInstruction({
  programId: ANT,
  keys: [
    { pubkey: asset, isSigner: false, isWritable: false },
    { pubkey: cfgPda, isSigner: false, isWritable: true },
    { pubkey: ctlPda, isSigner: false, isWritable: true },
    { pubkey: recordPda, isSigner: false, isWritable: true },
    { pubkey: authority, isSigner: true, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data,
});
const { blockhash } = await conn.getLatestBlockhash("confirmed");
const build = (feePayer) => {
  const t = new Transaction();
  t.add(setRecord);
  t.feePayer = feePayer; t.recentBlockhash = blockhash;
  return t;
};
const tx = build(authority);
let size; try { size = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length; } catch { size = Infinity; }
if (size > 1232) die(`the transaction is too large for one transaction (${Number.isFinite(size) ? `${size} bytes` : "more than 1,232 bytes"}; 1,232 is the limit). Nothing was built.`);

// 4. simulated against the live program, signatures not verified (the multisig signs).
let simPayer = authority, standIn = "";
if (await conn.getBalance(authority) === 0) {
  const who = authority.equals(owner) ? "the asset's owner (vault 0)" : "the authority";
  if (!record) die(`the record "${undername}" is NEW: its rent (~0.003 SOL) comes from the caller, and ${who} ${authority.toBase58()} holds no SOL — send it about 0.05 SOL first (checklist section A.1). Nothing was built.`);
  for (const m of members) { if (await conn.getBalance(m) > 0) { simPayer = m; break; } }
  if (simPayer.equals(authority)) die(`${who} ${authority.toBase58()} holds no SOL: the transaction cannot be simulated with it as the fee payer (the node answers AccountNotFound before the program runs). ${members.length ? "No member of the multisig holds SOL either." : "Give --multisig <MULTISIG_ACCOUNT>: a member that holds SOL then stands in as the fee payer for the simulation only."} Or send vault 0 a little SOL (checklist section A.1). Nothing was built.`);
  standIn = `  (${who} holds no SOL: fee payer FOR THE SIMULATION ONLY = member ${simPayer.toBase58()}; the import below has ${authority.toBase58()})`;
}
const sim = await conn.simulateTransaction(build(simPayer), undefined, false).catch((e) => ({ value: { err: String(e.message), logs: [] } }));
const err = sim.value.err;
console.log(`\nsimulation       : ${err ? "FAILED " + JSON.stringify(err) : "clean"}  ${sim.value.unitsConsumed ?? "?"} CU${standIn}`);
for (const l of (sim.value.logs ?? []).slice(-6)) console.log(`                   ${l}`);
if (err) die("the transaction does not simulate clean — nothing to import. " + (
  typeof err === "string" ? "The node refused it before any program ran (the error above)."
  : "The ANT program refused it — the usual cause: the authority is neither the asset's owner nor a controller."));

// 5. the import for the Squads transaction builder: the whole unsigned transaction, base58
const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
console.log(`\nIMPORT THIS in the Squads transaction builder (base58, ${bytes.length} bytes; the builder decodes it and shows the 43-character target for the check):\n`);
console.log(bs58.encode(bytes));
console.log(`\nWhat it does: set_record "${undername}" of ${asset.toBase58()} → ${txid} (Arweave), TTL ${ttl} s; signer = ${authority.toBase58()}. Nothing was sent.`);
