import { paraglideVitePlugin } from "@inlang/paraglide-js"
import solid from "@solidjs/vite-plugin"
import { defineConfig } from "vite"
import type { Plugin } from "vite"
import { precacheUrls } from "./src/pwa/sw-rules"

// Under `alchemy dev`, Vite forwards these paths to the Worker. Same origin as in production.
const worker = "http://localhost:1337"

/** Writes the list of every emitted file under `/assets/` into `sw.js`, in place of `__PRECACHE__`. Inlined, so the worker needs no manifest file from the host. */
const precacheList = (): Plugin => ({
	name: "damdaman:precache-list",
	// After Vite's own plugins, so the fonts and the render worker are already in the bundle.
	enforce: "post",
	generateBundle(_options, bundle) {
		const worker = bundle["sw.js"]
		if (worker?.type === "chunk") {
			worker.code = worker.code.replace(
				"__PRECACHE__",
				JSON.stringify(precacheUrls(Object.keys(bundle))),
			)
		}
	},
})

export default defineConfig({
	plugins: [
		// The same options as the `paraglide` script in package.json, which compiles before typecheck, lint and test.
		paraglideVitePlugin({
			project: "./project.inlang",
			outdir: "./src/paraglide",
			strategy: ["localStorage", "preferredLanguage", "baseLocale"],
		}),
		solid(),
		precacheList(),
	],
	// The renderer's module worker imports other modules, so it bundles as ES.
	worker: { format: "es" },
	// The Service Worker names its cache after this, so each build starts a new cache and the old one is deleted.
	define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
	build: {
		// `tsc --build` also emits into `dist`, so the site gets its own folder. The Worker serves this one.
		outDir: "dist/client",
		rollupOptions: {
			// `sw.js` is a second entry beside index.html, so it is bundled with `sw-rules.ts` and gets `__BUILD__`.
			input: { main: "index.html", sw: "sw/sw.ts" },
			output: {
				// The worker must live at `/sw.js`, with no hash in its name, to control the whole origin.
				entryFileNames: (chunk) => (chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js"),
			},
		},
	},
	server: {
		proxy: {
			"/api": worker,
			"/auth": worker,
			"/ws": { target: worker, ws: true },
		},
	},
})
