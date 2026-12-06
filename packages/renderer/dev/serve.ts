// Run: bun packages/renderer/dev/serve.ts   then open http://localhost:3111
// Bun.build leaves `new Worker(new URL("./render-worker.ts", import.meta.url))` as written, so the worker is a second
// entrypoint and is served at the path the page asks for.
const built = await Bun.build({
	entrypoints: [`${import.meta.dir}/main.ts`, `${import.meta.dir}/../src/worker/render-worker.ts`],
	target: "browser",
})
if (!built.success) {
	throw new AggregateError(built.logs, "dev build failed")
}
const scripts = new Map<string, string>()
for (const output of built.outputs) {
	const name = output.path.includes("render-worker") ? "/render-worker.ts" : "/main.js"
	scripts.set(name, await output.text())
}

Bun.serve({
	port: 3111,
	fetch(req) {
		const js = scripts.get(new URL(req.url).pathname)
		return js
			? new Response(js, { headers: { "content-type": "text/javascript" } })
			: new Response(Bun.file(`${import.meta.dir}/index.html`))
	},
})
console.log("http://localhost:3111")
