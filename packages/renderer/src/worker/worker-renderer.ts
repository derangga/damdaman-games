import type { BoardTheme, PointId, Renderer, StoneStyle } from "../renderer"
import { observeSize } from "../shared/observe"
import type { ToMain, ToWorker } from "./protocol"

/** A `Renderer` that draws in a worker, plus the frame count the dev page uses to prove it kept drawing. */
export type WorkerRenderer = Renderer & { frames(): Promise<number> }

/**
 * Draws in a dedicated worker. `init` hands the canvas to the worker for good, so a canvas that fails here cannot fall
 * back to the main thread. The pointer stays on the page: `pick` posts the point and the worker answers.
 * Before `init` only the theme and the style are kept, and they travel with it.
 */
export const createWorkerRenderer = (
	// The URL is spelled out here so a bundler sees the worker and builds it.
	makeWorker = () => new Worker(new URL("./render-worker.ts", import.meta.url), { type: "module" }),
): WorkerRenderer => {
	let worker: Worker | null = null
	let stopObserving: (() => void) | null = null
	let abortInit: (() => void) | null = null
	let theme: BoardTheme = "toy"
	let style: StoneStyle = "glossy"
	let nextId = 0
	const animating = new Map<number, () => void>()
	const picking = new Map<number, (point: PointId | null) => void>()
	const counting = new Map<number, (count: number) => void>()

	const post = (message: ToWorker, transfer: Array<Transferable> = []) =>
		worker?.postMessage(message, transfer)

	/** Posts a request and waits for the reply with the same id. With no worker it answers `none` at once. */
	const ask = <T>(
		pending: Map<number, (value: T) => void>,
		none: T,
		request: (id: number) => ToWorker,
	) =>
		new Promise<T>((resolve) => {
			if (!worker) {
				resolve(none)
				return
			}
			const id = nextId++
			pending.set(id, resolve)
			post(request(id))
		})

	const reply = (message: Extract<ToMain, { type: "animated" | "picked" | "frames" }>) => {
		switch (message.type) {
			case "animated":
				animating.get(message.id)?.()
				animating.delete(message.id)
				break
			case "picked":
				picking.get(message.id)?.(message.point)
				picking.delete(message.id)
				break
			case "frames":
				counting.get(message.id)?.(message.count)
				counting.delete(message.id)
				break
		}
	}

	/** Lets nobody wait on a worker that is gone. */
	const stop = () => {
		stopObserving?.()
		stopObserving = null
		abortInit?.() // a `dispose` during `init` ends the wait
		post({ type: "dispose" })
		worker?.terminate()
		worker = null
		for (const done of animating.values()) {
			done()
		}
		for (const done of picking.values()) {
			done(null)
		}
		for (const done of counting.values()) {
			done(0)
		}
		animating.clear()
		picking.clear()
		counting.clear()
	}

	return {
		async init(canvas) {
			if (!("transferControlToOffscreen" in canvas)) {
				throw new Error("The worker renderer needs an HTMLCanvasElement")
			}
			stop()
			const next = makeWorker()
			worker = next
			const ready = new Promise<void>((resolve, reject) => {
				abortInit = () => reject(new Error("The renderer was disposed"))
				next.addEventListener("message", (event: MessageEvent<ToMain>) => {
					const message = event.data
					if (message.type === "ready") {
						resolve()
					} else if (message.type === "failed") {
						reject(new Error(message.message))
					} else {
						reply(message)
					}
				})
				// A dead worker also frees every pending call, or an animation queue would wait for it forever.
				const died = (message: string) => {
					reject(new Error(message))
					if (worker === next) {
						stop()
					}
				}
				next.addEventListener("error", (event) => died(event.message || "The render worker failed"))
				next.addEventListener("messageerror", () => died("The render worker sent unreadable data"))
			})
			const offscreen = canvas.transferControlToOffscreen()
			post({ type: "init", canvas: offscreen, theme, style }, [offscreen])
			stopObserving = observeSize(canvas, (width, height, dpr) =>
				post({ type: "resize", width, height, dpr }),
			)
			try {
				await ready
			} catch (error) {
				if (worker === next) {
					stop() // not a newer init's worker
				}
				throw error
			}
		},
		setBoard: (board) => post({ type: "call", method: "setBoard", args: [board] }),
		setBoardTheme(next) {
			theme = next
			post({ type: "call", method: "setBoardTheme", args: [next] })
		},
		setStoneStyle(next) {
			style = next
			post({ type: "call", method: "setStoneStyle", args: [next] })
		},
		setReducedMotion: (on) => post({ type: "call", method: "setReducedMotion", args: [on] }),
		setOrientation: (you) => post({ type: "call", method: "setOrientation", args: [you] }),
		updateStones: (stones) => post({ type: "call", method: "updateStones", args: [stones] }),
		showPath: (path, hints) => post({ type: "call", method: "showPath", args: [path, hints] }),
		animate: (steps) => ask(animating, undefined, (id) => ({ type: "animate", id, steps })),
		pick: (x, y) => ask(picking, null, (id) => ({ type: "pick", id, x, y })),
		frames: () => ask(counting, 0, (id) => ({ type: "frames", id })),
		dispose: stop,
	}
}
