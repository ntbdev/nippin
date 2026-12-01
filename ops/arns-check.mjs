// arns-check.mjs — read-only. Reads an ArNS name straight from the Solana
// programs (registry + ANT + Metaplex Core) and prints what the playbook's
// daily ritual compares (docs/incident-playbook.md). No key, no transaction.
//
//   node arns-check.mjs <name> [--owner <EXPECTED_OWNER>] [--txid <EXPECTED_TXID>]
//                       [--under rpc,v1] [--rpc URL]
//
// The exit code: 0 — every line is as expected; 1 — a line differs (`<<<<<`); 3 — the
// endpoint did not answer: nothing was judged, which is no deviation of the name and no
// confirmation — ask again, or another endpoint; 2 — the command line.
//
// Then, from a machine that can reach gateways:
//   curl -s https://<gateway>/ar-io/info            -> programIds.arns must be 2yCUx5ed… (mainnet)
//   curl -s https://<gateway>/ar-io/resolver/<name> -> txId, ttlSeconds, antId, resolvedAt
// and compare txId/antId with the on-chain values printed here.
import { Connection, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { fetchAssetV1, mplCore } from "@metaplex-foundation/mpl-core";
import { publicKey } from "@metaplex-foundation/umi";

const ARNS = new PublicKey("2yCUx5edFvUrkibYaUa2ZXWyx9kuJkS8CwyzsgHPWdZZ"); // ario-arns, mainnet
const ANT = new PublicKey("2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5");  // ario-ant, mainnet

import { checkArgs } from "../scripts/args.mjs";
const args = process.argv.slice(2);
checkArgs(args, { usage: 'usage: node arns-check.mjs <name> [--owner X] [--txid Y] [--under a,b] [--rpc URL]', values: { '--owner': 1, '--txid': 1, '--under': 1, '--rpc': 1 }, positional: 1, code: 2 });
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
if (args.some(a => a.startsWith("--rpc="))) { console.error(`write --rpc <url> with a space — "${args.find(a => a.startsWith("--rpc="))}" is read as a word, not as the endpoint`); process.exit(2); }
const rpcGiven = args.includes("--rpc"), rpcArg = opt("--rpc");
if (rpcGiven && !/^https?:\/\//.test(rpcArg ?? "")) { console.error(`--rpc needs a URL (http:// or https://) — got "${rpcArg ?? "(nothing)"}"`); process.exit(2); }
const rpc = rpcArg ?? "https://api.mainnet-beta.solana.com";
const expectedOwner = opt("--owner");
const expectedTxid = opt("--txid");
const unders = (opt("--under") ?? "").split(",").map(s => s.trim()).filter(Boolean);
const name = args[0];
if (!name) { console.error("usage: node arns-check.mjs <name> [--owner X] [--txid Y] [--under a,b] [--rpc URL]"); process.exit(2); }

const conn = new Connection(rpc, { commitment: "confirmed", fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) });
const noAnswer = (e) => {
  console.error(`\nthe RPC does not answer, or answered what cannot be read (${rpc}): ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160)}`);
  console.error("NOTHING was judged from here on — this is not a deviation of the name, and not a confirmation. Ask again, or another endpoint with --rpc <url>. (exit 3)");
  process.exit(3);
};
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, noAnswer);
const genesis = await conn.getGenesisHash().catch(noAnswer);
console.log(`rpc              : ${rpc}  ${genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ? "(mainnet)" : `(NOT mainnet: genesis ${genesis})`}`);
let flagged = 0;
const flag = (ok, text) => { if (!ok) flagged++; return text; };
const h = createHash("sha256").update(name.toLowerCase()).digest();
const [recPda] = PublicKey.findProgramAddressSync([Buffer.from("arns_record"), h], ARNS);
const rec = await conn.getAccountInfo(recPda);
if (!rec) {
  const [ret] = PublicKey.findProgramAddressSync([Buffer.from("returned_name"), h], ARNS);
  const [res] = PublicKey.findProgramAddressSync([Buffer.from("reserved_name"), h], ARNS);
  const r1 = await conn.getAccountInfo(ret), r2 = await conn.getAccountInfo(res);
  console.log(`name "${name}": NO registry record`, r1 ? "(in the returned-name pool!)" : "", r2 ? "(RESERVED)" : "", !r1 && !r2 ? "— free to buy" : "");
  if (expectedOwner || expectedTxid) { console.log("\nthe name you expect to own has no record — exit 1"); process.exit(1); }
  process.exit(0);
}
const d = rec.data;
if (d.length < 116) { console.log(`registry record  : ${recPda.toBase58()}  ${d.length} bytes — too short to be a name's record  <<<<< CHECK`); console.log("\n1 line(s) marked <<<<< above — exit 1"); process.exit(1); }
const ant = new PublicKey(d.subarray(72, 104));
const purchase = d[104] === 1 ? "Permabuy" : "Lease";
// end_timestamp is a Borsh Option<i64>: 1 byte when None (permabuy), 9 bytes when Some (lease),
// so everything after it shifts by 8 for permabuys.
const hasEnd = d[113] === 1;
const end = hasEnd ? new Date(Number(d.readBigInt64LE(114)) * 1000).toISOString() : null;
const undernameLimit = d.readUInt16LE(hasEnd ? 122 : 114);
console.log(`registry record  : ${recPda.toBase58()}`);
console.log(`name             : ${name}  ${purchase}${end ? "  ends " + end : "  (never expires)"}  undername limit ${undernameLimit}`);
console.log(`ANT (Core asset) : ${ant.toBase58()}`);

const umi = createUmi(conn).use(mplCore());
if (!(await conn.getAccountInfo(ant))) {
  console.log(`asset            : the record names an asset this endpoint does not have (${ant.toBase58()})  <<<<< CHECK: ask a second endpoint — if it says the same, the name stands on nothing`);
  console.log("\n1 line(s) marked <<<<< above — exit 1");
  process.exit(1);
}
const asset = await fetchAssetV1(umi, publicKey(ant.toBase58()));
const j = JSON.parse(JSON.stringify(asset, (_, v) => typeof v === "bigint" ? v.toString() : v));
const [antAuthority] = PublicKey.findProgramAddressSync([Buffer.from("ant_authority"), ant.toBuffer()], ANT);
console.log(`asset owner      : ${j.owner}`, expectedOwner ? flag(j.owner === expectedOwner, j.owner === expectedOwner ? "== expected  OK" : "!= expected  <<<<< CHECK") : "");
const updater = j.updateAuthority?.address ?? null;
console.log(`update authority : ${JSON.stringify(j.updateAuthority)}`, flag(updater === j.owner || updater === antAuthority.toBase58(),
  updater === j.owner ? "== the asset's owner  OK" : updater === antAuthority.toBase58() ? "== the ANT program's own PDA  OK" : `!= the asset's owner (${j.owner})  <<<<< CHECK: another key holds Core's update authority over this asset`));
const plugins = Object.keys(j).filter(k => !["publicKey", "header", "key", "owner", "updateAuthority", "name", "uri", "seq", "pluginHeader"].includes(k));
console.log(`plugins          : ${plugins.join(", ") || "none"}`);
for (const p of plugins) if (p !== "attributes") { flagged++; console.log(`   !! plugin ${p}: ${JSON.stringify(j[p])}  <<<<< anything but attributes is unexpected (freeze/transfer delegates block or divert transfers)`); }
if (j.attributes) console.log(`   attributes     : ${j.attributes.attributeList.map(a => a.key + "=" + a.value).join(" | ")}`);

const [ctlPda] = PublicKey.findProgramAddressSync([Buffer.from("ant_controllers"), ant.toBuffer()], ANT);
const ctl = await conn.getAccountInfo(ctlPda);
if (ctl) {
  const n = ctl.data.readUInt32LE(40);
  const list = [];
  for (let i = 0; i < n && 44 + 32 * (i + 1) <= ctl.data.length; i++) list.push(new PublicKey(ctl.data.subarray(44 + 32 * i, 76 + 32 * i)).toBase58());
  const others = list.filter(c => c !== j.owner);
  console.log(`controllers      : ${flag(others.length === 0, n === 0 ? "none" : others.length === 0 ? `${list.join(", ")} — the asset's owner itself (the ANT program lists it at the mint; a transfer clears the list)` : others.join(", ") + "  <<<<< hot controllers can repoint without the multisig" + (others.length < list.length ? " (beside the owner itself)" : ""))}`);
} else console.log(`controllers      : ${flag(!expectedOwner, "(no AntControllers account — ANT not initialised by the program?)" + (expectedOwner ? "  <<<<< with --owner the controllers must be READ: an absent account does not show that there are none" : ""))}`);

const [cfgPda] = PublicKey.findProgramAddressSync([Buffer.from("ant_config"), ant.toBuffer()], ANT);
const cfg = await conn.getAccountInfo(cfgPda);
const lastKnownOwner = (d) => {
  let o = 8 + 32;                                                    // discriminator, mint
  const skipStr = () => { o += 4 + d.readUInt32LE(o); };
  skipStr(); skipStr(); skipStr(); skipStr();                        // name, ticker, logo, description
  const n = d.readUInt32LE(o); o += 4; for (let i = 0; i < n; i++) skipStr();   // keywords: Vec<String>
  return new PublicKey(d.subarray(o, o + 32));
};
if (cfg) {
  const lko = lastKnownOwner(cfg.data).toBase58();
  console.log(`last_known_owner : ${lko} (ant_config)`, flag(lko === j.owner, lko === j.owner ? "== asset owner  OK" : "!= asset owner  <<<<< the asset moved outside the ANT program; run 'reconcile' (anyone may)"));
} else console.log(`last_known_owner : ${flag(!expectedOwner, "(no ant_config account)" + (expectedOwner ? "  <<<<< with --owner, last_known_owner must be READ" : ""))}`);

const readRecord = async (under) => {
  const uh = createHash("sha256").update(under).digest();
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from("ant_record"), ant.toBuffer(), uh], ANT);
  const r = await conn.getAccountInfo(pda);
  if (!r) return { under, pda: pda.toBase58(), missing: true };
  let o = 8 + 32;
  const str = () => { const n = r.data.readUInt32LE(o); o += 4; const s = r.data.subarray(o, o + n).toString(); o += n; return s; };
  const u = str(); const target = str(); const proto = r.data[o]; o += 1; const ttl = r.data.readUInt32LE(o); o += 4;
  if (r.data[o] === 1) o += 4;
  o += 1;
  const recordOwner = r.data[o] === 1 && r.data.length >= o + 33 ? new PublicKey(r.data.subarray(o + 1, o + 33)).toBase58() : null;
  return { under: u, pda: pda.toBase58(), target, proto, ttl, recordOwner };
};
for (const under of ["@", ...unders]) {
  const r = await readRecord(under);
  if (r.missing) { console.log(`record "${under}"  : none`, under === "@" && expectedTxid ? flag(false, "<<<<< the @ record is gone — the name points nowhere") : ""); continue; }
  const protoName = r.proto === 0 ? "arweave" : r.proto === 1 ? "ipfs" : "proto " + r.proto;
  console.log(`record "${r.under}"${" ".repeat(Math.max(0, 6 - r.under.length))}: ${r.target}  (${protoName}, ttl ${r.ttl}s)`,
    under === "@" && expectedTxid ? flag(r.target === expectedTxid, r.target === expectedTxid ? "== recorded  OK" : "!= recorded  <<<<< CHECK") : "");
  if (r.recordOwner) console.log(`   record owner   : ${r.recordOwner}`, under === "@" ? flag(false, "<<<<< this key can set the record ALONE, without the owner (a repoint through the multisig sets it back to none)") : "(may set this undername alone)");
}
console.log("\nnow compare with two MAINNET gateways (programIds.arns must be 2yCUx5ed…):");
console.log(`  curl -s https://<gateway>/ar-io/info | grep -o '\"arns\":\"[^\"]*\"'`);
console.log(`  curl -s https://<gateway>/ar-io/resolver/${name}`);
if (flagged) { console.log(`\n${flagged} line(s) marked <<<<< above — exit 1`); process.exitCode = 1; }
