import { describe, expect, test } from "bun:test"
import { cacheName, isStale, precacheUrls, route, worthKeeping } from "../src/pwa/sw-rules"

const origin = "https://dam.example"
const kind = (path: string, method = "GET", mode = "cors", ranged = false) =>
	route(new URL(path, origin), method, origin, mode, ranged)

describe("what the Service Worker handles", () => {
	test("page loads get the shell and the build's files get the cache", () => {
		expect(kind("/", "GET", "navigate")).toBe("shell")
		expect(kind("/match?room=rm_1", "GET", "navigate")).toBe("shell")
		expect(kind("/assets/main-abc.js")).toBe("asset")
		expect(kind("/icons/icon-192.png")).toBe("asset")
		expect(kind("/manifest.webmanifest")).toBe("asset")
	})

	test("the API, sign-in and sockets always reach the network", () => {
		for (const path of [
			"/api/me",
			"/api/history",
			"/auth/dev",
			"/auth/github/callback?code=1",
			"/ws/room",
			"/ws/lobby",
		]) {
			expect(kind(path)).toBeNull()
			expect(kind(path, "GET", "navigate")).toBeNull()
		}
		expect(kind("/api")).toBeNull()
	})

	test("a path that only starts with those letters is still the app", () => {
		expect(kind("/apiary", "GET", "navigate")).toBe("shell")
	})

	test("files outside the build's folders are not kept", () => {
		expect(kind("/wsx")).toBeNull()
		expect(kind("/something.json")).toBeNull()
	})

	test("writes, ranges, other origins and the worker itself pass through", () => {
		expect(kind("/", "POST", "navigate")).toBeNull()
		expect(kind("/assets/a.woff2", "GET", "cors", true)).toBeNull()
		expect(
			route(new URL("https://fonts.example/assets/a.woff2"), "GET", origin, "cors", false),
		).toBeNull()
		expect(kind("/sw.js")).toBeNull()
	})
})

describe("what is kept", () => {
	test("a whole file is kept, an error or the SPA's HTML fallback is not", () => {
		expect(worthKeeping(200, "text/javascript")).toBe(true)
		expect(worthKeeping(200, null)).toBe(true)
		expect(worthKeeping(200, "text/html; charset=utf-8")).toBe(false)
		expect(worthKeeping(206, "font/woff2")).toBe(false)
		expect(worthKeeping(404, "text/plain")).toBe(false)
	})
})

describe("caches by build", () => {
	test("only this app's caches from another build are stale", () => {
		const current = cacheName("b2")
		expect(isStale(cacheName("b1"), current)).toBe(true)
		expect(isStale(current, current)).toBe(false)
		expect(isStale("someone-elses", current)).toBe(false)
	})

	test("the shell is every emitted file under assets", () => {
		const emitted = [
			"index.html",
			"sw.js",
			"assets/main-A.js",
			"assets/f-B.woff2",
			"assets/render-worker-C.js",
		]
		expect(precacheUrls(emitted)).toEqual([
			"/assets/main-A.js",
			"/assets/f-B.woff2",
			"/assets/render-worker-C.js",
		])
	})
})
