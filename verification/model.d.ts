// The compiled Bend models are built by `bun run verify`, so it is not there when tsc runs.
declare module "*/model.mjs" {
	const model: unknown
	export default model
}
declare module "*/rematch.mjs" {
	const model: unknown
	export default model
}
