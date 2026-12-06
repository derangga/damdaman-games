import { cacheName, isStale, route, worthKeeping } from "../src/pwa/sw-rules"

/** Replaced by `vite.config.ts` with an id that is new for every build. */
declare const __BUILD__: string
/** Replaced by `vite.config.ts` with the URL of every file the build put under `/assets/`. */
declare const __PRECACHE__: ReadonlyArray<string>
declare const self: ServiceWorkerGlobalScope

const cache = cacheName(__BUILD__)

/**
 * The page, and every file of the build, so the app opens offline from the first launch: the fonts and the render
 * worker too, which the page only asks for later. The page must be cached or the install fails. The rest is
 * best effort: one missing file never stops the install, and the fetch handler caches it when it is first asked for.
 */
const precache = async () => {
	const store = await caches.open(cache)
	const page = await fetch("/", { cache: "reload" })
	if (!page.ok) {
		throw new Error(`the app shell answered ${page.status}`)
	}
	await store.put("/", page)
	await Promise.allSettled(
		["/manifest.webmanifest", ...__PRECACHE__].map((url) =>
			store.add(new Request(url, { cache: "reload" })),
		),
	)
}

// No `skipWaiting`: a new worker waits until the old tabs close, so a page never loses the files its build needs.
self.addEventListener("install", (event) => {
	event.waitUntil(precache())
})

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((names) =>
				Promise.all(
					names.filter((name) => isStale(name, cache)).map((name) => caches.delete(name)),
				),
			)
			// So the first visit is covered offline without a reload.
			.then(() => self.clients.claim()),
	)
})

/** A page load goes to the network, so a deploy shows at once. Offline, every page is the cached shell: the client router draws the screen. */
const shell = async (request: Request) => {
	try {
		return await fetch(request)
	} catch {
		return (await caches.match("/", { cacheName: cache })) ?? Response.error()
	}
}

/** The build's files carry a hash in their name, so a cached copy never goes stale. */
const asset = async (request: Request, wait: (done: Promise<unknown>) => void) => {
	const store = await caches.open(cache)
	const hit = await store.match(request)
	if (hit) {
		return hit
	}
	const response = await fetch(request)
	if (worthKeeping(response.status, response.headers.get("content-type"))) {
		wait(store.put(request, response.clone()))
	}
	return response
}

self.addEventListener("fetch", (event) => {
	const { request } = event
	const kind = route(
		new URL(request.url),
		request.method,
		self.location.origin,
		request.mode,
		request.headers.has("range"),
	)
	if (kind === "shell") {
		event.respondWith(shell(request))
	} else if (kind === "asset") {
		event.respondWith(asset(request, (done) => event.waitUntil(done)))
	}
})

/** A tap on an invite notification: show the open tab, or open the app if there is none. */
self.addEventListener("notificationclick", (event) => {
	event.notification.close()
	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
			const open = windows.find((client) => new URL(client.url).origin === self.location.origin)
			return open ? open.focus() : self.clients.openWindow("/")
		}),
	)
})
