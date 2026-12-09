import { Username } from "@damdaman/protocol"
import type { Api, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import { useEffect, useMemo, useRef, useState } from "react"
import type { FormEvent, ReactNode } from "react"
import { searchUser } from "../auth/api"
import type { WriteResult } from "../friends/api"
import { sortByPresence } from "../friends/presence"
import { relationIn } from "../friends/relation"
import { useFriends } from "../friends/use-friends"
import type { FriendsProblem } from "../friends/use-friends"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { CheckIcon, ClockIcon, CloseIcon, SearchIcon, UserPlusIcon } from "../ui/icons"
import { Avatar } from "./Avatar"
import { FriendSheet } from "./FriendSheet"
import { PresenceLabel } from "./Presence"
import "./friends.css"

const isUsername = Schema.is(Username)

const PROBLEMS: Record<FriendsProblem, () => string> = {
	limit: m.friends_problem_limit,
	rate_limited: m.friends_problem_rate,
	failed: m.friends_problem_failed,
}

/** A player in a list: the avatar, the name and the username, then whatever the row does. */
const Person = ({
	card,
	presence,
	children,
}: {
	card: Api.UserCard
	/** A friend's presence, as a third line. Requests and search hits have none. */
	presence?: ReactNode
	children?: ReactNode
}) => (
	<>
		<Avatar name={card.name} />
		<span className="friends-who">
			<span className="friends-name">{card.name}</span>
			<span className="friends-username">@{card.username}</span>
			{presence}
		</span>
		{children}
	</>
)

type SearchState =
	| { readonly kind: "idle" | "busy" | "none" | "invalid" | "rate_limited" | "failed" }
	| { readonly kind: "hit"; readonly hit: Api.SearchHit }
	/** The request went out, or the friend was accepted: the search is done, and the player is in a list below. */
	| { readonly kind: "sent" | "accepted"; readonly name: string }

const searchNote = (state: SearchState) => {
	switch (state.kind) {
		case "none":
			return m.friends_search_none()
		case "invalid":
			return m.settings_username_invalid()
		case "rate_limited":
			return m.friends_search_rate()
		case "failed":
			return m.friends_search_failed()
		case "sent":
			return m.friends_sent_to({ name: state.name })
		case "accepted":
			return m.friends_now_friends({ name: state.name })
		default:
			return m.friends_search_hint()
	}
}

/** A round button with only an icon. `label` names it for screen readers, and shows as a tooltip with a mouse. */
const IconButton = ({
	label,
	tone,
	disabled,
	onClick,
	children,
}: {
	label: string
	tone: "accept" | "quiet"
	disabled?: boolean
	onClick: () => void
	children: ReactNode
}) => (
	<button
		type="button"
		className={`friends-icon-button friends-icon-button-${tone}`}
		aria-label={label}
		title={label}
		disabled={disabled}
		onClick={onClick}
	>
		{children}
	</button>
)

/** The note under the search: a problem in light red, a done request in full white, the hint muted. */
const noteClass = (state: SearchState) => {
	if (state.kind === "sent" || state.kind === "accepted") {
		return "friends-note friends-done"
	}
	if (state.kind === "idle" || state.kind === "busy" || state.kind === "hit") {
		return "friends-note"
	}
	return "friends-note friends-problem"
}

/**
 * The exact search. A request that goes out clears the search, and the note says who it went to: the player now
 * shows once, in the requests below, instead of twice. The query is lowercased as it is typed, as in Settings, and a query that is not a username is
 * refused here without asking the Worker, which would count it against the limit.
 */
const Search = ({
	list,
	pending,
	onAdd,
	onAccept,
}: {
	list: Api.FriendsList | null
	pending: ReadonlySet<UserId>
	onAdd: (userId: UserId) => Promise<WriteResult>
	onAccept: (userId: UserId) => Promise<WriteResult>
}) => {
	const [query, setQuery] = useState("")
	const [state, setState] = useState<SearchState>({ kind: "idle" })

	const submit = async (event?: FormEvent) => {
		event?.preventDefault()
		if (query === "" || state.kind === "busy") {
			return
		}
		if (!isUsername(query)) {
			return setState({ kind: "invalid" })
		}
		setState({ kind: "busy" })
		const found = await searchUser(query)
		if (found === null) {
			setState({ kind: "none" })
		} else if (found === "rate_limited" || found === "failed") {
			setState({ kind: found })
		} else {
			setState({ kind: "hit", hit: found })
		}
	}

	const write = async (hit: Api.SearchHit, act: typeof onAdd, done: "sent" | "accepted") => {
		if ((await act(hit.userId)) === "ok") {
			setQuery("")
			setState({ kind: done, name: hit.name })
		}
	}

	return (
		<section className="friends-block">
			<form className="friends-search" onSubmit={(event) => void submit(event)}>
				<label id="friends-search-label" htmlFor="friends-search-input" className="friends-label">
					{m.friends_search_label()}
				</label>
				<div className="friends-search-row">
					<input
						id="friends-search-input"
						className="friends-input"
						type="search"
						value={query}
						autoCapitalize="none"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						enterKeyHint="search"
						aria-invalid={state.kind === "invalid"}
						aria-describedby="friends-search-note"
						onChange={(event) => {
							setQuery(event.target.value.toLowerCase())
							setState({ kind: "idle" })
						}}
					/>
					<Button.Slate
						disabled={query === "" || state.kind === "busy"}
						onClick={() => void submit()}
					>
						<SearchIcon />
						{state.kind === "busy" ? m.friends_searching() : m.friends_search_button()}
					</Button.Slate>
				</div>
				{/* Live, so a screen reader hears "no player" and the format error. */}
				<p id="friends-search-note" className={noteClass(state)} aria-live="polite">
					{state.kind === "hit" ? "" : searchNote(state)}
				</p>
			</form>
			{state.kind === "hit" && (
				<div className="friends-row friends-hit">
					<Person card={state.hit}>
						<Relation
							relation={relationIn(list, state.hit.userId, state.hit.relation)}
							busy={pending.has(state.hit.userId)}
							onAdd={() => void write(state.hit, onAdd, "sent")}
							onAccept={() => void write(state.hit, onAccept, "accepted")}
						/>
					</Person>
				</div>
			)}
		</section>
	)
}

/** What a search result offers: Add, Accept, or a label for a request sent and a friend already. */
const Relation = ({
	relation,
	busy,
	onAdd,
	onAccept,
}: {
	relation: Api.Relation
	busy: boolean
	onAdd: () => void
	onAccept: () => void
}) => {
	switch (relation) {
		case "none":
			return (
				<Button.Paper disabled={busy} onClick={onAdd}>
					<UserPlusIcon />
					{m.friends_add()}
				</Button.Paper>
			)
		case "incoming":
			return (
				<Button.Paper disabled={busy} onClick={onAccept}>
					<CheckIcon />
					{m.common_accept()}
				</Button.Paper>
			)
		case "outgoing":
			return <RequestedTag />
		case "friends":
			return (
				<span className="pill friends-tag">
					<CheckIcon size={14} />
					{m.friends_already()}
				</span>
			)
	}
}

const RequestedTag = () => (
	<span className="pill friends-tag">
		<ClockIcon size={14} />
		{m.friends_requested()}
	</span>
)

const Requests = ({
	list,
	pending,
	onAccept,
	onDecline,
}: {
	list: Api.FriendsList
	pending: ReadonlySet<UserId>
	onAccept: (userId: UserId) => Promise<WriteResult>
	onDecline: (userId: UserId) => Promise<WriteResult>
}) => {
	if (list.incoming.length === 0 && list.outgoing.length === 0) {
		return null
	}
	return (
		<section className="friends-block" aria-labelledby="friends-requests-heading">
			<h2 id="friends-requests-heading" className="friends-heading">
				{m.friends_requests_heading()}
			</h2>
			{list.incoming.length > 0 && (
				<>
					<h3 id="friends-incoming-heading" className="friends-subheading">
						{m.friends_incoming_label()}
					</h3>
					<ul className="friends-list" aria-labelledby="friends-incoming-heading">
						{list.incoming.map((card) => (
							<li key={card.userId} className="friends-row">
								<Person card={card}>
									<span className="friends-actions">
										<IconButton
											tone="accept"
											label={m.friends_accept_label({ name: card.name })}
											disabled={pending.has(card.userId)}
											onClick={() => void onAccept(card.userId)}
										>
											<CheckIcon size={20} />
										</IconButton>
										<IconButton
											tone="quiet"
											label={m.friends_decline_label({ name: card.name })}
											disabled={pending.has(card.userId)}
											onClick={() => void onDecline(card.userId)}
										>
											<CloseIcon size={20} />
										</IconButton>
									</span>
								</Person>
							</li>
						))}
					</ul>
				</>
			)}
			{list.outgoing.length > 0 && (
				<>
					<h3 id="friends-outgoing-heading" className="friends-subheading">
						{m.friends_outgoing_label()}
					</h3>
					<ul className="friends-list" aria-labelledby="friends-outgoing-heading">
						{list.outgoing.map((card) => (
							<li key={card.userId} className="friends-row">
								<Person card={card}>
									<span className="friends-actions">
										<RequestedTag />
										<IconButton
											tone="quiet"
											label={m.friends_cancel_label({ name: card.name })}
											disabled={pending.has(card.userId)}
											onClick={() => void onDecline(card.userId)}
										>
											<CloseIcon size={20} />
										</IconButton>
									</span>
								</Person>
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	)
}

const Chevron = () => (
	<svg
		className="friends-chevron"
		width="20"
		height="20"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		strokeWidth="2.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		<path d="m9 5 7 7-7 7" />
	</svg>
)

const FriendList = ({
	friends,
	onOpen,
}: {
	friends: ReadonlyArray<Api.FriendWithPresence>
	onOpen: (card: Api.FriendWithPresence) => void
}) => (
	<section className="friends-block" aria-labelledby="friends-list-heading">
		<h2 id="friends-list-heading" className="friends-heading" tabIndex={-1}>
			{m.friends_list_heading()}
		</h2>
		{friends.length === 0 ? (
			<p className="friends-empty">{m.friends_empty()}</p>
		) : (
			<ul className="friends-list">
				{/* Online first. A friend who changes presence moves with no animation, so nothing shifts under a finger. */}
				{sortByPresence(friends).map((card) => (
					<li key={card.userId}>
						<button
							type="button"
							className="friends-row friends-open"
							aria-label={m.friends_open({ name: card.name })}
							aria-describedby={`friends-presence-${card.userId}`}
							onClick={() => onOpen(card)}
						>
							<Person
								card={card}
								presence={
									<PresenceLabel presence={card.presence} id={`friends-presence-${card.userId}`} />
								}
							>
								<Chevron />
							</Person>
						</button>
					</li>
				))}
			</ul>
		)}
	</section>
)

/** The Friends tab: an exact search, the requests, and the friends. A friend opens a sheet with their record. */
export const Friends = () => {
	const friends = useFriends()
	const { list, failed, pending, problem } = friends
	// `opens` counts the openings, so the sheet starts over each time, even for the same friend. A ref, because
	// `selected` is null between openings and cannot carry the count.
	const opens = useRef(0)
	const [selected, setSelected] = useState<{
		friend: Api.FriendWithPresence
		opens: number
	} | null>(null)
	// The sheet shows the friend as the latest list has them, so presence follows the poll. A friend who removed you
	// from their side is gone from the list: the sheet has nothing left to show.
	const open = useMemo(() => {
		const fresh = list?.friends.find((card) => card.userId === selected?.friend.userId)
		return selected && fresh ? { friend: fresh, opens: selected.opens } : null
	}, [list, selected])
	// After Remove the sheet closes on a row that is about to go. Focus goes to the list heading once the lists show it gone.
	const focusAfterRemove = useRef(false)
	useEffect(() => {
		if (focusAfterRemove.current && list !== null) {
			focusAfterRemove.current = false
			document.getElementById("friends-list-heading")?.focus()
		}
	}, [list])
	const remove = async (userId: UserId) => {
		const result = await friends.remove(userId)
		focusAfterRemove.current = result === "ok"
		return result
	}
	return (
		<div className="friends">
			<h1>{m.nav_friends()}</h1>
			<Search list={list} pending={pending} onAdd={friends.send} onAccept={friends.accept} />
			{problem !== null && (
				<p className="friends-problem friends-banner" role="alert">
					{PROBLEMS[problem]()}
				</p>
			)}
			{list === null && !failed && (
				<p className="friends-note" role="status">
					{m.friends_loading()}
				</p>
			)}
			{failed && (
				<section className="friends-note friends-banner" role="alert">
					<p>{m.friends_failed()}</p>
					<Button.Slate onClick={friends.reload}>{m.friends_retry()}</Button.Slate>
				</section>
			)}
			{list !== null && (
				<>
					<Requests
						list={list}
						pending={pending}
						onAccept={friends.accept}
						onDecline={friends.decline}
					/>
					<FriendList
						friends={list.friends}
						onOpen={(friend) => {
							opens.current += 1
							setSelected({ friend, opens: opens.current })
						}}
					/>
				</>
			)}
			<FriendSheet target={open} onRemove={remove} onClose={() => setSelected(null)} />
		</div>
	)
}
