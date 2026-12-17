import { afterAll, describe, expect, test } from "bun:test"
import { AtomRegistry } from "effect/reactivity"
import { GUEST_KEY, guestAtom, readGuest } from "../src/auth/guest"
import { markSignedIn } from "../src/auth/hint"

const stored = new Map<string, string>()
const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
Object.defineProperty(globalThis, "localStorage", {
	value: {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
		removeItem: (key: string) => stored.delete(key),
	},
	configurable: true,
})
afterAll(() => {
	if (before) {
		Object.defineProperty(globalThis, "localStorage", before)
	} else {
		Reflect.deleteProperty(globalThis, "localStorage")
	}
})

const holding = (value: string | null) => ({ getItem: () => value })

describe("the guest flag", () => {
	test('only "1" is a guest', () => {
		expect(readGuest(holding("1"))).toBe(true)
		expect(readGuest(holding(null))).toBe(false)
		expect(readGuest(holding("true"))).toBe(false)
		expect(
			readGuest({
				getItem: () => {
					throw new Error("refused")
				},
			}),
		).toBe(false)
	})

	test("markSignedIn clears the flag in storage and in the atom", () => {
		const registry = AtomRegistry.make()
		registry.set(guestAtom, true)
		expect(stored.get(GUEST_KEY)).toBe("1")
		markSignedIn()
		expect(stored.has(GUEST_KEY)).toBe(false)
		expect(registry.get(guestAtom)).toBe(false)
	})
})
