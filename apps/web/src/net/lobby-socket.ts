import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import { Effect, Exit, Schema } from "effect"
import { runApi } from "./api"
import { RETRY_LAST_MS, RETRY_MS } from "./room-socket"

/** What the socket needs from the browser. Tests swap in fakes. */
export type LobbySocketDeps = {
	origin: string
	WebSocket: typeof WebSocket
	setTimeout: (run: () => void, ms: number) => number
	clearTimeout: (handle: number) => void
	/** A browser hides the status of a refused upgrade. After a socket that never opened, this says whether the session is still good. */
	signedIn: () => Promise<boolean>
}

export const browserDeps = (): LobbySocketDeps => ({
	origin: location.origin,
	WebSocket,
	setTimeout: (run, ms) => window.setTimeout(run, ms),
	clearTimeout: (handle) => window.clearTimeout(handle),
	signedIn,
})

/** False only when the Worker says `NotSignedIn`. A network error or any other failure is not a sign-out: the retry decides. */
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

/** `limited` is a socket the Worker refused for too many upgrades: it stays down until the player reloads. */
export type LobbyConnection = "connecting" | "live" | "closed" | "limited"

export type LobbyEvent =
	| { readonly kind: "message"; readonly msg: ServerMsg }
	| { readonly kind: "connection"; readonly state: LobbyConnection }

/** The lobby socket as the store sees it. */
export type LobbySource = {
	/** Delivers every decoded frame and every change of connection. The first subscriber opens the socket, the last one closes it. */
	subscribe: (onEvent: (event: LobbyEvent) => void) => () => void
	send: (msg: ClientMsg) => void
}

/** "Socket close codes": too many bad messages. Retrying would only send more. */
const CLOSE_BAD_MESSAGES = 1008
/** "Socket close codes": too many upgrades. Every retry counts against the limit, so none is made. */
const CLOSE_RATE_LIMITED = 4029
const OPEN = 1

const decodeFrame = Schema.decodeUnknownExit(Schema.fromJsonString(ServerMsg))
const encodeMsg = Schema.encodeSync(Schema.fromJsonString(ClientMsg))

/**
 * The lobby over a WebSocket. Every frame is decoded with `ServerMsg`. It reconnects on every drop with the room
 * socket's schedule and never gives up: the lobby stays open while the app is open. It stops for good on 1008, on 4029 and
 * when the session is gone. The server sends `lobby:status` first on every socket, so nothing is replayed.
 */
export const lobbySource = (deps: LobbySocketDeps = browserDeps()): LobbySource => {
	const url = `${deps.origin.replace(/^http/, "ws")}/ws/lobby`
	const listeners = new Set<(event: LobbyEvent) => void>()
	const emit = (event: LobbyEvent) => listeners.forEach((listener) => listener(event))
	const setConnection = (state: LobbyConnection) => emit({ kind: "connection", state })

	let socket: WebSocket | null = null
	let timer: number | null = null
	let attempt = 0 // failed tries since the last frame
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

	function connect() {
		timer = null
		const ws = new deps.WebSocket(url)
		socket = ws
		let heard = false
		ws.onmessage = (event: MessageEvent<string>) => {
			const decoded = decodeFrame(event.data)
			if (Exit.isFailure(decoded)) {
				// oxlint-disable-next-line no-console -- a developer trace, like the room socket's
				return console.warn("The lobby sent a frame that does not decode", event.data)
			}
			// The first frame, not the open: the User object may accept a socket and then fail.
			if (!heard) {
				heard = true
				attempt = 0
				setConnection("live")
			}
			emit({ kind: "message", msg: decoded.value })
		}
		ws.onclose = (event) => {
			socket = null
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

	const open = () => {
		active = true
		attempt = 0
		setConnection("connecting")
		connect()
	}
	const close = () => {
		active = false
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
