/** What the Service Worker may touch. Pure, so `bun test` can check it; `sw/sw.ts` only wires it to the events. */

/** Paths that must always reach the network: the session cookie, the player's data and the sockets. */
const networkOnly = ["/api", "/auth", "/ws"]

/** The only same-origin files worth keeping from a fetch: what the build and `public/` ship. */
const cacheable = ["/assets/", "/icons/", "/manifest.webmanifest"]

/** `shell` is a page load, answered with the app shell when offline. `asset` is a file the build made. `null` passes through. */
export type RouteKind = "shell" | "asset" | null

/** `ranged` is true for a request with a `Range` header: a partial answer is not a whole file to keep. */
export const route = (
	url: URL,
	method: string,
	origin: string,
	mode: string,
	ranged: boolean,
): RouteKind => {
	if (method !== "GET" || url.origin !== origin || ranged) {
		return null
	}
	const path = url.pathname
	if (
		path === "/sw.js" ||
		networkOnly.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
	) {
		return null
	}
	if (mode === "navigate") {
		return "shell"
	}
	return cacheable.some((prefix) => path.startsWith(prefix)) ? "asset" : null
}

/** A whole file, not an error and not the HTML the SPA fallback sends for a file that does not exist. */
export const worthKeeping = (status: number, contentType: string | null) =>
	status === 200 && !(contentType ?? "").toLowerCase().includes("text/html")

/** The cache name of one build. `__BUILD__` changes with every build, so a deploy never reuses the old cache. */
export const cacheName = (build: string) => `damdaman-${build}`

/** Caches this app made for another build. Caches of other apps on the origin are left alone. */
export const isStale = (name: string, current: string) =>
	name.startsWith("damdaman-") && name !== current

/** Every file the build emitted under `assets/` (the page's scripts and styles, the fonts, the render worker), as URLs. */
export const precacheUrls = (emitted: Iterable<string>): ReadonlyArray<string> =>
	Array.from(emitted)
		.filter((name) => name.startsWith("assets/"))
		.map((name) => `/${name}`)
