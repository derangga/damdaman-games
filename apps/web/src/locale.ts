import type * as RuntimeModule from "./paraglide/runtime.js"

type Runtime = Pick<typeof RuntimeModule, "getLocale" | "localStorageKey">

// Paraglide's first `getLocale()` saves what it found, which would turn the browser's language into a choice
// the player never made. So if nothing was saved before that read, nothing stays saved after it.
export const resolveLocale = (
	runtime: Runtime,
	storage: () => Pick<Storage, "getItem" | "removeItem">,
): RuntimeModule.Locale => {
	const { getLocale, localStorageKey } = runtime
	let saved: Pick<Storage, "getItem" | "removeItem"> | null = null
	let hadChoice = true
	try {
		saved = storage()
		hadChoice = saved.getItem(localStorageKey) !== null
	} catch {
		// Private mode refuses storage, so nothing is saved and there is nothing to remove.
	}
	const locale = getLocale()
	if (!hadChoice) {
		try {
			saved?.removeItem(localStorageKey)
		} catch {
			// The same refusal: nothing was written.
		}
	}
	return locale
}
