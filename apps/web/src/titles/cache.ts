import type { Api, Title } from "@damdaman/protocol"

let held: Api.Titles | null = null
let edits = 0
const listeners = new Set<(titles: Api.Titles) => void>()

export const titlesCache = {
	get: (): Api.Titles | null => held,
	save: (titles: Api.Titles) => {
		held = titles
	},
	wear: (title: Title | null) => {
		edits++
		if (held === null) {
			return
		}
		const { unlocked } = held
		// A title worn from the new-title card may be newer than the held list, and would show as locked.
		const missing = title !== null && !unlocked.some((each) => each.title === title)
		held = {
			unlocked: missing ? [...unlocked, { title, unlockedAt: Date.now() }] : unlocked,
			wearing: title,
		}
		for (const listener of listeners) {
			listener(held)
		}
	},
	/** A change can land after the screen that sent it closed, while a new one shows the old title. */
	onWear: (listener: (titles: Api.Titles) => void) => {
		listeners.add(listener)
		return () => void listeners.delete(listener)
	},
	/** An answer to a fetch sent before the latest edit may carry the old title. */
	edits: () => edits,
	clear: () => {
		edits++
		held = null
	},
}
