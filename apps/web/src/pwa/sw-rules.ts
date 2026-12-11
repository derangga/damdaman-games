/** The session, the player's data and the sockets must always reach the network. */
const networkOnly = ["/api", "/auth", "/ws"]

const cacheable = ["/assets/", "/icons/", "/manifest.webmanifest"]

export type RouteKind = "shell" | "asset" | null

/** A ranged request gets a partial answer, which must not be cached as the whole file. */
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

/** The SPA fallback answers a missing file with HTML, so HTML is never kept. */
export const worthKeeping = (status: number, contentType: string | null) =>
	status === 200 && !(contentType ?? "").toLowerCase().includes("text/html")

export const cacheName = (build: string) => `damdaman-${build}`

export const isStale = (name: string, current: string) =>
	name.startsWith("damdaman-") && name !== current

export const precacheUrls = (emitted: Iterable<string>): ReadonlyArray<string> =>
	Array.from(emitted)
		.filter((name) => name.startsWith("assets/"))
		.map((name) => `/${name}`)
