import { Atom } from "effect/reactivity"

export const GUEST_KEY = "damdaman.guest"

export const readGuest = (storage?: Pick<Storage, "getItem">): boolean => {
	try {
		return (storage ?? localStorage).getItem(GUEST_KEY) === "1"
	} catch {
		return false
	}
}

const write = (guest: boolean): boolean => {
	try {
		if (guest) {
			localStorage.setItem(GUEST_KEY, "1")
		} else {
			localStorage.removeItem(GUEST_KEY)
		}
		return true
	} catch {
		return false
	}
}

const listeners = new Set<() => void>()

export const clearGuest = () => {
	write(false)
	for (const listener of listeners) {
		listener()
	}
}

export const guestAtom: Atom.Writable<boolean> = Atom.keepAlive(
	Atom.writable(
		(get) => {
			const cleared = () => get.setSelf(false)
			listeners.add(cleared)
			get.addFinalizer(() => listeners.delete(cleared))
			return readGuest()
		},
		(ctx, guest: boolean) => {
			ctx.get(guestAtom)
			write(guest)
			ctx.setSelf(guest)
		},
	),
)
