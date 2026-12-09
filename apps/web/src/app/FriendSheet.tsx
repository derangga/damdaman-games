import type { Api, UserId } from "@damdaman/protocol"
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { fetchStats } from "../friends/api"
import type { WriteResult } from "../friends/api"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { CloseIcon, PlayIcon, UserMinusIcon } from "../ui/icons"
import { Avatar } from "./Avatar"
import { PresenceLabel } from "./Presence"
import { useNavigate } from "./router"
import { SunButton } from "./SunButton"
import "./friends.css"

type Stats = Api.FriendStats

type StatsState =
	| { readonly kind: "loading" | "failed" }
	| { readonly kind: "ready"; readonly stats: Stats }

/** Wins, losses and draws, in the labels the History totals use. */
const RecordBlock = (props: { title: string; id: string; totals: Stats["overall"] | null }) => (
	<section class="friends-record" aria-labelledby={props.id}>
		<h3 id={props.id} class="friends-record-title">
			{props.title}
		</h3>
		<div class="friends-record-totals">
			<For
				each={
					[
						["win", m.history_wins],
						["loss", m.history_losses],
						["draw", m.history_draws],
					] as const
				}
			>
				{([outcome, label]) => (
					<div class="friends-record-total">
						<span class="friends-record-count">{props.totals?.[outcome] ?? "-"}</span>
						<span class="friends-record-label">{label()}</span>
					</div>
				)}
			</For>
		</div>
	</section>
)

/** The confirmation and the Remove button take each other's place, so focus is sent after the swap. */
const focusIn = (box: () => HTMLDivElement | undefined) =>
	requestAnimationFrame(() => box()?.querySelector("button")?.focus())

/**
 * What is inside the sheet. It mounts when the sheet opens, so each open starts with a fresh fetch, and the remove
 * confirmation starts closed. Remove asks first, inside the sheet: focus moves to the safe choice, and back to Remove
 * when the player keeps the friend.
 */
const Body = (props: {
	friend: Api.FriendWithPresence
	onRemove: (userId: UserId) => Promise<WriteResult>
	onClose: () => void
}) => {
	const navigate = useNavigate()
	const [state, setState] = createSignal<StatsState>({ kind: "loading" })
	const [attempt, setAttempt] = createSignal(0)
	const [confirming, setConfirming] = createSignal(false)
	const [removing, setRemoving] = createSignal(false)
	const [failed, setFailed] = createSignal(false)
	let removeButton: HTMLDivElement | undefined
	let keepButton: HTMLDivElement | undefined
	// A memo, so a new `friend` object for the same player (the poll) does not start a new fetch.
	const userId = createMemo(() => props.friend.userId)
	const ready = () => {
		const current = state()
		return current.kind === "ready" ? current.stats : null
	}

	createEffect(
		() => [userId(), attempt()] as const,
		([id]) => {
			let live = true
			void fetchStats(id).then((result) => {
				if (!live) {
					return
				}
				if (result.kind === "stats") {
					setState({ kind: "ready", stats: result.stats })
				} else if (result.kind === "notFriends") {
					// They removed this player meanwhile. The list is fetched again by `friends:changed`.
					props.onClose()
				} else {
					setState({ kind: "failed" })
				}
			})
			return () => {
				live = false
			}
		},
	)

	const remove = async () => {
		setRemoving(true)
		setFailed(false)
		const result = await props.onRemove(props.friend.userId)
		setRemoving(false)
		if (result === "ok") {
			props.onClose()
		} else {
			setFailed(true)
		}
	}

	const ask = () => {
		setConfirming(true)
		focusIn(() => keepButton)
	}
	const keep = () => {
		setConfirming(false)
		setFailed(false)
		focusIn(() => removeButton)
	}

	return (
		<>
			<button
				type="button"
				class="friends-sheet-close"
				aria-label={m.friends_close()}
				onClick={() => props.onClose()}
			>
				<CloseIcon size={20} />
			</button>
			<div class="friends-sheet-who">
				<div class="friends-sheet-avatar">
					<Avatar name={props.friend.name} />
				</div>
				<h2 id="friends-sheet-title" class="friends-sheet-name">
					{props.friend.name}
				</h2>
				<p class="friends-username">@{props.friend.username}</p>
				<p class="friends-sheet-presence">
					<PresenceLabel presence={props.friend.presence} />
					{/* An offline friend cannot take an invite either, and Offline says so already. */}
					<Show when={props.friend.presence !== "offline" && !props.friend.invitable}>
						<span class="pill">{m.friends_busy()}</span>
					</Show>
				</p>
				<Show when={props.friend.invitable}>
					<div class="friends-sheet-invite">
						<SunButton onClick={() => navigate("setup", { search: `?to=${props.friend.userId}` })}>
							<PlayIcon />
							{m.invite_to_play()}
						</SunButton>
					</div>
				</Show>
			</div>
			<Show
				when={state().kind === "failed"}
				fallback={
					<div class="friends-records" aria-busy={state().kind === "loading" ? "true" : "false"}>
						<RecordBlock
							id="friends-record-theirs"
							title={m.friends_record_title()}
							totals={ready()?.overall ?? null}
						/>
						<RecordBlock
							id="friends-record-versus"
							title={m.friends_versus_title()}
							totals={ready()?.headToHead ?? null}
						/>
					</div>
				}
			>
				<div class="friends-note" role="alert">
					<p>{m.friends_stats_failed()}</p>
					<Button.Slate
						onClick={() => {
							setState({ kind: "loading" })
							setAttempt((n) => n + 1)
						}}
					>
						{m.friends_retry()}
					</Button.Slate>
				</div>
			</Show>
			<Show
				when={confirming()}
				fallback={
					<div ref={(node) => (removeButton = node)} class="friends-sheet-remove">
						{/* Quiet on purpose: the sheet is about playing together, and removing asks again first. */}
						<button type="button" class="friends-remove" onClick={ask}>
							<UserMinusIcon />
							{m.friends_remove()}
						</button>
					</div>
				}
			>
				<div class="friends-confirm" role="group" aria-labelledby="friends-confirm-title">
					<h3 id="friends-confirm-title">{m.friends_remove_title({ name: props.friend.name })}</h3>
					<p>{m.friends_remove_body()}</p>
					<Show when={failed()}>
						<p role="alert">{m.friends_remove_failed()}</p>
					</Show>
					<div ref={(node) => (keepButton = node)} class="friends-confirm-buttons">
						{/* Focus starts on the safe choice, so a stray Enter keeps the friend. */}
						<Button.Paper disabled={removing()} onClick={keep}>
							{m.friends_remove_keep()}
						</Button.Paper>
						<Button.Danger disabled={removing()} onClick={() => void remove()}>
							{removing() ? m.friends_removing() : m.friends_remove_confirm()}
						</Button.Danger>
					</div>
				</div>
			</Show>
		</>
	)
}

/**
 * A friend's profile as a modal sheet over the Friends screen: a native `<dialog>`, so Escape closes it, Tab stays
 * inside, and focus returns to the row that opened it. It stays in the page while closed, with the last friend in it,
 * so the exit can play: `target` going to null closes it, and `onClose` runs for every way it closes (Escape, the
 * close button and the backdrop). `target.opens` changes at each opening, so the body starts over. The sheet rises
 * from the bottom on a phone and fades in on a wide screen. A friend who can take an invite has "Invite to play",
 * which opens Setup for that friend.
 */
export const FriendSheet = (props: {
	target: { readonly friend: Api.FriendWithPresence; readonly opens: number } | null
	onRemove: (userId: UserId) => Promise<WriteResult>
	onClose: () => void
}) => {
	let dialog: HTMLDialogElement | undefined
	// The last target, kept through the exit, so the sheet does not empty while it closes.
	const shown = createMemo<typeof props.target>((last) => props.target ?? last ?? null)
	const closed = createMemo(() => props.target === null)
	createEffect(closed, (isClosed) => {
		if (!dialog) {
			return
		}
		if (isClosed) {
			dialog.close()
		} else if (!dialog.open) {
			dialog.showModal()
		}
	})
	onSettled(() => {
		// A click on the backdrop lands on the dialog itself, not on something inside it.
		const onClick = (event: MouseEvent) => {
			if (event.target === dialog) {
				dialog?.close()
			}
		}
		dialog?.addEventListener("click", onClick)
		return () => dialog?.removeEventListener("click", onClick)
	})
	return (
		<dialog
			ref={(node) => (dialog = node)}
			class="friends-sheet"
			aria-labelledby="friends-sheet-title"
			onClose={() => props.onClose()}
		>
			{/* The padding and the layout live here, so a click that lands on the dialog itself is a click on the backdrop. */}
			<div class="friends-sheet-inner">
				{/* `opens` changes at each opening: keyed on it, the body starts over. */}
				<Show when={shown()?.opens} keyed>
					{(_opens) => (
						<Show when={shown()}>
							{(current) => (
								<Body
									friend={current().friend}
									onRemove={(userId) => props.onRemove(userId)}
									onClose={() => props.onClose()}
								/>
							)}
						</Show>
					)}
				</Show>
			</div>
		</dialog>
	)
}
