#!/bin/bash
# The distribution zip and its SHA256SUMS — how both are made (launch checklist, step 0).
#
#   bash scripts/make-zip.sh <work-folder> <name>.zip
#
# Reads the project (the folder above this script's folder) and writes under <work-folder> only, which must lie
# OUTSIDE the project. Run it after a green `npm test`: the secret scan is the gate's, not this script's.
#
# WHAT GOES IN: every regular file of the tree, under one folder `nippin/`, plus `nippin/SHA256SUMS`.
# WHAT STAYS OUT, by name:
#   - packages and build output: node_modules, ops/node_modules, .next, out, burn-program/target,
#     rehearsal/attack-wrapper/target, ops/throwaway/target, tsconfig.tsbuildinfo
#   - what a rehearsal or a launch leaves behind: rehearsal/ledger, rehearsal/keys, rehearsal/state.json; in ANY folder a
#     configs-created.*.json (it names the RPC that was used) and a test-ledger folder (the test validator's default)
#   - the build machine's own files: .env, .env.local, every *-keypair.json, a .git folder
#   - litter: .DS_Store, Thumbs.db, __MACOSX, *.zip, *.tgz, *.orig, *.swp, *.log, an old SHA256SUMS
# IT STOPS, with nothing written, on: a symbolic link; a hidden file other than .gitignore and .env.local.example;
# a name with a byte outside printable ASCII; two names that differ only in case; a .json file that is nothing but an
# array of 64 numbers — a keypair, whatever it is called (the gate's scan reads every file for one; this is the zip's own look).
#
# SHA256SUMS: one line per file, `<sha256>  ./<path>`, in byte order, the file itself not listed. In the unpacked
# folder `shasum -a 256 -c SHA256SUMS` then prints one OK per line; the zip holds one entry more than that.
#
# THE SAME TREE GIVES THE SAME ZIP: the entries in byte order, one timestamp for every entry, no uid/gid and no
# second timestamp (-X), no folder entries (-D), modes 644 (755 where the tree says executable). Measured on Linux
# with Info-ZIP 3.0: two runs, one hash. Another machine's zip program may pack other bytes — the file list and
# SHA256SUMS are the same everywhere.
set -euo pipefail
export LC_ALL=C TZ=UTC
[ $# -eq 2 ] || { echo "usage: bash scripts/make-zip.sh <work-folder> <name>.zip"; exit 2; }
SRC=$(cd "$(dirname "$0")/.." && pwd -P)
NAME=$2
case "$NAME" in */*|'') echo "the zip's name is a file name, not a path: $NAME"; exit 2;; *.zip) ;; *) echo "the zip's name must end in .zip: $NAME"; exit 2;; esac
# the work folder, checked BEFORE it is created: its nearest existing parent must not be inside the project
W=$1; case "$W" in /*) ;; *) W="$PWD/$W";; esac
A=$W; while [ ! -d "$A" ]; do A=$(dirname "$A"); done; A=$(cd "$A" && pwd -P)
case "$A/" in "$SRC"/*) echo "the work folder is inside the project ($W): choose one outside it"; exit 2;; esac
mkdir -p "$W"; WORK=$(cd "$W" && pwd -P)
case "$WORK/" in "$SRC"/*) echo "the work folder is inside the project ($WORK): choose one outside it"; exit 2;; esac
STAMP=202601010000.00                 # one instant (UTC) for every entry: no working hours in the zip
TOP=nippin                            # the one folder the zip unpacks to (the guide works in ~/nippin)
STAGE="$WORK/nippin-zip-stage"
if command -v shasum >/dev/null 2>&1; then SHACMD='shasum -a 256'; else SHACMD='sha256sum'; fi   # the same output either way
sha() { $SHACMD "$@"; }

# 1. the file list
cd "$SRC"
find . \
  \( -path ./node_modules -o -path ./ops/node_modules -o -path ./.next -o -path ./out \
     -o -path ./burn-program/target -o -path ./rehearsal/attack-wrapper/target -o -path ./ops/throwaway/target \
     -o -path ./rehearsal/ledger -o -path ./rehearsal/keys -o -name test-ledger -o -name .git -o -name __MACOSX \) -prune -o \
  -type f \
  ! -path ./tsconfig.tsbuildinfo ! -path ./SHA256SUMS ! -path ./rehearsal/state.json ! -name 'configs-created.*.json' \
  ! -name .env ! -name .env.local ! -name '*-keypair.json' \
  ! -name .DS_Store ! -name Thumbs.db ! -name '*.zip' ! -name '*.tgz' ! -name '*.orig' ! -name '*.swp' ! -name '*.log' \
  -print | sort > "$WORK/files.list"
echo "files in the list: $(wc -l < "$WORK/files.list" | tr -d ' ')"

# 2. the preflight
PRUNED='( -path ./node_modules -o -path ./ops/node_modules -o -path ./.next -o -path ./out -o -path ./burn-program/target -o -path ./rehearsal/attack-wrapper/target -o -path ./ops/throwaway/target -o -path ./rehearsal/ledger -o -path ./rehearsal/keys -o -name test-ledger -o -name .git )'
# shellcheck disable=SC2086
LINKS=$(find . $PRUNED -prune -o -type l -print)
HIDDEN=$(grep -E '/\.[^/]*(/|$)' "$WORK/files.list" | grep -v -x -e './.gitignore' -e './.env.local.example' || true)
NONASCII=$(grep -c '[^ -~]' "$WORK/files.list" || true)
CASE=$(tr 'A-Z' 'a-z' < "$WORK/files.list" | sort | uniq -d)
# a keypair file is a JSON array of 64 numbers and nothing else, whatever its name and wherever it lies
KEYS=$(while IFS= read -r f; do case "$f" in (*.json) if tr -d ' \t\r\n' < "$f" | grep -qE '^\[([0-9]{1,3},){63}[0-9]{1,3}\]$'; then echo "$f"; fi;; esac; done < "$WORK/files.list")
STOP=0
[ -z "$LINKS" ]      || { echo "STOP: symbolic link(s): $(echo "$LINKS" | tr '\n' ' ')"; STOP=1; }
[ -z "$HIDDEN" ]     || { echo "STOP: hidden file(s): $(echo "$HIDDEN" | tr '\n' ' ')"; STOP=1; }
[ "$NONASCII" = 0 ]  || { echo "STOP: $NONASCII name(s) with a byte outside printable ASCII"; STOP=1; }
[ -z "$CASE" ]       || { echo "STOP: names that differ only in case: $(echo "$CASE" | tr '\n' ' ')"; STOP=1; }
[ -z "$KEYS" ]       || { echo "STOP: a .json file that is an array of 64 numbers (a keypair under another name): $(echo "$KEYS" | tr '\n' ' ')"; STOP=1; }
[ "$STOP" = 0 ] || { rm -f "$WORK/files.list"; echo "nothing written."; exit 1; }
# shellcheck disable=SC2086
EMPTY=$(find . $PRUNED -prune -o -type d -empty -print | tr '\n' ' ')
[ -z "$EMPTY" ] || echo "note: empty folder(s), not in the zip (a zip of files carries none): $EMPTY"
LEFT=$(find . \( -path ./node_modules -o -path ./ops/node_modules -o -path ./.next -o -path ./out -o -path ./burn-program/target -o -path ./rehearsal/attack-wrapper/target -o -path ./ops/throwaway/target -o -name .git \) -prune -o \
  \( -name .env -o -name .env.local -o -name '*-keypair.json' -o -path ./rehearsal/state.json -o -name 'configs-created.*.json' -o -path ./rehearsal/keys -o -path ./rehearsal/ledger -o -name test-ledger \) -prune -print | tr '\n' ' ')
[ -z "$LEFT" ] || echo "note: present in the tree and left out by name: $LEFT"

# 3. the stage: the listed files only, modes 644 (755 where the tree says executable)
rm -rf "$STAGE"; mkdir -p "$STAGE/$TOP"
while IFS= read -r f; do
    mkdir -p "$STAGE/$TOP/$(dirname "$f")"
    cp "$f" "$STAGE/$TOP/$f"
    if [ -x "$f" ]; then chmod 755 "$STAGE/$TOP/$f"; else chmod 644 "$STAGE/$TOP/$f"; fi
done < "$WORK/files.list"
cd "$STAGE/$TOP"
find . -type d -exec chmod 755 {} +

# 4. SHA256SUMS: `<sha256>  ./<path>`, byte order, the file itself not in it
tr '\n' '\0' < "$WORK/files.list" | xargs -0 $SHACMD > SHA256SUMS
chmod 644 SHA256SUMS
[ "$(wc -l < SHA256SUMS | tr -d ' ')" = "$(wc -l < "$WORK/files.list" | tr -d ' ')" ] || { echo "STOP: SHA256SUMS does not have one line per file"; exit 1; }
find . -exec touch -t "$STAMP" {} +

# 5. the zip: the names from a list in byte order, no extra fields, no folder entries
cd "$STAGE"
touch -t "$STAMP" "$TOP"
find "$TOP" -type f | sort > "$WORK/zip.list"
rm -f "$WORK/$NAME"
zip -X -D -9 -q "$WORK/$NAME" -@ < "$WORK/zip.list"
ENTRIES=$(wc -l < "$WORK/zip.list" | tr -d ' ')
echo "SHA256SUMS     $(wc -l < "$TOP/SHA256SUMS" | tr -d ' ') lines   sha256 $(sha "$TOP/SHA256SUMS" | cut -d' ' -f1)"
echo "$NAME   $ENTRIES entries   $(wc -c < "$WORK/$NAME" | tr -d ' ') bytes   sha256 $(sha "$WORK/$NAME" | cut -d' ' -f1)"
cp "$TOP/SHA256SUMS" "$WORK/SHA256SUMS"
rm -rf "$STAGE" "$WORK/files.list" "$WORK/zip.list"
echo "written: $WORK/$NAME and $WORK/SHA256SUMS (a copy of the one inside the zip)."
echo "The message that delivers the zip names its sha256 and the line count of SHA256SUMS (checklist step 0)."
