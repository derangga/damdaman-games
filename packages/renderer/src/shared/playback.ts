import type { AnimStep, PointId, StoneInstance } from "../renderer"
import { clamp01, easeOut } from "./ease"
import type { Fx } from "./look"
import { MS, plan, sample } from "./timeline"
import type { MoverDraw, Plan } from "./timeline"

const pad = (a: string, b: string) => Number.parseFloat(a) + Number.parseFloat(b)

/** The content box in CSS pixels, the same box the ResizeObserver reports. */
export const contentSize = (el: HTMLElement): [number, number] => {
	const cs = getComputedStyle(el)
	return [
		el.clientWidth - pad(cs.paddingLeft, cs.paddingRight),
		el.clientHeight - pad(cs.paddingTop, cs.paddingBottom),
	]
}

/** The stones after one step: the captured points empty and the stone at the start moves to the end. */
export const applyStep = (stones: ReadonlyArray<StoneInstance>, { path, captured }: AnimStep) => {
	const from = path[0]
	const to = path.at(-1)
	return stones.flatMap((st) => {
		if (captured.includes(st.point)) {
			return []
		}
		return [path.length > 1 && st.point === from && to ? { ...st, point: to } : st]
	})
}

// The ring and the float of a selected stone: 140 ms up, 120 ms down.
type Lift = { point: PointId | null; from: number; to: number; startedAt: number }
const noLift: Lift = { point: null, from: 0, to: 0, startedAt: 0 }

const liftAt = (lift: Lift, now: number) => {
	const duration = lift.to > lift.from ? MS.lift : MS.putDown
	return lift.from + (lift.to - lift.from) * easeOut(clamp01((now - lift.startedAt) / duration))
}

const liftBusy = (lift: Lift, now: number) =>
	now - lift.startedAt < (lift.to > lift.from ? MS.lift : MS.putDown)

/** The lift after `showPath`: the start of the path rises, and an empty path puts the stone down. */
const liftFor = (lift: Lift, path: ReadonlyArray<PointId>, now: number): Lift => {
	const start = path[0] ?? null
	const target = start ? 1 : 0
	if (start && start !== lift.point) {
		return { point: start, from: 0, to: 1, startedAt: now }
	}
	return target === lift.to
		? lift
		: { ...lift, from: liftAt(lift, now), to: target, startedAt: now }
}

/** The stone that moves this frame, drawn at each of `draws` instead of resting. */
export type Mover = { point: PointId | null; draws: ReadonlyArray<MoverDraw> }

/** What a backend draws at one moment. The object and its `fx` map are reused, so read them before the next `scene`. */
export type Scene = {
	stones: ReadonlyArray<StoneInstance>
	path: ReadonlyArray<PointId>
	/** The landing hints. They are shown only while no step runs. */
	hints: ReadonlyArray<PointId>
	/** Counts changes to the stones, the path and the hints, so a backend knows when to repaint its overlays. */
	version: number
	/** How the resting stones differ from resting: the lifted stone and the captured ones leaving. */
	fx: ReadonlyMap<PointId, Fx>
	/** Set while a step runs. */
	mover: Mover | null
}

type Running = { step: AnimStep; plan: Plan; startedAt: number | null; finish: () => void }

/**
 * What both backends share: the stones, the path, the lift and the queue of steps, and the frame loop that draws
 * while something moves and sleeps when nothing does. A backend gives it `draw` and paints from `scene`.
 * `playable` says whether drawing can happen at all, and a step that cannot be drawn ends where it would have.
 */
export const createPlayback = ({
	draw,
	playable = () => true,
	animating = () => false,
}: {
	draw: (now: number) => void
	playable?: () => boolean
	/** Whether something the backend owns, such as the board crossfade, still needs frames at `now`. */
	animating?: (now: number) => boolean
}) => {
	let stones: ReadonlyArray<StoneInstance> = []
	let path: ReadonlyArray<PointId> = []
	let hints: ReadonlyArray<PointId> = []
	let reduced = false
	let running: Running | null = null
	let lift: Lift = noLift
	let token = 0 // bumped when an animation is cut off, so its loop stops
	let frameId: number | null = null
	let version = 0
	const fx = new Map<PointId, Fx>()
	const mover = { point: null as PointId | null, draws: [] as ReadonlyArray<MoverDraw> }
	const view: Scene = {
		stones,
		path,
		hints,
		version,
		fx,
		mover: null,
	}

	const busy = (now: number) => running !== null || liftBusy(lift, now) || animating(now)

	/** Draws every frame while a stone moves or lifts, and stops when both are still. */
	const frame = (now: number) => {
		frameId = null
		if (running && running.startedAt === null) {
			running.startedAt = now
		}
		if (running && now - (running.startedAt ?? now) >= running.plan.total) {
			running.finish()
			return animating(now) ? wake() : undefined // the board may still be crossfading
		}
		draw(now)
		if (busy(now)) {
			frameId = requestAnimationFrame(frame)
		}
	}
	const wake = () => {
		if (frameId === null && playable()) {
			frameId = requestAnimationFrame(frame)
		}
	}
	const resume = () => {
		if (busy(performance.now())) {
			wake()
		}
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
			version++
		}
		current?.finish()
	}

	const runStep = (step: AnimStep) =>
		new Promise<void>((resolve) => {
			if (!playable()) {
				stones = applyStep(stones, step)
				version++
				resolve()
				return
			}
			const present = step.captured.filter((point) => stones.some((st) => st.point === point))
			const next = plan({ path: step.path, captured: present }, reduced)
			if (next.total === 0) {
				resolve()
				return
			}
			lift = noLift // the stone is put down where it moves
			running = {
				step,
				plan: next,
				startedAt: null,
				finish: () => {
					if (running?.step === step) {
						running = null
						stones = applyStep(stones, step)
						version++
						draw(performance.now())
					}
					resolve()
				},
			}
			wake()
		})

	return {
		setReducedMotion: (on: boolean) => {
			reduced = on
		},
		updateStones: (next: ReadonlyArray<StoneInstance>) => {
			stop(false) // a new position replaces whatever was playing
			stones = next
			version++
			draw(performance.now())
			resume() // the board may still be crossfading
		},
		showPath: (nextPath: ReadonlyArray<PointId>, nextHints: ReadonlyArray<PointId>) => {
			const now = performance.now()
			lift = liftFor(lift, nextPath, now)
			path = nextPath
			hints = nextHints
			version++
			draw(now)
			resume()
		},
		animate: async (steps: ReadonlyArray<AnimStep>) => {
			stop(true) // finish the step still playing, then play these
			const mine = token
			for (const step of steps) {
				await runStep(step)
				if (token !== mine) {
					return
				}
			}
		},
		stop,
		/** Draws every frame until `animating` says it is done. */
		wake,
		/** Starts the frame loop again after a pause, if a step or the lift is still moving. */
		resume,
		/** The picture at `now`. `radius` is the stone's radius in the backend's pixels. */
		scene: (now: number, radius: number): Scene => {
			fx.clear()
			const v = liftAt(lift, now)
			// Reduced motion keeps the ring and a stronger shadow but nothing rises or grows.
			if (lift.point && v > 0) {
				fx.set(
					lift.point,
					reduced ? { ring: v } : { ring: v, rise: radius * 0.4 * v, scale: 1 + 0.12 * v },
				)
			}
			view.stones = stones
			view.path = path
			view.hints = hints
			view.version = version
			if (!running) {
				view.mover = null
				return view
			}
			const { plan: p, startedAt } = running
			const at = sample(p, startedAt === null ? 0 : now - startedAt)
			for (const [point, f] of at.leaves) {
				fx.set(point, f)
			}
			mover.point = p.mover
			mover.draws = at.mover
			view.mover = mover
			return view
		},
	}
}
export type Playback = ReturnType<typeof createPlayback>
