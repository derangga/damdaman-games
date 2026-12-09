/** The longest a username can be: the `Username` schema's bound. */
const MAX_LENGTH = 20
const MIN_LENGTH = 3
const FALLBACK = "player"

/**
 * "Generate a username", the base: the source lowercased, everything outside `[a-z0-9_]` dropped, cut to 20 characters.
 * A result shorter than 3 characters is `player`. The source is an email's local part or a dev name.
 */
export const usernameBase = (source: string) => {
	const base = source
		.toLowerCase()
		.replaceAll(/[^a-z0-9_]/g, "")
		.slice(0, MAX_LENGTH)
	return base.length < MIN_LENGTH ? FALLBACK : base
}

/** The name for the nth try: `base`, then `base2`, `base3`. The base is trimmed so that the suffix still fits 20 characters. */
export const withSuffix = (base: string, n: number) =>
	n <= 1 ? base : `${base.slice(0, MAX_LENGTH - String(n).length)}${n}`

/** The part of an email before its last `@`, the base of a username. An address with no `@` is used whole. */
export const localPart = (email: string) =>
	email.includes("@") ? email.slice(0, email.lastIndexOf("@")) : email
