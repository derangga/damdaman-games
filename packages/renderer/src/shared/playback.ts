import type { AnimStep, PointId, StoneInstance } from "../renderer"
import { clamp01, easeOut } from "./ease"
import type { Fx } from "./look"
import { MS, plan, sample } from "./timeline"
import type { MoverDraw, Plan } from "./timeline"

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

type Lift = { point: PointId | null; from: number; to: number; startedAt: number }
const noLift: Lift = { point: null, from: 0, to: 0, startedAt: 0 }

const liftAt = (lift: Lift, now: number) => {
	const duration = lift.to > lift.from ? MS.lift : MS.putDown
	return lift.from + (lift.to - lift.from) * easeOut(clamp01((now - lift.startedAt) / duration))
}

const liftBusy = (lift: Lift, now: number) =>
	now - lift.startedAt < (lift.to > lift.from ? MS.lift : MS.putDown)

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

export type Mover = { point: PointId | null; draws: ReadonlyArray<MoverDraw> }

/** The object and its `fx` map are reused, so read them before the next `scene`. */
export type Scene = {
	stones: ReadonlyArray<StoneInstance>
	path: ReadonlyArray<PointId>
	hints: ReadonlyArray<PointId>
	version: number
	fx: ReadonlyMap<PointId, Fx>
	mover: Mover | null
}

type Running = { step: AnimStep; plan: Plan; startedAt: number | null; finish: () => void }

export const createPlayback = ({
	draw,
	playable = () => true,
	animating = () => false,
}: {
	draw: (now: number) => void
	playable?: () => boolean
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
			lift = noLift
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
			stop(false)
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
			stop(true)
			const mine = token
			for (const step of steps) {
				await runStep(step)
				if (token !== mine) {
					return
				}
			}
		},
		stop,
		wake,
		resume,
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
