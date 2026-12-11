import type { Backend } from "../renderer"
import { startBackend } from "../shared/start-backend"
import type { ToMain, ToWorker } from "./protocol"

const post = (message: ToMain) => postMessage(message)

// A worker may lack requestAnimationFrame, so a timer stands in. Frames are counted for the dev page.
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

const start = async (message: Extract<ToWorker, { type: "init" }>) => {
	try {
		backend = await startBackend(message.canvas, message.theme, message.style)
		post({ type: "ready" })
	} catch (error) {
		post({ type: "failed", message: error instanceof Error ? error.message : String(error) })
	}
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
