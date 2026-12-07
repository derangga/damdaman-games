import { m } from "../paraglide/messages.js"
import { getLocale, locales, setLocale } from "../paraglide/runtime.js"
import type { Locale } from "../paraglide/runtime.js"
import "./language-switch.css"

/** Each language is named in itself, so a visitor who cannot read the page can still find theirs. */
const NAMES: Record<Locale, string> = { en: "English", id: "Bahasa Indonesia" }

/**
 * Picks the language of the whole app. `setLocale` saves the choice on this device and reloads the page, so every
 * string is read again in the new language. `compact` shows the short codes, EN and ID, for the landing page.
 */
export const LanguageSwitch = ({ compact = false }: { compact?: boolean }) => (
	<fieldset className="language-switch" data-compact={compact}>
		<legend className="sr-only">{m.language_label()}</legend>
		{locales.map((locale) => (
			<label key={locale} className="language-option">
				<input
					type="radio"
					name="language"
					aria-label={NAMES[locale]}
					checked={getLocale() === locale}
					onChange={() => void setLocale(locale)}
				/>
				<span lang={locale} aria-hidden="true">
					{compact ? locale.toUpperCase() : NAMES[locale]}
				</span>
			</label>
		))}
	</fieldset>
)
