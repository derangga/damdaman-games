import { describe, expect, test } from "bun:test"
import { bootRedirect, landingRedirect } from "../src/app/redirect"
import { signInMessage, signInProblemOf } from "../src/auth/signin"

const known = [
	"state_mismatch",
	"token_exchange",
	"profile",
	"email_not_verified",
	"denied",
	"provider_unavailable",
	"rate_limited",
] as const

describe("signin_error", () => {
	test("no param means no problem", () => {
		expect(signInProblemOf("")).toBeNull()
		expect(signInProblemOf("?room=rm_x")).toBeNull()
	})

	test("each known value decodes and has its own message", () => {
		const texts = known.map((value) => {
			expect(signInProblemOf(`?signin_error=${value}`)).toBe(value)
			return signInMessage(value)
		})
		expect(new Set(texts).size).toBe(known.length)
	})

	test("an unknown or empty value gets the generic message", () => {
		for (const search of ["?signin_error=nope", "?signin_error=", "?signin_error=__proto__"]) {
			const problem = signInProblemOf(search)
			expect(problem).toBe("unknown")
			expect(signInMessage(problem!)).toStartWith("Sign-in did not work.")
		}
	})

	test("every message says what to do next", () => {
		for (const value of [...known, "unknown"] as const) {
			expect(signInMessage(value)).toMatch(/try again|when you are ready/)
		}
	})
})

describe("landing redirect", () => {
	test("a signed-in player on the landing page goes to the lobby", () => {
		expect(landingRedirect({ route: "landing", signedIn: true, search: "" })).toBe("lobby")
		expect(landingRedirect({ route: "landing", signedIn: true, search: "?x=1" })).toBe("lobby")
	})

	test("a signed-in player who navigates to the landing page later (no sign-in error in the URL) goes to the lobby", () => {
		expect(landingRedirect({ route: "landing", signedIn: true, search: "" })).toBe("lobby")
	})

	test("a signed-in player with a sign-in error stays to read it", () => {
		for (const search of ["?signin_error=denied", "?signin_error=nope", "?signin_error="]) {
			expect(landingRedirect({ route: "landing", signedIn: true, search })).toBeNull()
		}
	})

	test("a signed-out player stays, and other screens stay put", () => {
		expect(landingRedirect({ route: "landing", signedIn: false, search: "" })).toBeNull()
		expect(landingRedirect({ route: "settings", signedIn: true, search: "" })).toBeNull()
		expect(landingRedirect({ route: "match", signedIn: true, search: "" })).toBeNull()
	})
})

describe("boot redirect", () => {
	test("a cold load of / with the sign-in hint starts on the lobby", () => {
		expect(bootRedirect({ path: "/", search: "", hinted: true })).toBe("lobby")
	})

	test("no hint, a sign-in error, or another path keeps the address", () => {
		expect(bootRedirect({ path: "/", search: "", hinted: false })).toBeNull()
		expect(bootRedirect({ path: "/", search: "?signin_error=denied", hinted: true })).toBeNull()
		expect(bootRedirect({ path: "/rules", search: "", hinted: true })).toBeNull()
		expect(bootRedirect({ path: "/friends", search: "", hinted: true })).toBeNull()
	})
})
