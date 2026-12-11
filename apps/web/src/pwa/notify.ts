import type { InviteId, InviteIn } from "@damdaman/protocol"
import { useAtomValue } from "@effect/atom-solid"
import { createEffect, createMemo } from "solid-js"
import { setupLabel } from "../app/lobby-messages"
import { m } from "../paraglide/messages.js"
import { settingsAtom } from "../settings/settings"

/** An invite seen while the tab shows counts as seen, so it is never announced later. */
export const takeUnseen = (
	seen: Set<InviteId>,
	invites: ReadonlyArray<InviteIn>,
): ReadonlyArray<InviteIn> => {
	const fresh = invites.filter((invite) => !seen.has(invite.inviteId))
	for (const invite of fresh) {
		seen.add(invite.inviteId)
	}
	return fresh
}

/** Only a hidden tab needs one: a visible tab already shows the invite and reads it out. */
export const shouldNotify = (
	visibility: DocumentVisibilityState,
	permission: NotificationPermission | null,
	enabled: boolean,
) => enabled && visibility === "hidden" && permission === "granted"

export const notificationPermission = (): NotificationPermission | null =>
	"Notification" in globalThis ? Notification.permission : null

export const inviteNotice = (invite: InviteIn) => ({
	title: m.invite_invites_you({ name: invite.from.name }),
	body: setupLabel(invite.setup),
})

/** Kept for the page's life: a remount while the tab is hidden must not notify again. */
const seen = new Set<InviteId>()

/** Android Chrome throws on `new Notification`, so it goes through the Service Worker when one is active. */
const show = async (invite: InviteIn) => {
	try {
		const { title, body } = inviteNotice(invite)
		// The same tag replaces a notification instead of stacking one.
		const options = { body, tag: invite.inviteId }
		const registration =
			"serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined
		if (registration?.active) {
			await registration.showNotification(title, options)
			return
		}
		const notification = new Notification(title, options)
		notification.onclick = () => {
			window.focus()
			notification.close()
		}
	} catch {
		// Not every browser lets a page notify. The invite card still shows.
	}
}

export const useInviteNotifications = (invitesIn: () => ReadonlyArray<InviteIn>) => {
	const settings = useAtomValue(() => settingsAtom)
	createEffect(
		() => ({ invites: invitesIn(), enabled: settings().inviteNotifications }),
		({ invites, enabled }) => {
			for (const invite of takeUnseen(seen, invites)) {
				if (shouldNotify(document.visibilityState, notificationPermission(), enabled)) {
					void show(invite)
				}
			}
		},
	)
}

/** At most once per page load, so a player who closes the prompt is not asked on every lobby visit. */
let asked = false

/** Firefox and Safari ignore a permission request that no user gesture started, so it cannot run on mount. */
export const useAskNotifications = () => {
	const settings = useAtomValue(() => settingsAtom)
	// A memo, so the listeners are not taken off and put on again when another setting changes.
	const inviteNotifications = createMemo(() => settings().inviteNotifications)
	createEffect(inviteNotifications, (inviteNotifications) => {
		if (asked || !inviteNotifications || notificationPermission() !== "default") {
			return
		}
		const ask = () => {
			asked = true
			stop()
			void Notification.requestPermission()
		}
		const stop = () => {
			window.removeEventListener("click", ask)
			window.removeEventListener("keydown", ask)
		}
		window.addEventListener("click", ask)
		window.addEventListener("keydown", ask)
		return stop
	})
}
