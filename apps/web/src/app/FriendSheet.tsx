import type { Api, UserId } from "@damdaman/protocol"
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { fetchStats } from "../friends/api"
import type { WriteResult } from "../friends/api"
import { m } from "../paraglide/messages.js"
import { TitlePlate } from "../titles/TitlePlate"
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

/** The buttons swap places, so focus is sent after the swap. */
const focusIn = (box: () => HTMLDivElement | undefined) =>
	requestAnimationFrame(() => box()?.querySelector("button")?.focus())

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
					// They removed this player meanwhile.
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
				<Show when={ready()?.title}>
					{(title) => (
						<div class="friends-sheet-title">
							<TitlePlate title={title()} scale={0.8} />
						</div>
					)}
				</Show>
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

/** Stays in the page while closed, with the last friend in it, so the exit animation can play. */
export const FriendSheet = (props: {
	target: { readonly friend: Api.FriendWithPresence; readonly opens: number } | null
	onRemove: (userId: UserId) => Promise<WriteResult>
	onClose: () => void
}) => {
	let dialog: HTMLDialogElement | undefined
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
			{/* The padding lives here, so a click on the dialog itself is always on the backdrop. */}
			<div class="friends-sheet-inner">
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
