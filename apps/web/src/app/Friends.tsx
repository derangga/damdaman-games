import { Username } from "@damdaman/protocol"
import type { Api, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import { createEffect, createMemo, createSignal, For, Show, Switch, Match } from "solid-js"
import type { Element } from "solid-js"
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
const Person = (props: {
	card: Api.UserCard
	/** A friend's presence, as a third line. Requests and search hits have none. */
	presence?: Element
	children?: Element
}) => (
	<>
		<Avatar name={props.card.name} />
		<span class="friends-who">
			<span class="friends-name">{props.card.name}</span>
			<span class="friends-username">@{props.card.username}</span>
			{props.presence}
		</span>
		{props.children}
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
const IconButton = (props: {
	label: string
	tone: "accept" | "quiet"
	disabled?: boolean
	onClick: () => void
	children: Element
}) => (
	<button
		type="button"
		class={`friends-icon-button friends-icon-button-${props.tone}`}
		aria-label={props.label}
		title={props.label}
		disabled={props.disabled}
		onClick={() => props.onClick()}
	>
		{props.children}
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
const Search = (props: {
	list: Api.FriendsList | null
	pending: ReadonlySet<UserId>
	onAdd: (userId: UserId) => Promise<WriteResult>
	onAccept: (userId: UserId) => Promise<WriteResult>
}) => {
	const [query, setQuery] = createSignal("")
	const [state, setState] = createSignal<SearchState>({ kind: "idle" })
	const hit = () => {
		const current = state()
		return current.kind === "hit" ? current.hit : null
	}

	const submit = async (event?: Event) => {
		event?.preventDefault()
		const text = query()
		if (text === "" || state().kind === "busy") {
			return
		}
		if (!isUsername(text)) {
			return setState({ kind: "invalid" })
		}
		setState({ kind: "busy" })
		const found = await searchUser(text)
		if (found === null) {
			setState({ kind: "none" })
		} else if (found === "rate_limited" || found === "failed") {
			setState({ kind: found })
		} else {
			setState({ kind: "hit", hit: found })
		}
	}

	const write = async (
		found: Api.SearchHit,
		act: (userId: UserId) => Promise<WriteResult>,
		done: "sent" | "accepted",
	) => {
		if ((await act(found.userId)) === "ok") {
			setQuery("")
			setState({ kind: done, name: found.name })
		}
	}

	return (
		<section class="friends-block">
			<form class="friends-search" onSubmit={(event) => void submit(event)}>
				<label id="friends-search-label" for="friends-search-input" class="friends-label">
					{m.friends_search_label()}
				</label>
				<div class="friends-search-row">
					<input
						id="friends-search-input"
						class="friends-input"
						type="search"
						value={query()}
						autocapitalize="none"
						autocomplete="off"
						autocorrect="off"
						spellcheck="false"
						enterkeyhint="search"
						aria-invalid={state().kind === "invalid" ? "true" : "false"}
						aria-describedby="friends-search-note"
						onInput={(event) => {
							const next = event.currentTarget.value.toLowerCase()
							// Write it back: a lowercase value equal to the signal would not touch the field.
							event.currentTarget.value = next
							setQuery(next)
							setState({ kind: "idle" })
						}}
					/>
					<Button.Slate
						aria-label={m.friends_search_button()}
						title={m.friends_search_button()}
						aria-busy={state().kind === "busy" ? "true" : "false"}
						disabled={query() === "" || state().kind === "busy"}
						onClick={() => void submit()}
					>
						<SearchIcon size={22} />
					</Button.Slate>
				</div>
				{/* Live, so a screen reader hears "no player" and the format error. */}
				<p id="friends-search-note" class={noteClass(state())} aria-live="polite">
					{state().kind === "hit" ? "" : searchNote(state())}
				</p>
			</form>
			<Show when={hit()}>
				{(found) => (
					<div class="friends-row friends-hit">
						<Person card={found()}>
							<Relation
								relation={relationIn(props.list, found().userId, found().relation)}
								busy={props.pending.has(found().userId)}
								onAdd={() => void write(found(), props.onAdd, "sent")}
								onAccept={() => void write(found(), props.onAccept, "accepted")}
							/>
						</Person>
					</div>
				)}
			</Show>
		</section>
	)
}

/** What a search result offers: Add, Accept, or a label for a request sent and a friend already. */
const Relation = (props: {
	relation: Api.Relation
	busy: boolean
	onAdd: () => void
	onAccept: () => void
}) => (
	<Switch>
		<Match when={props.relation === "none"}>
			<Button.Paper disabled={props.busy} onClick={() => props.onAdd()}>
				<UserPlusIcon />
				{m.friends_add()}
			</Button.Paper>
		</Match>
		<Match when={props.relation === "incoming"}>
			<Button.Paper disabled={props.busy} onClick={() => props.onAccept()}>
				<CheckIcon />
				{m.common_accept()}
			</Button.Paper>
		</Match>
		<Match when={props.relation === "outgoing"}>
			<RequestedTag />
		</Match>
		<Match when={props.relation === "friends"}>
			<span class="pill friends-tag">
				<CheckIcon size={14} />
				{m.friends_already()}
			</span>
		</Match>
	</Switch>
)

const RequestedTag = () => (
	<span class="pill friends-tag">
		<ClockIcon size={14} />
		{m.friends_requested()}
	</span>
)

const Requests = (props: {
	list: Api.FriendsList
	pending: ReadonlySet<UserId>
	onAccept: (userId: UserId) => Promise<WriteResult>
	onDecline: (userId: UserId) => Promise<WriteResult>
}) => (
	<Show when={props.list.incoming.length > 0 || props.list.outgoing.length > 0}>
		<section class="friends-block" aria-labelledby="friends-requests-heading">
			<h2 id="friends-requests-heading" class="friends-heading">
				{m.friends_requests_heading()}
			</h2>
			<Show when={props.list.incoming.length > 0}>
				<h3 id="friends-incoming-heading" class="friends-subheading">
					{m.friends_incoming_label()}
				</h3>
				<ul class="friends-list" aria-labelledby="friends-incoming-heading">
					<For each={props.list.incoming} keyed={(row) => row.userId}>
						{(card) => (
							<li class="friends-row">
								<Person card={card()}>
									<span class="friends-actions">
										<IconButton
											tone="accept"
											label={m.friends_accept_label({ name: card().name })}
											disabled={props.pending.has(card().userId)}
											onClick={() => void props.onAccept(card().userId)}
										>
											<CheckIcon size={20} />
										</IconButton>
										<IconButton
											tone="quiet"
											label={m.friends_decline_label({ name: card().name })}
											disabled={props.pending.has(card().userId)}
											onClick={() => void props.onDecline(card().userId)}
										>
											<CloseIcon size={20} />
										</IconButton>
									</span>
								</Person>
							</li>
						)}
					</For>
				</ul>
			</Show>
			<Show when={props.list.outgoing.length > 0}>
				<h3 id="friends-outgoing-heading" class="friends-subheading">
					{m.friends_outgoing_label()}
				</h3>
				<ul class="friends-list" aria-labelledby="friends-outgoing-heading">
					<For each={props.list.outgoing} keyed={(row) => row.userId}>
						{(card) => (
							<li class="friends-row">
								<Person card={card()}>
									<span class="friends-actions">
										<RequestedTag />
										<IconButton
											tone="quiet"
											label={m.friends_cancel_label({ name: card().name })}
											disabled={props.pending.has(card().userId)}
											onClick={() => void props.onDecline(card().userId)}
										>
											<CloseIcon size={20} />
										</IconButton>
									</span>
								</Person>
							</li>
						)}
					</For>
				</ul>
			</Show>
		</section>
	</Show>
)

const Chevron = () => (
	<svg
		class="friends-chevron"
		width="20"
		height="20"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="m9 5 7 7-7 7" />
	</svg>
)

const FriendList = (props: {
	friends: ReadonlyArray<Api.FriendWithPresence>
	onOpen: (card: Api.FriendWithPresence) => void
}) => (
	<section class="friends-block" aria-labelledby="friends-list-heading">
		<h2 id="friends-list-heading" class="friends-heading" tabindex={-1}>
			{m.friends_list_heading()}
		</h2>
		<Show
			when={props.friends.length > 0}
			fallback={<p class="friends-empty">{m.friends_empty()}</p>}
		>
			<ul class="friends-list">
				{/* Online first. A friend who changes presence moves with no animation, so nothing shifts under a finger. */}
				<For each={sortByPresence(props.friends)} keyed={(row) => row.userId}>
					{(card) => (
						<li>
							<button
								type="button"
								class="friends-row friends-open"
								aria-label={m.friends_open({ name: card().name })}
								aria-describedby={`friends-presence-${card().userId}`}
								onClick={() => props.onOpen(card())}
							>
								<Person
									card={card()}
									presence={
										<PresenceLabel
											presence={card().presence}
											id={`friends-presence-${card().userId}`}
										/>
									}
								>
									<Chevron />
								</Person>
							</button>
						</li>
					)}
				</For>
			</ul>
		</Show>
	</section>
)

/** The Friends tab: an exact search, the requests, and the friends. A friend opens a sheet with their record. */
export const Friends = () => {
	const friends = useFriends()
	// `opens` counts the openings, so the sheet starts over each time, even for the same friend. A plain counter,
	// because `selected` is null between openings and cannot carry the count.
	let opens = 0
	const [selected, setSelected] = createSignal<{
		friend: Api.FriendWithPresence
		opens: number
	} | null>(null)
	// The sheet shows the friend as the latest list has them, so presence follows the poll. A friend who removed you
	// from their side is gone from the list: the sheet has nothing left to show.
	const open = createMemo(() => {
		const current = selected()
		const fresh = friends.list()?.friends.find((card) => card.userId === current?.friend.userId)
		return current && fresh ? { friend: fresh, opens: current.opens } : null
	})
	// After Remove the sheet closes on a row that is about to go. Focus goes to the list heading once the lists show it gone.
	let focusAfterRemove = false
	createEffect(
		() => friends.list(),
		(list) => {
			if (focusAfterRemove && list !== null) {
				focusAfterRemove = false
				document.getElementById("friends-list-heading")?.focus()
			}
		},
	)
	const remove = async (userId: UserId) => {
		const result = await friends.remove(userId)
		focusAfterRemove = result === "ok"
		return result
	}
	return (
		<div class="friends">
			<h1>{m.nav_friends()}</h1>
			<Search
				list={friends.list()}
				pending={friends.pending()}
				onAdd={friends.send}
				onAccept={friends.accept}
			/>
			<Show when={friends.problem()}>
				{(problem) => (
					<p class="friends-problem friends-banner" role="alert">
						{PROBLEMS[problem()]()}
					</p>
				)}
			</Show>
			<Show when={friends.list() === null && !friends.failed()}>
				<p class="friends-note" role="status">
					{m.friends_loading()}
				</p>
			</Show>
			<Show when={friends.failed()}>
				<section class="friends-note friends-banner" role="alert">
					<p>{m.friends_failed()}</p>
					<Button.Slate onClick={() => friends.reload()}>{m.friends_retry()}</Button.Slate>
				</section>
			</Show>
			<Show when={friends.list()}>
				{(list) => (
					<>
						<Requests
							list={list()}
							pending={friends.pending()}
							onAccept={friends.accept}
							onDecline={friends.decline}
						/>
						<FriendList
							friends={list().friends}
							onOpen={(friend) => {
								opens += 1
								setSelected({ friend, opens })
							}}
						/>
					</>
				)}
			</Show>
			<FriendSheet target={open()} onRemove={remove} onClose={() => setSelected(null)} />
		</div>
	)
}
