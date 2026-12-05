// The compiled Bend model is built by `bun run verify`, so it is not there when tsc runs.
declare module "*/model.mjs" {
	const model: unknown
	export default model
}
