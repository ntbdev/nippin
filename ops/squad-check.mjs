// squad-check.mjs — read-only. Decodes a Squads v4 multisig account, derives
// its vaults and (optionally) checks that a program's upgrade authority is
// vault 0 and that its bytes are the recorded ones. No key, no transaction.
//
//   node squad-check.mjs <MULTISIG_ACCOUNT> [PROGRAM_ID …] [--sha256 <hash>[,<hash>…]] [--rpc URL]
//
// Expected for NIPPIN: threshold 2, members 3 (all with mask 7 = propose+vote+execute),
// timeLock 0, configAuthority = 11111111111111111111111111111111 (autonomous),
// rentCollector = vault 0 (so proposal rent comes back), and ProgramData.authority ==
// vault 0.
//
// --sha256 takes the RECORDED hash of each program's .so file (the sha256 of the file, as
// docs/binaries.sha carries it), several separated by commas. Each program given must then
// BE one of those files: its bytes in the ProgramData account, at whatever length — a
// ProgramData is as long as the binary or longer, zeros behind it (room left at the deploy,
// or an `extend`, which anyone may pay for). The deploy slot is printed as a hint only: an
// extend moves it and changes nothing of the program.
//
// Read and NOT judged unless told what to expect: the proposal count (--proposals <n>), the
// members' keys (--members <a,b,c>), the time lock (--time-lock <seconds>).
//
// The exit code: 0 — every line is as expected; 1 — a line differs (`<<<<< CHECK`);
// 3 — nothing differs, but something could NOT be read (`<<<<< NOT READ`, or the endpoint
// did not answer at all): that is no deviation and no confirmation — ask again, or
// another endpoint; 2 — the command line.
import * as multisig from "@sqds/multisig";
import { Connection, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";

import { checkArgs } from "../scripts/args.mjs";
const args = process.argv.slice(2);
checkArgs(args, { usage: 'usage: node squad-check.mjs <MULTISIG_ACCOUNT> [PROGRAM_ID …] [--sha256 <hash>[,<hash>…]] [--proposals <n>] [--members <a,b,c>] [--time-lock <seconds>] [--rpc URL]', values: { '--rpc': 1, '--sha256': 1, '--proposals': 1, '--members': 1, '--time-lock': 1 }, positional: Infinity, code: 2 });
if (args.some(a => a.startsWith("--rpc="))) { console.error(`write --rpc <url> with a space — "${args.find(a => a.startsWith("--rpc="))}" is read as a word, not as the endpoint`); process.exit(2); }
const rpcIdx = args.indexOf("--rpc");
const rpc = rpcIdx >= 0 ? args.splice(rpcIdx, 2)[1] : "https://api.mainnet-beta.solana.com";
if (rpcIdx >= 0 && !/^https?:\/\//.test(rpc ?? "")) { console.error(`--rpc needs a URL (http:// or https://) — got "${rpc ?? "(nothing)"}"`); process.exit(2); }
const shaIdx = args.indexOf("--sha256");
const recorded = shaIdx >= 0 ? args.splice(shaIdx, 2)[1].split(",").map(s => s.trim()).filter(Boolean) : null;
if (recorded && (recorded.length === 0 || recorded.some(h => !/^[0-9a-f]{64}$/.test(h)))) { console.error(`--sha256 takes the recorded sha256 of each program's .so — 64 lower-case hex characters, several separated by commas; got "${recorded.find(h => !/^[0-9a-f]{64}$/.test(h)) ?? ""}"`); process.exit(2); }
const take = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const wantProposals = take("--proposals"), wantMembers = take("--members"), wantLock = take("--time-lock");
for (const [flagName, value] of [["--proposals", wantProposals], ["--time-lock", wantLock]]) {
  if (value !== undefined && !/^\d+$/.test(value)) { console.error(`${flagName} takes a whole number — got "${value}"`); process.exit(2); }
}
const expectedMembers = wantMembers === undefined ? null : wantMembers.split(",").map(x => x.trim()).filter(Boolean);
if (expectedMembers) {
  if (expectedMembers.length === 0) { console.error("--members takes the members' addresses, separated by commas"); process.exit(2); }
  for (const k of expectedMembers) { try { new PublicKey(k); } catch { console.error(`--members: not an address: ${k}`); process.exit(2); } }
}
const [msArg, ...programArgs] = args;
if (!msArg) { console.error("usage: node squad-check.mjs <MULTISIG_ACCOUNT> [PROGRAM_ID …] [--sha256 <hash>[,<hash>…]] [--proposals <n>] [--members <a,b,c>] [--time-lock <seconds>] [--rpc URL]"); process.exit(2); }
if (recorded && programArgs.length === 0) { console.error("--sha256 compares the bytes of the programs given — give the program ids after the multisig account"); process.exit(2); }
let msPda;
try { msPda = new PublicKey(msArg); } catch { console.error(`not an address: ${msArg} — give the multisig ACCOUNT (44 characters)`); process.exit(2); }

const conn = new Connection(rpc, { commitment: "confirmed", fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) });
const noAnswer = (e) => {
  console.error(`\nthe RPC does not answer, or answered what cannot be read (${rpc}): ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160)}`);
  console.error("NOTHING was judged from here on — this is not a deviation of the multisig, and not a confirmation. Ask again, or another endpoint with --rpc <url>. (exit 3)");
  process.exit(3);
};
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, noAnswer);
const genesis = await conn.getGenesisHash().catch(noAnswer);
console.log(`rpc              : ${rpc}  ${genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ? "(mainnet)" : `(NOT mainnet: genesis ${genesis})`}`);
const info = await conn.getAccountInfo(msPda);
if (!info) { console.error("no account at", msArg); process.exit(1); }
if (!info.owner.equals(multisig.PROGRAM_ID)) { console.error("NOT a Squads v4 account: owner is", info.owner.toBase58()); process.exit(1); }
if (!Buffer.from(info.data.subarray(0, 8)).equals(Buffer.from(multisig.accounts.multisigDiscriminator))) {
  console.error(`NOT a multisig account: ${msArg} belongs to the Squads v4 program but is another kind of account (a proposal, a transaction, a spending limit, the program's own config) — give the multisig ACCOUNT`);
  process.exit(1);
}
const [ms] = multisig.accounts.Multisig.fromAccountInfo(info);
// every line that is not what the header above expects is marked and counts for the exit code: the config authority, the
// threshold and the voters, the rent collector, each member's rights, a spending limit
let marked = 0;
const chk = (bad) => { if (!bad) return ""; marked++; return "  <<<<< CHECK"; };
let unread = 0;
const notRead = () => { unread++; return "  <<<<< NOT READ"; };
const why = (e) => e?.name === "TimeoutError" || e?.name === "AbortError" || /timed? ?out|aborted/i.test(String(e?.message ?? e)) ? "the endpoint did not answer within 20 s" : null;
const [vault0] = multisig.getVaultPda({ multisigPda: msPda, index: 0 });
const perms = (m) => [(m & 1) && "propose", (m & 2) && "vote", (m & 4) && "execute"].filter(Boolean).join("+") || "none";
console.log("multisig account :", msPda.toBase58(), "(this is NOT the address to use as authority)");
console.log("createKey        :", ms.createKey.toBase58());
console.log("configAuthority  :", ms.configAuthority.toBase58(), ms.configAuthority.equals(PublicKey.default) ? "(autonomous — good)" : "(CONTROLLED by an outside key)" + chk(true));
const voters = ms.members.filter(m => m.permissions.mask & 2).length;
console.log("threshold        :", ms.threshold, "of", voters, "voters" + chk(ms.threshold !== 2 || voters !== 3));
// 0 at the launch, 48 hours later (checklist section C); judged when --time-lock says what to expect
console.log("timeLock (s)     :", ms.timeLock, wantLock === undefined ? "" : Number(wantLock) === ms.timeLock ? "== expected  OK" : `!= expected ${wantLock}` + chk(true));
console.log("transactionIndex :", ms.transactionIndex.toString(), "(proposals created so far)", wantProposals === undefined ? "" : wantProposals === ms.transactionIndex.toString() ? "== expected  OK" : `!= expected ${wantProposals}` + chk(true) + " — a proposal none of you created?");
console.log("staleTxIndex     :", ms.staleTransactionIndex.toString());
console.log("rentCollector    :", (ms.rentCollector ? ms.rentCollector.toBase58() : "none (proposal rent is not reclaimable)") + (ms.rentCollector?.equals(vault0) ? " == vault 0" : chk(true)));
for (const m of ms.members) console.log("member           :", m.key.toBase58(), perms(m.permissions.mask) + chk(m.permissions.mask !== 7),
  !expectedMembers ? "" : expectedMembers.includes(m.key.toBase58()) ? "== expected  OK" : "NOT one of the expected members" + chk(true));
for (const k of expectedMembers ?? []) if (!ms.members.some(m => m.key.toBase58() === k)) console.log("member           :", k, "EXPECTED and not a member" + chk(true));
if (wantProposals === undefined || !expectedMembers || wantLock === undefined) console.log("                   (read, not judged: " + [wantProposals === undefined && "the proposal count (--proposals <n>)", !expectedMembers && "the members' keys (--members <a,b,c>)", wantLock === undefined && "the time lock (--time-lock <seconds>)"].filter(Boolean).join(", ") + " — given, they count for the exit code)");
for (const i of [0, 1, 2]) {
  const [v] = multisig.getVaultPda({ multisigPda: msPda, index: i });
  const bal = await conn.getBalance(v);
  console.log(`vault ${i}          :`, v.toBase58(), `${bal / 1e9} SOL`, i === 0 ? "<== THE UPGRADE AUTHORITY / ANT OWNER" : "");
}
// spending limits for this multisig (any = a single key can move funds without the threshold)
const limits = await conn.getProgramAccounts(multisig.PROGRAM_ID, {
  dataSlice: { offset: 0, length: 0 },
  filters: [{ memcmp: { offset: 8, bytes: msPda.toBase58() } }, { memcmp: { offset: 0, bytes: "2odkUytTTsV" } }],
}).catch((e) => ({ failed: why(e) ?? `this endpoint refuses getProgramAccounts (${String(e?.message ?? e).replace(/\s+/g, " ").replace(/^failed to get accounts owned by program \S+ ?/, "").slice(0, 90)})` }));
console.log("spending limits  :", limits.failed ? `NOT READ — ${limits.failed}: whether a single key can move funds without the threshold is open until an endpoint answers this` + notRead() : limits.length === 0 ? "none (good)" : `${limits.length} FOUND` + chk(true));

for (const programArg of programArgs) {
  let pid;
  try { pid = new PublicKey(programArg); } catch { console.log("program          :", programArg, "is not an address  <<<<< CHECK"); process.exitCode = 1; continue; }
  const p = await conn.getParsedAccountInfo(pid);
  const pd = p.value?.data?.parsed?.info?.programData;
  if (!pd) { console.log("program          :", programArg, "is not an upgradeable program (or not found)"); process.exitCode = 1; }
  else {
    const d = await conn.getParsedAccountInfo(new PublicKey(pd));
    if (!d.value) { console.log("programData      :", pd, "NO ACCOUNT — the program is CLOSED (its address can never be deployed to again), or this endpoint does not have the account: ask a second one" + chk(true)); continue; }
    const auth = d.value?.data?.parsed?.info?.authority ?? null;
    const slot = d.value?.data?.parsed?.info?.slot;
    const [v0] = multisig.getVaultPda({ multisigPda: msPda, index: 0 });
    console.log("programData      :", pd, "last deploy slot", slot, "(a hint: anyone's `extend` moves it), len", d.value?.data?.space);
    const ok = auth === v0.toBase58();
    console.log("upgrade authority:", auth ?? "NONE (immutable)", ok ? "== vault 0  OK" : "!= vault 0  <<<<< CHECK");
    if (!ok) process.exitCode = 1;
    const raw = await conn.getAccountInfo(new PublicKey(pd)).catch((e) => ({ failed: why(e) ?? String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 70) }));
    if (!raw || raw.failed || raw.data.length < 45) { console.log("program bytes    :", `NOT READ — ${raw?.failed ?? "the endpoint returned no ProgramData account"}` + notRead()); continue; }
    const body = raw.data.subarray(45);
    let last = body.length; while (last > 0 && body[last - 1] === 0) last--;
    const n = (x) => x.toLocaleString("en-US");
    const all = createHash("sha256").update(body).digest("hex");
    let match = null;
    if (recorded) {
      const running = createHash("sha256").update(body.subarray(0, last));
      for (let len = last; len <= body.length && match === null; len++) {
        const h = running.copy().digest("hex");
        if (recorded.includes(h)) match = { h, len };
        else if (len < body.length) running.update(body.subarray(len, len + 1));
      }
    }
    if (!recorded) console.log("program bytes    :", `${n(body.length)} bytes behind the 45-byte header, the last non-zero one at ${n(last)}; sha256 of all ${n(body.length)}: ${all}  (not judged: give --sha256 <the recorded hash> and the bytes are compared at every length)`);
    else if (match) console.log("program bytes    :", `sha256 ${match.h} over the first ${n(match.len)} bytes == recorded  OK` + (body.length > match.len ? `  (${n(body.length - match.len)} zero bytes behind them in the account: room left at the deploy, or an extend — the program is the recorded one)` : ""));
    else console.log("program bytes    :", `${n(body.length)} bytes, the last non-zero one at ${n(last)}; sha256 of all: ${all} — at NO length the sha256 of a recorded file (other bytes than the recorded program: incident playbook C)` + chk(true));
  }
}
if (marked) process.exitCode = 1;
if (process.exitCode !== 1 && unread) { console.log(`\n${unread} line(s) NOT READ — everything that was read is as expected, but not everything was read: exit 3 (ask again, or another endpoint with --rpc <url>)`); process.exitCode = 3; }
else if (unread) console.log(`\n${unread} line(s) NOT READ beside the line(s) marked CHECK — exit 1`);
