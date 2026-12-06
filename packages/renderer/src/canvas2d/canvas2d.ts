import type { AnimStep, BoardData, PointId, Renderer, Seat, StoneInstance } from "../renderer"
import { clamp01, easeOut } from "../shared/ease"
import { layout, pick, toScreen } from "../shared/layout"
import type { Layout } from "../shared/layout"
import { HOP_PEAK, MS, plan, sample } from "../shared/timeline"
import type { Plan } from "../shared/timeline"
import { drawBoard, drawHints, drawPath, drawStone, drawStones } from "./draw"
import type { Fx } from "./draw"

const pad = (a: string, b: string) => Number.parseFloat(a) + Number.parseFloat(b)

/** The content box in CSS pixels, the same box the ResizeObserver reports. */
const contentSize = (el: HTMLElement): [number, number] => {
	const cs = getComputedStyle(el)
	return [
		el.clientWidth - pad(cs.paddingLeft, cs.paddingRight),
		el.clientHeight - pad(cs.paddingTop, cs.paddingBottom),
	]
}

/** The stones after one step: the captured points empty and the stone at the start moves to the end. */
const applyStep = (stones: ReadonlyArray<StoneInstance>, { path, captured }: AnimStep) => {
	const from = path[0]
	const to = path.at(-1)
	return stones.flatMap((st) => {
		if (captured.includes(st.point)) {
			return []
		}
		return [path.length > 1 && st.point === from && to ? { ...st, point: to } : st]
	})
}

// Only the Toy board and Glossy stones exist so far, so the theme and style are accepted and ignored.
const noop = () => {}

type Running = { step: AnimStep; plan: Plan; startedAt: number | null; finish: () => void }
// The ring and the float of a selected stone: 140 ms up, 120 ms down.
type Lift = { point: PointId | null; from: number; to: number; startedAt: number }

export const createCanvas2DRenderer = (): Renderer => {
	let canvas: HTMLCanvasElement | null = null
	let ctx: CanvasRenderingContext2D | null = null
	let observer: ResizeObserver | null = null
	let size = { width: 0, height: 0 }
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B" // unflipped until the match says otherwise
	let stones: ReadonlyArray<StoneInstance> = []
	let path: ReadonlyArray<PointId> = []
	let hints: ReadonlyArray<PointId> = []
	let reduced = false
	let running: Running | null = null
	let lift: Lift = { point: null, from: 0, to: 0, startedAt: 0 }
	let token = 0 // bumped when an animation is cut off, so its loop stops
	let frameId: number | null = null

	const currentLayout = (): Layout | null =>
		board.points.length && size.width && size.height ? layout(board, size, you) : null

	const liftAt = (now: number) => {
		const duration = lift.to > lift.from ? MS.lift : MS.putDown
		return lift.from + (lift.to - lift.from) * easeOut(clamp01((now - lift.startedAt) / duration))
	}

	const redraw = (now = performance.now()) => {
		const l = currentLayout()
		if (!ctx || !l) {
			return
		}
		// Reset the transform each time so the buffer is cleared in device pixels.
		ctx.setTransform(1, 0, 0, 1, 0, 0)
		ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
		const dpr = ctx.canvas.width / size.width
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		drawBoard(ctx, l, board)
		drawPath(ctx, l, path)

		const r = l.scale * 0.34
		const fx = new Map<PointId, Fx>()
		const v = liftAt(now)
		// Reduced motion keeps the ring and a stronger shadow but nothing rises or grows.
		if (lift.point && v > 0) {
			fx.set(
				lift.point,
				reduced ? { ring: v } : { ring: v, rise: r * 0.4 * v, scale: 1 + 0.12 * v },
			)
		}
		if (!running) {
			drawStones(ctx, l, stones, you, fx)
			return drawHints(ctx, l, hints, new Set(stones.map((st) => st.point))) // over the stones, so a stone that can move shows its ring
		}

		const { plan: p, startedAt } = running
		const frame = sample(p, startedAt === null ? 0 : now - startedAt)
		for (const [point, f] of frame.leaves) {
			fx.set(point, f)
		}
		drawStones(ctx, l, stones, you, fx, p.mover)
		const mover = stones.find((st) => st.point === p.mover)
		for (const m of frame.mover) {
			const a = toScreen(l, m.point)
			const b = m.to ? toScreen(l, m.to) : a
			if (!mover || !a || !b) {
				continue
			}
			const at = { x: a.x + (b.x - a.x) * m.u, y: a.y + (b.y - a.y) * m.u }
			drawStone(ctx, l, mover, at, you, {
				alpha: m.alpha,
				scale: m.scale,
				rise: m.arc * HOP_PEAK * l.scale,
			})
		}
	}

	const busy = (now: number) =>
		running !== null || now - lift.startedAt < (lift.to > lift.from ? MS.lift : MS.putDown)

	/** Draws every frame while a stone moves or lifts, and stops when both are still. */
	const frame = (now: number) => {
		frameId = null
		if (running && running.startedAt === null) {
			running.startedAt = now
		}
		if (running && now - (running.startedAt ?? now) >= running.plan.total) {
			return running.finish()
		}
		redraw(now)
		if (busy(now)) {
			frameId = requestAnimationFrame(frame)
		}
	}
	const wake = () => {
		if (frameId === null) {
			frameId = requestAnimationFrame(frame)
		}
	}

	// shortcut: reads devicePixelRatio per resize, so a zoom that keeps the CSS size stays blurry until the next resize.
	const resize = (width: number, height: number) => {
		if (!canvas) {
			return
		}
		size = { width, height }
		const dpr = window.devicePixelRatio || 1
		canvas.width = Math.round(width * dpr)
		canvas.height = Math.round(height * dpr)
		redraw()
	}

	/** Ends the running step. `apply` puts its end state on the board, and its promise resolves. */
	const stop = (apply: boolean) => {
		token++
		if (frameId !== null) {
			cancelAnimationFrame(frameId)
		}
		frameId = null
		const current = running
		running = null
		if (current && apply) {
			stones = applyStep(stones, current.step)
		}
		current?.finish()
	}

	const runStep = (step: AnimStep) =>
		new Promise<void>((resolve) => {
			const present = step.captured.filter((point) => stones.some((st) => st.point === point))
			const next = plan({ path: step.path, captured: present }, reduced)
			if (next.total === 0) {
				resolve()
				return
			}
			lift = { point: null, from: 0, to: 0, startedAt: 0 } // the stone is put down where it moves
			running = {
				step,
				plan: next,
				startedAt: null,
				finish: () => {
					if (running?.step === step) {
						running = null
						stones = applyStep(stones, step)
						redraw()
					}
					resolve()
				},
			}
			wake()
		})

	return {
		async init(target) {
			// A DOM class check on a canvas from this window, so the cross-realm problem the rule guards against cannot occur.
			// oxlint-disable-next-line @nkzw/no-instanceof
			if (!(target instanceof HTMLCanvasElement)) {
				throw new Error("The Canvas 2D renderer needs an HTMLCanvasElement")
			}
			observer?.disconnect()
			canvas = target
			ctx = target.getContext("2d")
			if (!ctx) {
				throw new Error("Canvas 2D is not available")
			}
			observer = new ResizeObserver((entries) => {
				const rect = entries.at(-1)?.contentRect
				if (rect) {
					resize(rect.width, rect.height)
				}
			})
			observer.observe(target)
			resize(...contentSize(target))
		},
		setBoard(next) {
			board = next
			redraw()
		},
		setBoardTheme: noop,
		setStoneStyle: noop,
		setReducedMotion(on) {
			reduced = on
		},
		setOrientation(next) {
			you = next
			redraw()
		},
		updateStones(next) {
			stop(false) // a new position replaces whatever was playing
			stones = next
			redraw()
		},
		showPath(nextPath, nextHints) {
			const now = performance.now()
			const start = nextPath[0] ?? null
			const target = start ? 1 : 0
			if (start && start !== lift.point) {
				lift = { point: start, from: 0, to: 1, startedAt: now }
			} else if (target !== lift.to) {
				lift = { ...lift, from: liftAt(now), to: target, startedAt: now }
			}
			path = nextPath
			hints = nextHints
			redraw(now)
			if (busy(now)) {
				wake()
			}
		},
		async animate(steps: ReadonlyArray<AnimStep>) {
			stop(true) // finish the step still playing, then play these
			const mine = token
			for (const step of steps) {
				await runStep(step)
				if (token !== mine) {
					return
				}
			}
		},
		pick(x, y) {
			const l = currentLayout()
			return l ? pick(l, x, y) : null
		},
		dispose() {
			stop(false)
			observer?.disconnect()
			observer = canvas = ctx = null
		},
	}
}
