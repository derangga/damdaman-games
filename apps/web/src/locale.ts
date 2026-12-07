import type * as RuntimeModule from "./paraglide/runtime.js"

type Runtime = Pick<typeof RuntimeModule, "getLocale" | "localStorageKey">

/**
 * The language of this page, read once at start-up, before any message is called.
 *
 * Paraglide's first `getLocale()` also saves what it found under `PARAGLIDE_LOCALE`. That would turn a language the
 * browser merely asked for into a choice the player never made, and a later change of browser language would be
 * ignored. So when nothing was saved before the first read, nothing stays saved after it. Only `setLocale`, from the
 * language switch, saves a choice.
 */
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
		// A browser that refuses storage (private mode) saves nothing, so there is nothing to remove.
	}
	const locale = getLocale()
	if (!hadChoice) {
		try {
			saved?.removeItem(localStorageKey)
		} catch {
			// The same refusal: the write did not happen either.
		}
	}
	return locale
}
