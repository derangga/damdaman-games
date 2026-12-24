import { ComputerLevel } from "@damdaman/protocol"
import type { Title, UserId } from "@damdaman/protocol"
import { Option, Schema } from "effect"

type Store = Pick<Storage, "getItem" | "setItem">
type Send = (level: ComputerLevel) => Promise<ReadonlyArray<Title> | null>

const decodeSaved = Schema.decodeOption(Schema.fromJsonString(Schema.Array(ComputerLevel)))
/** Null is a signed-in player whose id this visit could not load. */
const keyOf = (userId: UserId | null) => `damdaman:titles:${userId ?? "unknown"}`

export const readPending = (
	userId: UserId | null,
	storage?: Pick<Storage, "getItem">,
): ReadonlyArray<ComputerLevel> => {
	try {
		const raw = (storage ?? localStorage).getItem(keyOf(userId))
		return raw === null ? [] : Option.getOrElse(decodeSaved(raw), () => [])
	} catch {
		return []
	}
}

/** Reads again right before the write, so a send that finished meanwhile is not undone. */
const update = (
	userId: UserId | null,
	storage: Store | undefined,
	change: (levels: ReadonlyArray<ComputerLevel>) => ReadonlyArray<ComputerLevel>,
) => {
	try {
		const target = storage ?? localStorage
		target.setItem(keyOf(userId), JSON.stringify(change(readPending(userId, target))))
	} catch {
		return
	}
}

// A level unlocks one title, so one waiting entry for each is enough.
export const addPending = (userId: UserId | null, level: ComputerLevel, storage?: Store): void =>
	update(userId, storage, (levels) => (levels.includes(level) ? levels : [...levels, level]))

export const removePending = (userId: UserId, level: ComputerLevel, storage?: Store): void =>
	update(userId, storage, (levels) => levels.filter((each) => each !== level))

/** Gives the wins saved without an id to the player who turned out to be signed in. */
export const adoptPending = (userId: UserId, storage?: Store): void => {
	for (const level of readPending(null, storage)) {
		addPending(userId, level, storage)
	}
	dropUnowned(storage)
}

/** Signing out ends the visit those wins belonged to. */
export const dropUnowned = (storage?: Store): void => {
	if (readPending(null, storage).length > 0) {
		update(null, storage, () => [])
	}
}

/** Sends each win, and forgets the ones the server took. Resolves with the titles they unlocked. */
export const sendPending = async (
	userId: UserId,
	levels: ReadonlyArray<ComputerLevel>,
	send: Send,
	storage?: Store,
): Promise<ReadonlyArray<Title>> => {
	const titles: Array<Title> = []
	for (const level of levels) {
		const unlocked = await send(level)
		if (unlocked !== null) {
			removePending(userId, level, storage)
			titles.push(...unlocked)
		}
	}
	return titles
}

/** Saved before it is sent, so a closed tab or a dead network does not lose the win. A guest earns nothing. */
export const claimWin = async (
	level: ComputerLevel,
	deps: {
		readonly guest: boolean
		/** The session was alive the last time the app could ask. */
		readonly signedIn: boolean
		readonly userId: () => Promise<UserId | null>
		readonly send: Send
		readonly storage?: Store
	},
): Promise<ReadonlyArray<Title>> => {
	if (deps.guest) {
		return []
	}
	const userId = await deps.userId()
	if (userId === null) {
		if (deps.signedIn) {
			addPending(null, level, deps.storage)
		}
		return []
	}
	addPending(userId, level, deps.storage)
	return sendPending(userId, [level], deps.send, deps.storage)
}
