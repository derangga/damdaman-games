// The worker entry: it owns the canvas and runs a backend. The page keeps the pointer and the DOM.
import type { Backend } from "../renderer"
import { createCanvas2DRenderer } from "../canvas2d/canvas2d"
import { createWebGL2Renderer, supportsWebGL2 } from "../webgl2/webgl2"
import type { ToMain, ToWorker } from "./protocol"

const post = (message: ToMain) => postMessage(message)

// The backends call the global requestAnimationFrame. A worker may lack it, so a timer stands in, and every
// callback that runs is counted so the page can prove the board kept drawing while it was busy.
let frameCount = 0
const nativeRaf: typeof requestAnimationFrame | undefined = globalThis.requestAnimationFrame
const nativeCancel: typeof cancelAnimationFrame | undefined = globalThis.cancelAnimationFrame
const raf = (cb: FrameRequestCallback): number =>
	nativeRaf ? nativeRaf(cb) : setTimeout(() => cb(performance.now()), 16)
Object.assign(globalThis, {
	requestAnimationFrame: (cb: FrameRequestCallback) =>
		raf((now) => {
			frameCount++
			cb(now)
		}),
	cancelAnimationFrame: (id: number) => (nativeCancel ? nativeCancel(id) : clearTimeout(id)),
})

let backend: Backend | null = null

/** WebGL2 if it starts, else Canvas 2D on the same canvas. A canvas whose context is taken makes the second try fail. */
const start = async (message: Extract<ToWorker, { type: "init" }>) => {
	const makers = supportsWebGL2()
		? [createWebGL2Renderer, createCanvas2DRenderer]
		: [createCanvas2DRenderer]
	let failure = "No renderer could start"
	for (const make of makers) {
		let next: Backend | null = null
		try {
			next = make()
			next.setBoardTheme(message.theme) // before `init`, so the first picture is not a fade
			next.setStoneStyle(message.style)
			await next.init(message.canvas)
			backend = next
			return post({ type: "ready" })
		} catch (error) {
			next?.dispose()
			failure = error instanceof Error ? error.message : String(error)
		}
	}
	post({ type: "failed", message: failure })
}

// Everything waits for `init`, so a message sent right behind it never reaches a backend that is not ready.
let ready: Promise<void> = Promise.resolve()

const handle = (message: ToWorker) => {
	switch (message.type) {
		case "resize":
			return backend?.resize(message.width, message.height, message.dpr)
		case "call":
			switch (message.method) {
				case "setBoard":
					return backend?.setBoard(...message.args)
				case "setBoardTheme":
					return backend?.setBoardTheme(...message.args)
				case "setStoneStyle":
					return backend?.setStoneStyle(...message.args)
				case "setReducedMotion":
					return backend?.setReducedMotion(...message.args)
				case "setOrientation":
					return backend?.setOrientation(...message.args)
				case "updateStones":
					return backend?.updateStones(...message.args)
				case "showPath":
					return backend?.showPath(...message.args)
			}
			return
		case "animate":
			return void (backend?.animate(message.steps) ?? Promise.resolve()).then(() =>
				post({ type: "animated", id: message.id }),
			)
		case "pick":
			return void (backend?.pick(message.x, message.y) ?? Promise.resolve(null)).then((point) =>
				post({ type: "picked", id: message.id, point }),
			)
		case "frames":
			return post({ type: "frames", id: message.id, count: frameCount })
		case "dispose":
			backend?.dispose()
			backend = null
			return close()
		case "init":
			return // handled before the queue
	}
}

globalThis.addEventListener("message", (event: MessageEvent<ToWorker>) => {
	const message = event.data
	if (message.type === "init") {
		ready = start(message)
		return
	}
	void ready.then(() => handle(message))
})
