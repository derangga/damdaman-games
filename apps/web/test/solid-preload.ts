import { transform } from "@solidjs/compiler"
import { plugin } from "bun"

// Bun compiles JSX the React way. The web app's components are Solid, so the tests compile them with Solid's own
// compiler, in SSR mode, and render them to strings with `renderToString` from `@solidjs/web`.
plugin({
	name: "solid-ssr",
	setup(build) {
		build.onLoad({ filter: /apps\/web\/src\/.*\.tsx$/ }, async ({ path }) => {
			const source = await Bun.file(path).text()
			const { code } = transform(source, { filename: path, generate: "ssr", hydratable: false })
			// The compiler turns JSX into calls and leaves the TypeScript, which Bun strips.
			return { contents: code, loader: "ts" }
		})
	},
})
