# Upstream

- Source: https://github.com/dmmulroy/anti-slop
- Revision: commit `63dbb09f73438e550a6991dc6d778f979ffbf183`, copied from the `install-anti-slop` skill bundle that `skills-lock.json` records.
- Installed: `index.ts` with four rules, and `effect/index.ts` with the five Effect rules. `oxlint.config.ts` registers both.

## Local changes

- Only the rules `@cloudflare/oxlint-config` lacks are kept: `no-module-mocking`, `no-runtime-typeof`, `no-shape-in-symbol-names` and `no-unknown-parameters`. The other 14 generic rules run from the preset as `quality/*`, so their files and helpers are deleted. `require-readable-spacing` and its vendored eslint-stylistic code are deleted because oxfmt owns formatting.
- `plugins.ts` replaces the runtime imports of `@oxlint/plugins`, so the repo needs no extra package. The `import type` lines that still name that package are erased before Oxlint runs the files, which is why the folder is outside every tsconfig and the lint.
