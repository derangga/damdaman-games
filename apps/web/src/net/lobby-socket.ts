import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import { Effect, Exit, Schema } from "effect"
import { runApi } from "./api"
import { RETRY_LAST_MS, RETRY_MS } from "./room-socket"

export type LobbySocketDeps = {
	origin: string
	WebSocket: typeof WebSocket
	setTimeout: (run: () => void, ms: number) => number
	clearTimeout: (handle: number) => void
	/** A browser hides the status of a refused upgrade, so this asks whether the session is still good. */
	signedIn: () => Promise<boolean>
	document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">
}

export const browserDeps = (): LobbySocketDeps => ({
	origin: location.origin,
	WebSocket,
	setTimeout: (run, ms) => window.setTimeout(run, ms),
	clearTimeout: (handle) => window.clearTimeout(handle),
	signedIn,
	document,
})

/** A network error is not a sign-out, so only `NotSignedIn` is false. */
const signedIn = () =>
	runApi((client) =>
		client.auth.me().pipe(
			Effect.as(true),
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed(false),
				D1Failed: () => Effect.succeed(true),
				HttpClientError: () => Effect.succeed(true),
				SchemaError: () => Effect.succeed(true),
			}),
		),
	)

export type LobbyConnection = "connecting" | "live" | "closed" | "limited"

export type LobbyEvent =
	| { readonly kind: "message"; readonly msg: ServerMsg }
	| { readonly kind: "connection"; readonly state: LobbyConnection }

export type LobbySource = {
	subscribe: (onEvent: (event: LobbyEvent) => void) => () => void
	send: (msg: ClientMsg) => void
}

// Too many bad messages. Retrying would only send more.
const CLOSE_BAD_MESSAGES = 1008
// Too many upgrades. Every retry counts against the limit.
const CLOSE_RATE_LIMITED = 4029
const OPEN = 1
/** A phone can lose the connection with no close event. A ping finds that out. */
export const PING_MS = 30_000
/** Long enough to keep reconnects far under the upgrade limit. */
export const PONG_TIMEOUT_MS = 10_000

const decodeFrame = Schema.decodeUnknownExit(Schema.fromJsonString(ServerMsg))
const encodeMsg = Schema.encodeSync(Schema.fromJsonString(ClientMsg))

// Nothing is replayed after a reconnect: the server sends `lobby:status` first on every socket.
export const lobbySource = (deps: LobbySocketDeps = browserDeps()): LobbySource => {
	const url = `${deps.origin.replace(/^http/, "ws")}/ws/lobby`
	const listeners = new Set<(event: LobbyEvent) => void>()
	const emit = (event: LobbyEvent) => listeners.forEach((listener) => listener(event))
	const setConnection = (state: LobbyConnection) => emit({ kind: "connection", state })

	let socket: WebSocket | null = null
	let timer: number | null = null
	let pingTimer: number | null = null
	let pongTimer: number | null = null
	let attempt = 0
	let active = false

	const stop = (state: "closed" | "limited" = "closed") => {
		active = false
		setConnection(state)
	}

	const retry = () => {
		if (!active) {
			return
		}
		timer = deps.setTimeout(connect, RETRY_MS[attempt] ?? RETRY_LAST_MS)
		attempt += 1
	}

	const clearPing = () => {
		if (pingTimer !== null) {
			deps.clearTimeout(pingTimer)
		}
		if (pongTimer !== null) {
			deps.clearTimeout(pongTimer)
		}
		pingTimer = null
		pongTimer = null
	}
	const heardFrame = () => {
		clearPing()
		pingTimer = deps.setTimeout(sendPing, PING_MS)
	}
	function sendPing() {
		pingTimer = null
		if (socket?.readyState !== OPEN || pongTimer !== null) {
			return
		}
		socket.send("ping")
		pongTimer = deps.setTimeout(onSilent, PONG_TIMEOUT_MS)
	}
	function onSilent() {
		clearPing()
		if (socket) {
			socket.onmessage = null
			socket.onclose = null
			socket.close()
			socket = null
		}
		setConnection("connecting")
		retry()
	}

	function connect() {
		timer = null
		const ws = new deps.WebSocket(url)
		socket = ws
		// A socket stuck connecting on a dead network needs a deadline too. Its first frame clears it.
		clearPing()
		pongTimer = deps.setTimeout(onSilent, PONG_TIMEOUT_MS)
		let heard = false
		const alive = () => {
			// The first frame, not the open: the User object may accept a socket and then fail.
			if (!heard) {
				heard = true
				attempt = 0
				setConnection("live")
			}
			heardFrame()
		}
		ws.onmessage = (event: MessageEvent<string>) => {
			if (event.data === "pong") {
				return alive() // the heartbeat answer is not a ServerMsg
			}
			const decoded = decodeFrame(event.data)
			if (Exit.isFailure(decoded)) {
				// oxlint-disable-next-line no-console -- a developer trace, like the room socket's
				return console.warn("The lobby sent a frame that does not decode", event.data)
			}
			alive()
			emit({ kind: "message", msg: decoded.value })
		}
		ws.onclose = (event) => {
			socket = null
			clearPing()
			if (event.code === CLOSE_BAD_MESSAGES) {
				return stop()
			}
			if (event.code === CLOSE_RATE_LIMITED) {
				return stop("limited")
			}
			setConnection("connecting")
			if (heard) {
				return retry()
			}
			// shortcut: one /api/me call per failed try tells a refused upgrade (401) from a down server, upgrade when the Worker sends a close code for it.
			void deps.signedIn().then((ok) => (ok ? retry() : stop()))
		}
	}

	const onVisibility = () => {
		if (deps.document.visibilityState !== "visible") {
			return
		}
		if (socket?.readyState === OPEN) {
			if (pongTimer === null) {
				clearPing()
				sendPing()
			}
			return
		}
		if (active && socket === null && timer !== null) {
			deps.clearTimeout(timer)
			connect()
		}
	}

	const open = () => {
		deps.document.addEventListener("visibilitychange", onVisibility)
		active = true
		attempt = 0
		setConnection("connecting")
		connect()
	}
	const close = () => {
		deps.document.removeEventListener("visibilitychange", onVisibility)
		active = false
		clearPing()
		if (timer !== null) {
			deps.clearTimeout(timer)
		}
		timer = null
		if (socket) {
			socket.onmessage = null
			socket.onclose = null
			socket.close()
			socket = null
		}
	}

	return {
		subscribe: (onEvent) => {
			listeners.add(onEvent)
			if (listeners.size === 1) {
				open()
			}
			return () => {
				listeners.delete(onEvent)
				if (listeners.size === 0) {
					close()
				}
			}
		},
		send: (msg) => {
			if (socket?.readyState === OPEN) {
				socket.send(encodeMsg(msg))
			}
		},
	}
}
