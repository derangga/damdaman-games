#!/bin/sh
# Shows that the proofs can still fail. Run from the repo root inside `nix develop`.
# 1. Scans the proof files for shortcuts the gate would not report (a deleted law, @unsafe, a hole, a foreign import).
# 2. Applies each mutants/<id>/mutant.patch to a copy of the current .bend files. The gate must print
#    SOME PROOFS FAIL and every line of mutants/<id>/EXPECT, or the mutant counts as accepted.
set -u
dir=verification
bad=0

hits=$(grep -nE '@unsafe|\?|import "' "$dir"/*.bend)
if [ -n "$hits" ]; then
	echo "scan: shortcut found in the proof files:"
	echo "$hits"
	bad=1
fi
laws=$(grep -c '^law ' "$dir/LAWS.bend")
defs=$(grep -c '^def Laws\.' "$dir/PROOF.bend")
if [ "$laws" -ne "$defs" ]; then
	echo "scan: LAWS.bend has $laws laws but PROOF.bend has $defs proofs"
	bad=1
fi
[ "$bad" -eq 0 ] && echo "scan: no shortcuts, $laws laws and $defs proofs"

for m in "$dir"/mutants/*/; do
	id=$(basename "$m")
	if grep -q '^+++ b/LAWS.bend' "$m/mutant.patch"; then
		echo "mutant $id: its patch changes LAWS.bend, which must stay the approved one"
		bad=1
		continue
	fi
	tmp=$(mktemp -d)
	cp "$dir"/*.bend "$tmp"/
	if ! patch -s -d "$tmp" -p1 < "$m/mutant.patch"; then
		echo "mutant $id: its patch no longer applies to the current files, regenerate it"
		bad=1
		rm -r "$tmp"
		continue
	fi
	out=$(bend "$tmp/PROOF.bend" 2>&1)
	rm -r "$tmp"
	if ! printf '%s\n' "$out" | grep -q 'SOME PROOFS FAIL'; then
		echo "mutant $id: ACCEPTED by the gate, the proofs have lost their ability to fail"
		bad=1
		continue
	fi
	missing=0
	while IFS= read -r want; do
		[ -z "$want" ] && continue
		printf '%s\n' "$out" | grep -qF "$want" || { echo "mutant $id: rejected, but not with \"$want\""; missing=1; }
	done < "$m/EXPECT"
	if [ "$missing" -eq 1 ]; then
		printf '%s\n' "$out" | head -20
		bad=1
	else
		echo "mutant $id: rejected as expected ($(head -1 "$m/EXPECT"))"
	fi
done
exit "$bad"
