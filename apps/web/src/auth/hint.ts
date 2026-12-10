/**
 * Whether this browser's last `GET /api/me` said signed in. Only the first paint reads it, to open `/` on the lobby
 * without waiting for the server. It holds no identity: the session cookie still decides who the player is.
 */
const HINT_KEY = "damdaman.signedIn"

// Private mode can refuse storage, and a missing hint only costs the old wait on the landing page.
export const readSignedInHint = (): boolean => {
	try {
		return localStorage.getItem(HINT_KEY) === "1"
	} catch {
		return false
	}
}

export const markSignedIn = () => {
	try {
		localStorage.setItem(HINT_KEY, "1")
	} catch {
		// Refused storage: the next cold load waits on the landing page, as before.
	}
}

/** The landing effect in App calls it: every session ends there. */
export const clearSignedInHint = () => {
	try {
		localStorage.removeItem(HINT_KEY)
	} catch {
		// Refused storage never held a hint.
	}
}
