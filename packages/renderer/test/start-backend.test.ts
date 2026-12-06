import { describe, expect, test } from "bun:test"
import type { AnyCanvas } from "../src/shared/canvas"
import type { Backend } from "../src/renderer"
import { createCanvas2DRenderer } from "../src/canvas2d/canvas2d"
import { createWebGPURenderer } from "../src/webgpu/webgpu"
import { defaultMakers, startBackend } from "../src/shared/start-backend"

const canvas = {} as AnyCanvas

/** A backend that logs its calls and fails `init` with `failure` when given one. */
const fake = (log: Array<string>, name: string, failure?: Error): Backend =>
	({
		setBoardTheme: (theme: string) => log.push(`${name}:theme:${theme}`),
		setStoneStyle: (style: string) => log.push(`${name}:style:${style}`),
		init: async () => {
			log.push(`${name}:init`)
			if (failure) {
				throw failure
			}
		},
		dispose: () => log.push(`${name}:dispose`),
	}) as unknown as Backend

describe("startBackend", () => {
	test("the first backend that inits wins, with the theme and style set before init", async () => {
		const log: Array<string> = []
		const first = fake(log, "a")
		const won = await startBackend(canvas, "kite", "paper", [() => first, () => fake(log, "b")])
		expect(won).toBe(first)
		expect(log).toEqual(["a:theme:kite", "a:style:paper", "a:init"])
	})

	test("a failing backend is disposed and the next one is tried", async () => {
		const log: Array<string> = []
		await startBackend(canvas, "toy", "glossy", [
			() => fake(log, "a", new Error("no")),
			() => fake(log, "b"),
		])
		expect(log).toEqual([
			"a:theme:toy",
			"a:style:glossy",
			"a:init",
			"a:dispose",
			"b:theme:toy",
			"b:style:glossy",
			"b:init",
		])
	})

	test("throws the last error when every backend fails", async () => {
		const log: Array<string> = []
		const [result] = await Promise.allSettled([
			startBackend(canvas, "toy", "glossy", [
				() => fake(log, "a", new Error("first")),
				() => fake(log, "b", new Error("last")),
			]),
		])
		expect(result).toEqual({ status: "rejected", reason: new Error("last") })
	})
})

describe("defaultMakers", () => {
	test("leaves WebGPU out when navigator.gpu is missing", async () => {
		const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator")
		Object.defineProperty(globalThis, "navigator", {
			value: { gpu: undefined },
			configurable: true,
		})
		try {
			const makers = await defaultMakers()
			expect(makers).not.toContain(createWebGPURenderer)
			expect(makers.at(-1)).toBe(createCanvas2DRenderer)
		} finally {
			if (saved) {
				Object.defineProperty(globalThis, "navigator", saved)
			}
		}
	})
})
