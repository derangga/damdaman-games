#!/bin/sh
# Stop hook: format, then lint only the files changed since HEAD.
# A full `oxlint` run loads the whole project into the type-aware backend and takes about a minute.
# shortcut: a change to oxlint.config.ts or tools/oxlint is not re-linted across the repo, run `bun run lint` for that.
in=$(cat)
echo "$in" | grep -Eq '"stop_hook_active" *: *true' && exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 1

fail() {
	echo "$1" >&2
	exit 2
}

out=$(bun run format 2>&1) || fail "$out"

files=$( (git diff --name-only --diff-filter=d HEAD; git ls-files --others --exclude-standard) |
	grep -E '\.(ts|tsx|mts|js|mjs)$' | sort -u)
if [ -n "$files" ]; then
	out=$(echo "$files" | tr '\n' '\0' | xargs -0 bunx oxlint 2>&1) || fail "$out"
fi

out=$(bunx ast-grep scan 2>&1) || fail "$out"
out=$(bunx ast-grep test --skip-snapshot-tests 2>&1) || fail "$out"
out=$(sh scripts/comment-cap.sh check . 2>&1) || fail "$out"
