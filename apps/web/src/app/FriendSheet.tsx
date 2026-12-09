import type { Api, UserId } from "@damdaman/protocol"
import { useEffect, useRef, useState } from "react"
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
const RecordBlock = ({
	title,
	id,
	totals,
}: {
	title: string
	id: string
	totals: Stats["overall"] | null
}) => (
	<section className="friends-record" aria-labelledby={id}>
		<h3 id={id} className="friends-record-title">
			{title}
		</h3>
		<div className="friends-record-totals">
			{(
				[
					["win", m.history_wins],
					["loss", m.history_losses],
					["draw", m.history_draws],
				] as const
			).map(([outcome, label]) => (
				<div key={outcome} className="friends-record-total">
					<span className="friends-record-count">{totals === null ? "-" : totals[outcome]}</span>
					<span className="friends-record-label">{label()}</span>
				</div>
			))}
		</div>
	</section>
)

/** The confirmation and the Remove button take each other's place, so focus is sent after the swap. */
const focusIn = (box: { current: HTMLDivElement | null }) =>
	requestAnimationFrame(() => box.current?.querySelector("button")?.focus())

/**
 * What is inside the sheet. It mounts when the sheet opens, so each open starts with a fresh fetch, and the remove
 * confirmation starts closed. Remove asks first, inside the sheet: focus moves to the safe choice, and back to Remove
 * when the player keeps the friend.
 */
const Body = ({
	friend,
	onRemove,
	onClose,
}: {
	friend: Api.FriendWithPresence
	onRemove: (userId: UserId) => Promise<WriteResult>
	onClose: () => void
}) => {
	const navigate = useNavigate()
	const [state, setState] = useState<StatsState>({ kind: "loading" })
	const [attempt, setAttempt] = useState(0)
	const [confirming, setConfirming] = useState(false)
	const [removing, setRemoving] = useState(false)
	const [failed, setFailed] = useState(false)
	const removeButton = useRef<HTMLDivElement>(null)
	const keepButton = useRef<HTMLDivElement>(null)
	// Read through a ref: the parent's `onClose` is a new function at each render, and it must not start a new fetch.
	const closeRef = useRef(onClose)
	useEffect(() => {
		closeRef.current = onClose
	}, [onClose])

	useEffect(() => {
		let live = true
		void fetchStats(friend.userId).then((result) => {
			if (!live) {
				return
			}
			if (result.kind === "stats") {
				setState({ kind: "ready", stats: result.stats })
			} else if (result.kind === "notFriends") {
				// They removed this player meanwhile. The list is fetched again by `friends:changed`.
				closeRef.current()
			} else {
				setState({ kind: "failed" })
			}
		})
		return () => {
			live = false
		}
	}, [friend.userId, attempt])

	const remove = async () => {
		setRemoving(true)
		setFailed(false)
		const result = await onRemove(friend.userId)
		setRemoving(false)
		if (result === "ok") {
			onClose()
		} else {
			setFailed(true)
		}
	}

	const ask = () => {
		setConfirming(true)
		focusIn(keepButton)
	}
	const keep = () => {
		setConfirming(false)
		setFailed(false)
		focusIn(removeButton)
	}

	return (
		<>
			<button
				type="button"
				className="friends-sheet-close"
				aria-label={m.friends_close()}
				onClick={onClose}
			>
				<CloseIcon size={20} />
			</button>
			<div className="friends-sheet-who">
				<div className="friends-sheet-avatar">
					<Avatar name={friend.name} />
				</div>
				<h2 id="friends-sheet-title" className="friends-sheet-name">
					{friend.name}
				</h2>
				<p className="friends-username">@{friend.username}</p>
				<p className="friends-sheet-presence">
					<PresenceLabel presence={friend.presence} />
					{/* An offline friend cannot take an invite either, and Offline says so already. */}
					{friend.presence !== "offline" && !friend.invitable && (
						<span className="pill">{m.friends_busy()}</span>
					)}
				</p>
				{friend.invitable && (
					<div className="friends-sheet-invite">
						<SunButton onClick={() => navigate("setup", { search: `?to=${friend.userId}` })}>
							<PlayIcon />
							{m.invite_to_play()}
						</SunButton>
					</div>
				)}
			</div>
			{state.kind === "failed" ? (
				<div className="friends-note" role="alert">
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
			) : (
				<div className="friends-records" aria-busy={state.kind === "loading"}>
					<RecordBlock
						id="friends-record-theirs"
						title={m.friends_record_title()}
						totals={state.kind === "ready" ? state.stats.overall : null}
					/>
					<RecordBlock
						id="friends-record-versus"
						title={m.friends_versus_title()}
						totals={state.kind === "ready" ? state.stats.headToHead : null}
					/>
				</div>
			)}
			{confirming ? (
				<div className="friends-confirm" role="group" aria-labelledby="friends-confirm-title">
					<h3 id="friends-confirm-title">{m.friends_remove_title({ name: friend.name })}</h3>
					<p>{m.friends_remove_body()}</p>
					{failed && <p role="alert">{m.friends_remove_failed()}</p>}
					<div ref={keepButton} className="friends-confirm-buttons">
						{/* Focus starts on the safe choice, so a stray Enter keeps the friend. */}
						<Button.Paper disabled={removing} onClick={keep}>
							{m.friends_remove_keep()}
						</Button.Paper>
						<Button.Danger disabled={removing} onClick={() => void remove()}>
							{removing ? m.friends_removing() : m.friends_remove_confirm()}
						</Button.Danger>
					</div>
				</div>
			) : (
				<div ref={removeButton} className="friends-sheet-remove">
					{/* Quiet on purpose: the sheet is about playing together, and removing asks again first. */}
					<button type="button" className="friends-remove" onClick={ask}>
						<UserMinusIcon />
						{m.friends_remove()}
					</button>
				</div>
			)}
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
export const FriendSheet = ({
	target,
	onRemove,
	onClose,
}: {
	target: { readonly friend: Api.FriendWithPresence; readonly opens: number } | null
	onRemove: (userId: UserId) => Promise<WriteResult>
	onClose: () => void
}) => {
	const dialog = useRef<HTMLDialogElement>(null)
	// The last target, kept through the exit. Set during render, so the first frame of an opening already has its content.
	const [last, setLast] = useState(target)
	if (target !== null && target !== last) {
		setLast(target)
	}
	const shown = target ?? last
	useEffect(() => {
		const el = dialog.current
		if (!el) {
			return
		}
		if (target === null) {
			el.close()
		} else if (!el.open) {
			el.showModal()
		}
	}, [target])
	useEffect(() => {
		const el = dialog.current
		// A click on the backdrop lands on the dialog itself, not on something inside it.
		const onClick = (event: MouseEvent) => {
			if (event.target === el) {
				el?.close()
			}
		}
		el?.addEventListener("click", onClick)
		return () => el?.removeEventListener("click", onClick)
	}, [])
	return (
		<dialog
			ref={dialog}
			className="friends-sheet"
			aria-labelledby="friends-sheet-title"
			onClose={onClose}
		>
			{/* The padding and the layout live here, so a click that lands on the dialog itself is a click on the backdrop. */}
			<div className="friends-sheet-inner">
				{shown && (
					<Body key={shown.opens} friend={shown.friend} onRemove={onRemove} onClose={onClose} />
				)}
			</div>
		</dialog>
	)
}
