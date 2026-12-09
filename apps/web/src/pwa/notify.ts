import type { InviteId, InviteIn } from "@damdaman/protocol"
import { useAtomValue } from "@effect/atom-solid"
import { createEffect, createMemo } from "solid-js"
import { setupLabel } from "../app/lobby-messages"
import { m } from "../paraglide/messages.js"
import { settingsAtom } from "../settings/settings"

/** The invites not seen before, and remembers all of them, so one invite is never announced twice. Seen while the tab shows counts as seen. */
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

/** Only a hidden tab needs a notification: a visible one already shows the invite and reads it out. `enabled` is the player's Settings switch. */
export const shouldNotify = (
	visibility: DocumentVisibilityState,
	permission: NotificationPermission | null,
	enabled: boolean,
) => enabled && visibility === "hidden" && permission === "granted"

/** `null` where the browser has no Notification API. */
export const notificationPermission = (): NotificationPermission | null =>
	"Notification" in globalThis ? Notification.permission : null

/** The words of an invite's notification, in the page's language. */
export const inviteNotice = (invite: InviteIn) => ({
	title: m.invite_invites_you({ name: invite.from.name }),
	body: setupLabel(invite.setup),
})

/** Kept for the page's life, not the component's: a remount while the tab is hidden must not notify again. */
const seen = new Set<InviteId>()

/**
 * Android Chrome throws on `new Notification`, so a notification goes through the Service Worker when it is
 * active; its `notificationclick` handler focuses the app. Without a worker (`vite dev`), the page shows it.
 */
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

/** Shows a notification for each new incoming invite while the tab is hidden and the player allowed them. */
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

/** Asked at most once per page load, so a player who closes the prompt is not asked on every visit to the lobby. */
let asked = false

/**
 * Asks for the permission on the player's first click or key press in the lobby. Firefox and Safari ignore a request
 * that no user gesture started, so asking on mount would do nothing there. Settings can ask again.
 */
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
