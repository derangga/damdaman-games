/// <reference lib="dom" />
import { afterEach, describe, expect, test } from "bun:test"
import { Title } from "@damdaman/protocol"
import { renderToString } from "@solidjs/web"
import { startFire } from "../src/titles/fire"
import { TITLE_NAMES } from "../src/titles/names"
import { MOVES, startMotion } from "../src/titles/plate-motion"
import { h } from "./render"

const { TitlePlate } = await import("../src/titles/TitlePlate")
const { ComputerFace } = await import("../src/titles/ComputerFace")

const titles = Title.literals
const all = () =>
	renderToString(
		h(
			"div",
			{},
			titles.map((title) => h(TitlePlate, { title })),
		),
	)

describe("a title plate", () => {
	test("is an image named after its title, for all titles, with no DOM", () => {
		const html = all()
		for (const title of titles) {
			expect(html).toContain(`aria-label="${TITLE_NAMES[title]}"`)
		}
		expect(html.match(/role="img"/g)).toHaveLength(titles.length)
	})

	test("has SVG ids of its own, so plates on one screen do not share paint", () => {
		const ids = [...all().matchAll(/ id="([^"]+)"/g)].map((found) => found[1])
		expect(ids.length).toBe(titles.length * 4)
		expect(new Set(ids).size).toBe(ids.length)
	})

	test("every moving part has a move, and every move a part", () => {
		const used = new Set([...all().matchAll(/data-m="([^"]+)"/g)].map((found) => found[1]))
		const sorted = (names: Iterable<string | undefined>) =>
			[...names].map(String).sort((a, b) => a.localeCompare(b))
		expect(sorted(used)).toEqual(sorted(Object.keys(MOVES)))
	})

	test("takes its scaled size in the layout", () => {
		const html = renderToString(h(TitlePlate, { title: "kebal", scale: 0.5 }))
		expect(html).toContain("width:210px;height:75px")
	})

	test("the computer faces are decoration", () => {
		for (const level of ["easy", "medium", "hard"] as const) {
			const html = renderToString(h(ComputerFace, { level, size: 40 }))
			expect(html).toContain('aria-hidden="true"')
			expect(html).toContain("<path")
		}
	})
})

describe("the motion", () => {
	const observer = globalThis.IntersectionObserver
	afterEach(() => {
		globalThis.IntersectionObserver = observer
	})

	const run = (once: boolean) => {
		let see = (_visible: boolean) => {}
		let options: KeyframeAnimationOptions | undefined
		const animation = {
			playState: "running",
			play: () => {
				animation.playState = "running"
			},
			pause: () => {
				animation.playState = "paused"
			},
			cancel: () => {
				animation.playState = "idle"
			},
		}
		const part = {
			getAttribute: () => "sheen",
			animate: (_: Array<Keyframe>, given: KeyframeAnimationOptions) => {
				options = given
				return animation
			},
		}
		globalThis.IntersectionObserver = class {
			constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
				see = (visible) => callback([{ isIntersecting: visible }])
			}
			observe() {}
			disconnect() {}
		} as unknown as typeof IntersectionObserver
		const stop = startMotion({ querySelectorAll: () => [part] } as unknown as Element, once)
		return { animation, stop, see: (visible: boolean) => see(visible), options: () => options }
	}

	test("repeats, or plays a single time", () => {
		expect(run(false).options()?.iterations).toBe(Infinity)
		expect(run(true).options()?.iterations).toBe(1)
	})

	test("pauses off screen, and is cancelled on cleanup", () => {
		const t = run(false)
		t.see(false)
		expect(t.animation.playState).toBe("paused")
		t.see(true)
		expect(t.animation.playState).toBe("running")
		t.stop()
		expect(t.animation.playState).toBe("idle")
	})

	test("does not replay a finished single play that scrolls back into view", () => {
		const t = run(true)
		t.animation.playState = "finished"
		t.see(false)
		t.see(true)
		expect(t.animation.playState).toBe("finished")
	})
})

describe("the fire", () => {
	test("without WebGL there are no flames and no error", () => {
		const real = Object.getOwnPropertyDescriptor(globalThis, "window")
		Object.defineProperty(globalThis, "window", {
			value: { devicePixelRatio: 1 },
			configurable: true,
		})
		const canvas = { getContext: () => null } as unknown as HTMLCanvasElement
		startFire(canvas, { once: false, still: false, scale: 1 })()
		if (real) {
			Object.defineProperty(globalThis, "window", real)
		} else {
			Reflect.deleteProperty(globalThis, "window")
		}
	})
})
