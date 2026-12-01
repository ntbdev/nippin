// throwaway.mjs — the throwaway program of launch checklist section A.5 (the rehearsal
// that proves the multisig's devices on mainnet before the launch), read on the chain —
// and, with --close, the transaction that closes it again, as base58 for the Squads
// transaction builder. NEVER sends.
//
//   node ops/throwaway.mjs <PROGRAM_ID> [--rpc URL]                        # read-only: which build is deployed, the authority, what a close returns
//   node ops/throwaway.mjs <PROGRAM_ID> --close --to <ADDRESS> [--rpc URL] # the Close for the builder: the ProgramData's SOL go to <ADDRESS>
//   node ops/throwaway.mjs --close-buffer <BUFFER> --to <ADDRESS> [--rpc URL]   # the Close of a BUFFER for the builder: its SOL go to <ADDRESS>
//
// --close-buffer is for a buffer whose authority is vault 0: the buffer of an upgrade that was dropped. The deploy key cannot close such a buffer. A
// buffer is bytes waiting for an upgrade — closing one ends no program; it returns the rent, and an upgrade proposal that names the buffer can no
// longer be executed. The script prints what the buffer holds (length, sha256, and the line of docs/binaries.sha when the bytes are a recorded build)
// before the transaction; a program or a ProgramData account is refused here.
//
// The program is ops/throwaway/ (544 bytes, two builds: version 1, and version 2 with
// `--features v2`); docs/binaries.sha records both hashes. This script reads the
// deployed bytes and names the build — and it builds a Close for THESE TWO BINARIES AND
// NOTHING ELSE: a program whose bytes are not one of them is refused, whatever its
// address. Closing a program cannot be undone, and the address can never be deployed to
// again; pointed at the money program or the registry this script prints "NOT the
// throwaway" and stops.
//
// The Close is the upgradeable loader's instruction 5: ProgramData (writable), the
// recipient (writable), the upgrade authority (signer), the program (writable). It
// empties the ProgramData account into the recipient; the program's own 36-byte account
// keeps its rent and stays, unusable, for ever. It is simulated first,
// signatures not verified; when the authority holds no SOL (vault 0 may not), the
// recipient stands in as the fee payer FOR THE SIMULATION ONLY.
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bs58 from "bs58";
import { checkArgs } from "../scripts/args.mjs";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const USAGE = 'usage: node throwaway.mjs <PROGRAM_ID> [--close --to <ADDRESS> [--allow-new-recipient]] [--rpc URL]\n       node throwaway.mjs --close-buffer <BUFFER> --to <ADDRESS> [--allow-new-recipient] [--rpc URL]';
const args = process.argv.slice(2);
checkArgs(args, { usage: USAGE, values: { '--to': 1, '--rpc': 1, '--close-buffer': 1 }, flags: ['--close', '--allow-new-recipient'], positional: 1, code: 2 });
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const usage = (m) => { console.error(`${m}\n\n${USAGE}`); process.exit(2); };
const die = (m) => { console.error(`\nABORTED: ${m}`); process.exit(1); };
const rpcArg = opt("--rpc");
if (rpcArg !== undefined && !/^https?:\/\//.test(rpcArg)) usage(`--rpc needs a URL (http:// or https://) — got "${rpcArg}"`);
const rpc = rpcArg ?? "https://api.mainnet-beta.solana.com";
const toArg = opt("--to");
const bufferArg = opt("--close-buffer");
const c = args.indexOf("--close"), close = c >= 0; if (close) args.splice(c, 1);
const an = args.indexOf("--allow-new-recipient"), allowNew = an >= 0; if (allowNew) args.splice(an, 1);
if (allowNew && toArg === undefined) usage("--allow-new-recipient belongs to --to");
if (close && toArg === undefined) usage("--close needs --to <the address that receives the ProgramData's SOL>");
if (bufferArg !== undefined && toArg === undefined) usage("--close-buffer needs --to <the address that receives the buffer's SOL>");
if (!close && bufferArg === undefined && toArg !== undefined) usage("--to belongs to --close or --close-buffer");
const [progArg] = args;
if (bufferArg !== undefined && (progArg || close)) usage("give a program id (with or without --close) OR --close-buffer <BUFFER>, not both");
if (bufferArg === undefined && !progArg) usage("give the program id");
let program, to, buffer;
if (progArg) { try { program = new PublicKey(progArg); } catch { usage(`not an address: ${progArg}`); } }
if (bufferArg !== undefined) { try { buffer = new PublicKey(bufferArg); } catch { usage(`--close-buffer is not an address: ${bufferArg}`); } }
if (toArg !== undefined) { try { to = new PublicKey(toArg); } catch { usage(`--to is not an address: ${toArg}`); } }
if (buffer && to.equals(buffer)) usage("--to must be another account than the buffer");

// the two builds this script knows, from the tree's own record
const RECORD = fileURLToPath(new URL("../docs/binaries.sha", import.meta.url));
let recordText = "";
try { recordText = readFileSync(RECORD, "utf8"); } catch { /* said below */ }
const known = new Map([...recordText.matchAll(/^([0-9a-f]{64})  ~\/throwaway-v([12])\/deploy\/throwaway\.so\b/gm)].map(m => [m[1], Number(m[2])]));
if (!buffer && known.size !== 2) die(`docs/binaries.sha does not name the throwaway's two builds (~/throwaway-v1/deploy/throwaway.so and ~/throwaway-v2/…): this script cannot know the throwaway and reads or closes nothing`);

const noAnswer = (e) => {
  console.error(`\nthe RPC does not answer, or answered what cannot be read (${rpc}): ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160)}`);
  console.error("Nothing was built. Ask again, or another endpoint with --rpc <url>.");
  process.exit(1);
};
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, noAnswer);
const conn = new Connection(rpc, { commitment: "confirmed", fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) });
const genesis = await conn.getGenesisHash().catch(e => { console.error(`the RPC does not answer (${rpc}): ${String(e?.message ?? e).slice(0, 120)} — nothing was read; another endpoint with --rpc <url>`); process.exit(1); });
console.log(`rpc              : ${rpc}  ${genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ? "(mainnet)" : `(NOT mainnet: genesis ${genesis})`}`);

const SYSTEM_PROGRAM = new PublicKey("11111111111111111111111111111111");
const recipientLine = async () => {
  const r = await conn.getAccountInfo(to);
  if (!r) {
    if (!allowNew) die(`--to ${to.toBase58()}: no account at that address — and a mistyped address is exactly that. SOL sent there belongs to whoever holds its key. If it is a new wallet whose key you hold, say so with --allow-new-recipient. Nothing was built.`);
    return `${to.toBase58()}  no account yet (--allow-new-recipient: a wallet whose key you hold)`;
  }
  if (!r.owner.equals(SYSTEM_PROGRAM) || r.executable || r.data.length > 0) die(`--to ${to.toBase58()} is not a plain wallet account (owner ${r.owner.toBase58()}, ${r.data.length} bytes of data${r.executable ? ", executable" : ""}): the SOL would be locked there — the multisig ACCOUNT, for one, belongs to the Squads program and nothing moves lamports out of it. Give a wallet, or VAULT 0 of the multisig. Nothing was built.`);
  return `${to.toBase58()}  a plain wallet account (the System Program's, no data), holds ${r.lamports / 1e9} SOL`;
};

// 0. --close-buffer: a buffer account, and the loader's Close for it
if (buffer) {
  const b = await conn.getAccountInfo(buffer);
  if (!b) die(`no account at ${bufferArg} — closed already, or never written`);
  // a buffer: the loader's account with tag 1, then the authority (1 + 32 bytes), then the bytes — 37 bytes of header
  if (!b.owner.equals(LOADER) || b.data.length < 37 || b.data.readUInt32LE(0) !== 1) die(`${bufferArg} is not a buffer (owner ${b.owner.toBase58()}, ${b.data.length} bytes${b.owner.equals(LOADER) && b.data.length >= 4 ? `, the loader's account kind ${b.data.readUInt32LE(0)}: ${b.data.readUInt32LE(0) === 2 ? "a PROGRAM" : b.data.readUInt32LE(0) === 3 ? "a ProgramData" : "not initialised"}` : ""}) — this mode closes buffers and nothing else`);
  const bufAuthority = b.data[4] === 1 ? new PublicKey(b.data.subarray(5, 37)) : null;
  const held = b.data.subarray(37), heldSha = createHash("sha256").update(held).digest("hex");
  const recorded = recordText.match(new RegExp(`^${heldSha}  (\\S+)`, "m"))?.[1] ?? null;
  console.log(`buffer           : ${buffer.toBase58()}  ${b.lamports / 1e9} SOL (what a close returns)`);
  console.log(`buffer authority : ${bufAuthority ? bufAuthority.toBase58() : "NONE"}`);
  console.log(`it holds         : ${held.length} bytes, sha256 ${heldSha}${recorded ? ` — the line of docs/binaries.sha for ${recorded}` : " (no line of docs/binaries.sha: compare it with the hash you recorded for this buffer)"}`);
  if (!bufAuthority) die("the buffer has no authority: nothing can close it");
  const buildClose = (feePayer, blockhash) => {
    const tx = new Transaction();
    tx.add(new TransactionInstruction({
      programId: LOADER,
      keys: [
        { pubkey: buffer, isSigner: false, isWritable: true },
        { pubkey: to, isSigner: false, isWritable: true },
        { pubkey: bufAuthority, isSigner: true, isWritable: false },
      ],
      data: Buffer.from([5, 0, 0, 0]),   // UpgradeableLoaderInstruction::Close — for a buffer: the buffer, the recipient, its authority
    }));
    tx.feePayer = feePayer; tx.recentBlockhash = blockhash;
    return tx;
  };
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  console.log(`recipient        : ${await recipientLine()}`);
  let simPayer = bufAuthority, standIn = "";
  if (await conn.getBalance(bufAuthority) === 0) {
    if (await conn.getBalance(to) === 0) die("neither the authority nor the recipient holds SOL: the transaction cannot be simulated on this endpoint — nothing was built");
    simPayer = to;
    standIn = `  (the authority holds no SOL: fee payer FOR THE SIMULATION ONLY = the recipient; the import below has the authority)`;
  }
  const sim = await conn.simulateTransaction(buildClose(simPayer, blockhash), undefined, false).catch((e) => ({ value: { err: String(e.message), logs: [] } }));
  console.log(`\nsimulation       : ${sim.value.err ? "FAILED " + JSON.stringify(sim.value.err) : "clean"}  ${sim.value.unitsConsumed ?? "?"} CU${standIn}`);
  for (const l of (sim.value.logs ?? []).slice(-4)) console.log(`                   ${l}`);
  if (sim.value.err) die("the transaction does not simulate clean — nothing to import.");
  const bytes = buildClose(bufAuthority, blockhash).serialize({ requireAllSignatures: false, verifySignatures: false });
  console.log(`\nIMPORT THIS in the Squads transaction builder (base58, ${bytes.length} bytes; the builder decodes it — compare the buffer, the recipient and the authority, 44 characters each):\n`);
  console.log(bs58.encode(bytes));
  console.log(`\nWhat it does: closes the buffer ${buffer.toBase58()} (${held.length} bytes, sha256 ${heldSha.slice(0, 16)}…): its ${b.lamports / 1e9} SOL go to ${to.toBase58()}. Signer = ${bufAuthority.toBase58()}. No program ends with it; an upgrade proposal that names this buffer can no longer be executed. Nothing was sent.`);
  process.exit(0);
}

// 1. the program and its ProgramData
const info = await conn.getAccountInfo(program);
if (!info) die(`no account at ${progArg} — never deployed there, or closed`);
if (!info.owner.equals(LOADER) || info.data.length !== 36 || info.data.readUInt32LE(0) !== 2) die(`${progArg} is not an upgradeable program (owner ${info.owner.toBase58()}, ${info.data.length} bytes)`);
const programData = new PublicKey(info.data.subarray(4, 36));
const [derived] = PublicKey.findProgramAddressSync([program.toBuffer()], LOADER);
if (!programData.equals(derived)) die(`the program names a ProgramData (${programData.toBase58()}) that is not its own (${derived.toBase58()})`);
const pd = await conn.getAccountInfo(programData);
console.log(`program          : ${program.toBase58()}  ${info.lamports / 1e9} SOL (stays with the account for ever)`);
if (!pd || !pd.owner.equals(LOADER) || pd.data.length < 45 || pd.data.readUInt32LE(0) !== 3) die(`the ProgramData ${programData.toBase58()} is gone — the program is CLOSED already (nothing to do)`);
const slot = pd.data.readBigUInt64LE(4);
const authority = pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)) : null;
console.log(`programData      : ${programData.toBase58()}  last deploy slot ${slot}, ${pd.data.length} bytes, ${pd.lamports / 1e9} SOL (what a close returns)`);
console.log(`upgrade authority: ${authority ? authority.toBase58() : "NONE (immutable)"}`);

// 2. the deployed bytes against the record. A ProgramData can be longer than the binary (zeros behind it), and the binary
//    itself ends in zero bytes: every length from the last non-zero byte on is tried, the rest must be zeros.
const body = pd.data.subarray(45);
let end = body.length; while (end > 0 && body[end - 1] === 0) end--;
let version = null, length = end;
for (let n = end; n <= Math.min(body.length, end + 64) && version === null; n++) {
  const v = known.get(createHash("sha256").update(body.subarray(0, n)).digest("hex"));
  if (v) { version = v; length = n; }
}
const shown = createHash("sha256").update(body.subarray(0, length)).digest("hex");
if (version === null) {
  console.log(`binary           : ${end.toLocaleString("en-US")} bytes to its last non-zero byte, sha256 ${shown} — NOT the throwaway`);
  die(`NOT the throwaway: the bytes deployed at ${progArg} are neither of the two builds docs/binaries.sha records. This script reads and closes nothing else.`);
}
console.log(`binary           : ${length} bytes, sha256 ${shown} — the throwaway, version ${version}`);
if (!close) process.exit(0);

// 3. the Close
if (!authority) die("the program has no upgrade authority (immutable): nothing can close it");
if (to.equals(programData) || to.equals(program)) usage("--to must be another account than the program and its ProgramData");
const build = (feePayer, blockhash) => {
  const tx = new Transaction();
  tx.add(new TransactionInstruction({
    programId: LOADER,
    keys: [
      { pubkey: programData, isSigner: false, isWritable: true },
      { pubkey: to, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: program, isSigner: false, isWritable: true },
    ],
    data: Buffer.from([5, 0, 0, 0]),   // UpgradeableLoaderInstruction::Close
  }));
  tx.feePayer = feePayer; tx.recentBlockhash = blockhash;
  return tx;
};
const { blockhash } = await conn.getLatestBlockhash("confirmed");
const tx = build(authority, blockhash);
console.log(`recipient        : ${await recipientLine()}`);

// 4. simulated, signatures not verified; a fee payer that holds nothing cannot be simulated with
let simPayer = authority, standIn = "";
if (await conn.getBalance(authority) === 0) {
  if (await conn.getBalance(to) === 0) die("neither the authority nor the recipient holds SOL: the transaction cannot be simulated on this endpoint — nothing was built");
  simPayer = to;
  standIn = `  (the authority holds no SOL: fee payer FOR THE SIMULATION ONLY = the recipient; the import below has the authority)`;
}
const sim = await conn.simulateTransaction(build(simPayer, blockhash), undefined, false).catch((e) => ({ value: { err: String(e.message), logs: [] } }));
const err = sim.value.err;
console.log(`\nsimulation       : ${err ? "FAILED " + JSON.stringify(err) : "clean"}  ${sim.value.unitsConsumed ?? "?"} CU${standIn}`);
for (const l of (sim.value.logs ?? []).slice(-4)) console.log(`                   ${l}`);
if (err) die("the transaction does not simulate clean — nothing to import. (In the slot of a deploy or an upgrade the loader refuses a close: wait a slot.)");

// 5. the import for the Squads transaction builder
const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
console.log(`\nIMPORT THIS in the Squads transaction builder (base58, ${bytes.length} bytes; the builder decodes it — compare the program, the recipient and the authority, 44 characters each):\n`);
console.log(bs58.encode(bytes));
console.log(`\nWhat it does: closes the throwaway program ${program.toBase58()} (version ${version}) for ever: its ProgramData's ${pd.lamports / 1e9} SOL go to ${to.toBase58()}; the program's own account (${info.lamports / 1e9} SOL) stays, unusable. Signer = ${authority.toBase58()}. Nothing was sent.`);
