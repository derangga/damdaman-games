import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { ToMain, ToWorker } from "../src/worker/protocol"
import { createWorkerRenderer } from "../src/worker/worker-renderer"
import type { WorkerRenderer } from "../src/worker/worker-renderer"

type Reply = { data?: ToMain; message?: string }
type Listener = (event: Reply) => void
type Posted = { message: ToWorker; transfer: ReadonlyArray<unknown> }

// A worker the test replies for.
const fakeWorker = () => {
	const posted: Array<Posted> = []
	const listeners = new Map<string, Array<Listener>>()
	let terminated = false
	const worker = {
		postMessage: (message: ToWorker, transfer: ReadonlyArray<unknown> = []) => {
			posted.push({ message, transfer })
		},
		addEventListener: (type: string, listener: Listener) => {
			listeners.set(type, [...(listeners.get(type) ?? []), listener])
		},
		terminate: () => {
			terminated = true
		},
	}
	return {
		worker: worker as unknown as Worker,
		posted,
		reply: (data: ToMain) => listeners.get("message")?.forEach((l) => l({ data })),
		fail: (message: string) => listeners.get("error")?.forEach((l) => l({ message })),
		terminated: () => terminated,
		/** The posted messages of one type. */
		of: <T extends ToWorker["type"]>(type: T) =>
			posted.flatMap(({ message }) =>
				message.type === type ? [message as Extract<ToWorker, { type: T }>] : [],
			),
	}
}

const offscreen = { offscreen: true }
const canvas = { transferControlToOffscreen: () => offscreen, clientWidth: 300, clientHeight: 500 }

// observeSize reads these from the page. Bun has none of them, so they are defined for the test and removed after.
let disconnected = 0
const stubs = {
	ResizeObserver: class {
		observe() {}
		disconnect() {
			disconnected++
		}
	},
	getComputedStyle: () => ({
		paddingLeft: "10px",
		paddingRight: "10px",
		paddingTop: "0px",
		paddingBottom: "0px",
	}),
	devicePixelRatio: 2,
}
beforeEach(() => {
	disconnected = 0
	for (const [name, value] of Object.entries(stubs)) {
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
	}
})
afterEach(() => {
	for (const name of Object.keys(stubs)) {
		Reflect.deleteProperty(globalThis, name)
	}
})

// The test tsconfig has no DOM types, so `init`'s canvas type is open and the fake needs no cast.
const start = (renderer: WorkerRenderer) => renderer.init(canvas)

/** What a promise rejects with, or "resolved". */
const outcome = (done: Promise<void>) => done.then(() => "resolved", String)

describe("createWorkerRenderer", () => {
	test("init transfers the canvas, sends the size and resolves on ready", async () => {
		const fake = fakeWorker()
		const renderer = createWorkerRenderer(() => fake.worker)
		const done = start(renderer)
		expect(fake.posted[0]?.message).toMatchObject({ type: "init", canvas: offscreen })
		expect(fake.posted[0]?.transfer).toEqual([offscreen])
		expect(fake.of("resize")).toEqual([{ type: "resize", width: 280, height: 500, dpr: 2 }])
		fake.reply({ type: "ready" })
		await done
	})

	test("init rejects on failed and on a worker error, and ends the worker", async () => {
		const failed = fakeWorker()
		const one = start(createWorkerRenderer(() => failed.worker))
		failed.reply({ type: "failed", message: "no gpu" })
		expect(await outcome(one)).toBe("Error: no gpu")
		expect(failed.terminated()).toBe(true)

		const broken = fakeWorker()
		const two = start(createWorkerRenderer(() => broken.worker))
		broken.fail("script did not load")
		expect(await outcome(two)).toBe("Error: script did not load")
	})

	test("the theme and style set before init travel with it", async () => {
		const fake = fakeWorker()
		const renderer = createWorkerRenderer(() => fake.worker)
		renderer.setBoardTheme("teak")
		renderer.setStoneStyle("paper")
		const done = start(renderer)
		expect(fake.posted[0]?.message).toMatchObject({ type: "init", theme: "teak", style: "paper" })
		fake.reply({ type: "ready" })
		await done
		renderer.setReducedMotion(true)
		expect(fake.posted.at(-1)?.message).toEqual({
			type: "call",
			method: "setReducedMotion",
			args: [true],
		})
	})

	test("animate and pick resolve by id, in any order", async () => {
		const fake = fakeWorker()
		const renderer = createWorkerRenderer(() => fake.worker)
		const done = start(renderer)
		fake.reply({ type: "ready" })
		await done
		const events: Array<string> = []
		const first = renderer.animate([]).then(() => events.push("animate"))
		const second = renderer.pick(1, 2).then((point) => events.push(`pick ${point}`))
		const third = renderer.frames().then((count) => events.push(`frames ${count}`))
		const [animate] = fake.of("animate")
		const [pick] = fake.of("pick")
		const [frames] = fake.of("frames")
		expect(pick).toMatchObject({ x: 1, y: 2 })
		fake.reply({ type: "frames", id: frames?.id ?? -1, count: 42 })
		fake.reply({ type: "picked", id: pick?.id ?? -1, point: "2,3" })
		fake.reply({ type: "animated", id: animate?.id ?? -1 })
		await Promise.all([first, second, third])
		expect(events).toEqual(["frames 42", "pick 2,3", "animate"])
	})

	test("dispose resolves what is pending and terminates the worker", async () => {
		const fake = fakeWorker()
		const renderer = createWorkerRenderer(() => fake.worker)
		const done = start(renderer)
		fake.reply({ type: "ready" })
		await done
		const animated = renderer.animate([])
		const picked = renderer.pick(0, 0)
		renderer.dispose()
		expect(await picked).toBeNull()
		await animated
		expect(fake.posted.at(-1)?.message).toEqual({ type: "dispose" })
		expect(fake.terminated()).toBe(true)
		expect(disconnected).toBe(1)
		expect(await renderer.pick(0, 0)).toBeNull() // after dispose nothing hangs
	})

	test("a worker error after ready settles what is pending", async () => {
		const fake = fakeWorker()
		const renderer = createWorkerRenderer(() => fake.worker)
		const done = start(renderer)
		fake.reply({ type: "ready" })
		await done
		const animated = renderer.animate([])
		const picked = renderer.pick(0, 0)
		fake.fail("crashed")
		expect(await picked).toBeNull()
		await animated
		expect(fake.terminated()).toBe(true)
	})

	test("dispose during init ends the wait", async () => {
		const fake = fakeWorker()
		const renderer = createWorkerRenderer(() => fake.worker)
		const done = start(renderer)
		renderer.dispose()
		expect(await outcome(done)).toBe("Error: The renderer was disposed")
	})
})
