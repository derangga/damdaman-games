import { clearGuest } from "./guest"

/** Only lets the first paint open `/` on the lobby early. The session cookie still decides who the player is. */
const HINT_KEY = "damdaman.signedIn"

// Private mode can refuse storage. A missing hint only costs a wait on the landing page.
export const readSignedInHint = (): boolean => {
	try {
		return localStorage.getItem(HINT_KEY) === "1"
	} catch {
		return false
	}
}

export const markSignedIn = () => {
	clearGuest()
	try {
		localStorage.setItem(HINT_KEY, "1")
	} catch {
		// Refused storage: the next cold load just waits.
	}
}

export const clearSignedInHint = () => {
	try {
		localStorage.removeItem(HINT_KEY)
	} catch {
		// Refused storage never held a hint.
	}
}
