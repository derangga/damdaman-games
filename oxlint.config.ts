import cloudflare from "@cloudflare/oxlint-config"
import { defineConfig } from "oxlint"

export default defineConfig({
	extends: [cloudflare],
	env: cloudflare.env,
	categories: { correctness: "error" },
	ignorePatterns: [
		...cloudflare.ignorePatterns,
		"**/dist/**",
		"apps/web/src/paraglide/**",
		"docs/**/*.dc.html",
		"docs/**/canvas.json",
		"verification/spike/model.mjs",
		"verification/build",
		".agents/**",
		".claude/**",
		".alchemy/**",
		"tools/oxlint/anti-slop/**",
	],
	jsPlugins: [
		{ name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
		{ name: "anti-slop-effect", specifier: "./tools/oxlint/anti-slop/effect/index.ts" },
	],
	rules: {
		// The web app is Solid. The preset's React rules read `class`, `for`, refs and Solid's effects as React mistakes.
		...Object.fromEntries(
			Object.keys(cloudflare.rules ?? {})
				.filter((rule) => rule.startsWith("react/"))
				.map((rule) => [rule, "off"]),
		),
		// The anti-slop rules the preset leaves out. The rest of anti-slop runs as `quality/*`.
		"anti-slop/no-module-mocking": "error",
		"anti-slop/no-runtime-typeof": "error",
		"anti-slop/no-shape-in-symbol-names": "error",
		"anti-slop/no-unknown-parameters": "error",
		"anti-slop-effect/no-manual-effect-error-tag": "error",
		"anti-slop-effect/no-manual-tag-comparison": "error",
		"anti-slop-effect/no-manual-tagged-construction": "error",
		"anti-slop-effect/no-service-constructor-imports": "error",
		"anti-slop-effect/prefer-effect-match": "error",
		// One ternary level at most, and every `if` body in braces. code-conventions.md says how to rewrite a chain.
		"no-nested-ternary": "error",
		curly: "error",
		// Effect and Alchemy modules are designed for `import * as Effect from "effect/Effect"`.
		"import/no-namespace": "off",
		// role="img" labels drawings built from divs, SVG and canvas, which cannot be an <img>.
		// role="status" marks live notices, and <output> is for the result of a form calculation.
		"jsx-a11y/prefer-tag-over-role": "off",
	},
	overrides: [
		{
			// The rule looks for `htmlFor`. Solid writes the attribute as `for`, so every labelled control would fail it.
			files: ["apps/web/src/**/*.tsx"],
			rules: { "jsx-a11y/label-has-associated-control": "off" },
		},
		{
			// Vendored ZzFX, kept close to upstream so it can be diffed against a new release.
			files: ["apps/web/src/audio/zzfx.ts"],
			rules: { "no-nested-ternary": "off" },
		},
		{
			// Tests build branded ids, storage rows and fakes from literals, and keep small helpers beside the case
			// that uses them. A cast there states what the fixture is rather than hiding a type gap.
			files: ["**/test/**", "verification/**"],
			rules: {
				"quality/no-chained-type-assertions": "off",
				"quality/no-known-value-widening": "off",
				"quality/no-unknown-returns": "off",
				"quality/no-unsafe-dictionary-type": "off",
				"typescript/no-non-null-assertion": "off",
				"typescript/no-unsafe-type-assertion": "off",
				"unicorn/consistent-function-scoping": "off",
			},
		},
		{
			// A manual preview tool outside every tsconfig, so type-aware rules see no types. It logs picks on purpose.
			files: ["packages/renderer/dev/**"],
			rules: {
				"no-console": "off",
				"typescript/no-unsafe-argument": "off",
				"typescript/no-unsafe-assignment": "off",
				"typescript/no-unsafe-call": "off",
				"typescript/no-unsafe-member-access": "off",
			},
		},
		{
			// These scripts drive the untyped JS that Bend compiles, and print their verdict to the console.
			files: ["verification/**"],
			rules: {
				"no-console": "off",
				"typescript/no-explicit-any": "off",
				"typescript/no-unsafe-argument": "off",
				"typescript/no-unsafe-assignment": "off",
				"typescript/no-unsafe-member-access": "off",
				"typescript/no-unsafe-return": "off",
				"typescript/restrict-template-expressions": "off",
			},
		},
	],
})
