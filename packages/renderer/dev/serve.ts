// Run: bun packages/renderer/dev/serve.ts   then open http://localhost:3111
const built = await Bun.build({ entrypoints: [`${import.meta.dir}/main.ts`], target: "browser" })
if (!built.success) {
	throw new AggregateError(built.logs, "dev build failed")
}
const [output] = built.outputs
if (!output) {
	throw new Error("dev build produced no output")
}
const js = await output.text()

Bun.serve({
	port: 3111,
	fetch: (req) =>
		new URL(req.url).pathname === "/main.js"
			? new Response(js, { headers: { "content-type": "text/javascript" } })
			: new Response(Bun.file(`${import.meta.dir}/index.html`)),
})
console.log("http://localhost:3111")
