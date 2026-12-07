import { overwriteGetLocale } from "../src/paraglide/runtime.js"
import type { Locale } from "../src/paraglide/runtime.js"

/** Runs `run` as if the page were in `locale`, then puts English back. Messages read the locale when called. */
export const inLocale = <A>(locale: Locale, run: () => A): A => {
	overwriteGetLocale(() => locale)
	try {
		return run()
	} finally {
		overwriteGetLocale(() => "en")
	}
}

/** Both languages, for a test that must hold in each. */
export const LOCALES: ReadonlyArray<Locale> = ["en", "id"]
