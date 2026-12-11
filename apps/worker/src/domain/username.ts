const MAX_LENGTH = 20
const MIN_LENGTH = 3
const FALLBACK = "player"

export const usernameBase = (source: string) => {
	const base = source
		.toLowerCase()
		.replaceAll(/[^a-z0-9_]/g, "")
		.slice(0, MAX_LENGTH)
	return base.length < MIN_LENGTH ? FALLBACK : base
}

export const withSuffix = (base: string, n: number) =>
	n <= 1 ? base : `${base.slice(0, MAX_LENGTH - String(n).length)}${n}`

export const localPart = (email: string) =>
	email.includes("@") ? email.slice(0, email.lastIndexOf("@")) : email
