import { describe, expect, spyOn, test } from "bun:test"
import type { Seat } from "@damdaman/engine"
import { pointId, presetRules } from "@damdaman/engine"
import type {
	HistoryEntry,
	InviteId,
	InviteIn,
	InviteOut,
	PlayerCard,
	RoomId,
	UserId,
} from "@damdaman/protocol"
import { AtomRegistry } from "effect/reactivity"
import { renderToString } from "@solidjs/web"
import { AsyncData } from "../src/net/async-data"
import { defaultSetup, localSource } from "../src/match/local-source"
import type { LobbyState } from "../src/lobby/store"
import { connectMatch, serverAtom } from "../src/match/store"
import { m } from "../src/paraglide/messages.js"
import type { Lesson, PlayerStep, Progress } from "../src/tutorial/lesson"
import type { Rematch } from "../src/match/store"
import type { MatchResult, MatchView } from "../src/match/types"
import { h, within } from "./render"
import type { View } from "./render"
import { inLocale } from "./locale"
import { en, id } from "./message-files"

// The router reads `window.location` when it loads, and the screens read it when they render.
const location = { pathname: "/", search: "", href: "http://x/", origin: "http://x" }
Object.defineProperty(globalThis, "window", { value: { location }, configurable: true })
const { lobbyAtom } = await import("../src/lobby/store")
const { meCache } = await import("../src/auth/cache")
const { friendsCache } = await import("../src/friends/cache")
const { historyCache } = await import("../src/history/cache")
const { guestAtom } = await import("../src/auth/guest")
const { Settings } = await import("../src/app/Settings")
const { lastRoomAtom, requeueAtom } = await import("../src/app/room")
const { Alert } = await import("../src/app/Alert")
const { History, HistoryTotals, HistoryView } = await import("../src/app/History")
const { InviteWaitingCard } = await import("../src/app/InviteCards")
const { InviteDialog } = await import("../src/app/InviteDialog")
const { Landing } = await import("../src/app/Landing")
const { Lobby } = await import("../src/app/Lobby")
const { CouldNotConnect, FriendNoShow, PlayerNoShow, WaitingToStart } =
	await import("../src/app/MatchStart")
const { MatchHeader } = await import("../src/app/MatchHeader")
const { MatchMenu } = await import("../src/app/MatchMenu")
const { computerOfUrl, levelOfUrl, OtherTab, Skeleton } = await import("../src/app/MatchScreen")
const { PrivacyPage } = await import("../src/app/PrivacyPage")
const { ReadingFrame } = await import("../src/app/ReadingFrame")
const { Result } = await import("../src/app/Result")
const { RulesPage } = await import("../src/app/RulesPage")
const { CustomOptions, Setup } = await import("../src/app/Setup")
const { ActionBar } = await import("../src/match/ActionBar")
const { BoardView } = await import("../src/match/BoardView")
const { CapturedStones } = await import("../src/match/CapturedStones")
const { DrawControls } = await import("../src/match/DrawControls")
const { DrawPrompt } = await import("../src/match/DrawPrompt")
const { GameEndBanner } = await import("../src/match/GameEndBanner")
const { MoveList } = await import("../src/match/MoveList")
const { GuideLayer } = await import("../src/tutorial/GuideLayer")
const { LessonCard, LessonDone } = await import("../src/tutorial/LessonCard")
const { TutorialScreen } = await import("../src/app/TutorialScreen")
const { TitlesView } = await import("../src/app/SettingsTitles")
const { NewTitleCard } = await import("../src/titles/NewTitles")
const { SoundToggle } = await import("../src/match/SoundToggle")
const { OutcomeChip } = await import("../src/history/OutcomeChip")
const { AwayNote } = await import("../src/ui/AwayNote")
const { PlayerCard: PlayerCardView } = await import("../src/ui/PlayerCard")
const { TimerRing } = await import("../src/ui/TimerRing")

const userId = (letter: string) => `us_${letter.repeat(26)}` as UserId
const card = (letter: string, name: string): PlayerCard => ({
	userId: userId(letter),
	name,
	avatarUrl: null,
	connected: true,
})

/** A local match on the board, with names that are no word of either language. */
const registry = AtomRegistry.make()
const actions = connectMatch(registry, localSource(defaultSetup, "A"))
const started = registry.get(serverAtom)
if (started === null) {
	throw new Error("The local match should start with a view")
}
const view: MatchView = {
	...started,
	seats: { A: card("a", "Sekar"), B: card("b", "Dimas") },
	you: "A",
}

const now = Date.now()
const setup = { rules: presetRules("klasik", 16), preset: "klasik" } as const
const inviteIn: InviteIn = {
	inviteId: `iv_${"a".repeat(26)}` as InviteId,
	from: card("a", "Sekar"),
	setup,
	expiresAt: now + 42_000,
}
const inviteOut: InviteOut = {
	inviteId: `iv_${"b".repeat(26)}` as InviteId,
	to: card("b", "Dimas"),
	setup,
	expiresAt: now + 581_000,
}
const entry = (outcome: HistoryEntry["outcome"], n: number): HistoryEntry => ({
	roomId: `rm_${"a".repeat(25)}${String.fromCharCode(97 + n)}` as RoomId,
	mode: 16,
	preset: "klasik",
	seat: "A",
	outcome,
	reason: "resign",
	opponent: n === 0 ? null : card("b", "Dimas"),
	turns: 12,
	startedAt: now - 600_000,
	endedAt: now - 60_000 - n * 86_400_000,
})
const entries = (["win", "loss", "draw", "aborted"] as const).map(entry)

const lobbyWith = (state: Partial<LobbyState>) => {
	const lobby = AtomRegistry.make()
	lobby.set(lobbyAtom, {
		connection: "live",
		status: "idle",
		invitesIn: [],
		inviteOut: null,
		notice: null,
		matchFound: null,
		origin: null,
		friendsVersion: 0,
		...state,
	})
	return lobby
}

const asGuest = (registry = AtomRegistry.make()) => {
	registry.set(guestAtom, true)
	return registry
}

const rematchOf = (
	ready: ReadonlyArray<Seat>,
	deadline: number | null,
	closed = false,
): Rematch => ({
	ready,
	deadline,
	closed,
})
const result = (
	rematch: Rematch,
	outcome: MatchResult | { kind: "over" },
	connection: "live" | "reconnecting" = "live",
) =>
	h(Result, {
		view,
		result: outcome,
		rematch,
		titles: [],
		connection: { kind: connection },
		onRematch: () => {},
		onLeave: () => {},
	})

const noop = () => {}
const menu = (panel: "menu" | "resign", online: boolean, offered: boolean) =>
	h(MatchMenu, {
		panel,
		onPanel: noop,
		online,
		offered,
		locked: offered,
		hint: online ? "hint" : null,
		opponent: "Dimas",
		actions,
		onLeave: noop,
	})

const guide = { ring: pointId(4, 2), arrow: [pointId(4, 2), pointId(4, 3)] } as const
const turnStep: PlayerStep = {
	kind: "turn",
	path: [pointId(4, 2), pointId(4, 3)],
	text: m.tutorial_l1_forward,
	guide,
}
const lesson: Lesson = {
	title: m.tutorial_l1_title,
	stones: [],
	turn: "A",
	steps: [turnStep],
	done: m.tutorial_l1_done,
}
const lessonCard = (index: number, progress: Progress, canSkip = true) =>
	h(LessonCard, {
		lessons: [lesson, lesson, lesson, lesson],
		index,
		progress,
		canSkip,
		onSkip: noop,
	})
const lessonDone = (index: number) =>
	h(LessonDone, {
		index,
		total: 4,
		onNext: noop,
		onQuickMatch: noop,
		onComputer: noop,
		onLobby: noop,
	})

/** Every screen and piece of a screen in a state worth showing. A function, so each render reads the locale. */
const screens: ReadonlyArray<readonly [string, () => View]> = [
	["Lobby, connecting", () => h(Lobby)],
	["Lobby, live and idle", () => within(lobbyWith({}), h(Lobby))],
	["Lobby, queued", () => within(lobbyWith({ status: "queued" }), h(Lobby))],
	["Lobby, in a match", () => within(lobbyWith({ status: "in_match" }), h(Lobby))],
	[
		"Lobby, queued again after a no-show",
		() => {
			const lobby = lobbyWith({})
			lobby.set(requeueAtom, { mode: 16, preset: "klasik", missed: "Dimas", step: "pending" })
			return within(lobby, h(Lobby))
		},
	],
	[
		"waiting for the opponent",
		() =>
			h(WaitingToStart, {
				you: "Sekar",
				opponent: card("b", "Dimas"),
				missing: "them",
				seconds: 12,
			}),
	],
	[
		"waiting for this player",
		() =>
			h(WaitingToStart, {
				you: "Sekar",
				opponent: card("b", "Dimas"),
				missing: "you",
				seconds: null,
			}),
	],
	[
		"a friend did not join",
		() => h(FriendNoShow, { name: "Dimas", canInvite: true, onInvite: noop, onLeave: noop }),
	],
	["a player did not join", () => h(PlayerNoShow, { name: "Dimas", onFind: noop, onLeave: noop })],
	["this player did not connect", () => h(CouldNotConnect, { onFind: noop, onLeave: noop })],
	["Lobby, closed", () => within(lobbyWith({ connection: "closed" }), h(Lobby))],
	["Lobby, limited", () => within(lobbyWith({ connection: "limited" }), h(Lobby))],
	[
		"Lobby, waiting for a friend, with a room",
		() => {
			const lobby = lobbyWith({ status: "inviting", inviteOut })
			lobby.set(lastRoomAtom, "rm_x")
			return within(lobby, h(Lobby))
		},
	],
	[
		"invite waiting card",
		() => h(InviteWaitingCard, { invite: inviteOut, canCancel: true, onCancel: noop }),
	],
	[
		"invite dialog",
		() => within(lobbyWith({ status: "invited", invitesIn: [inviteIn] }), h(InviteDialog)),
	],
	["invite dialog, nothing held", () => within(lobbyWith({}), h(InviteDialog))],
	["Lobby, guest", () => within(asGuest(), h(Lobby))],
	["Landing", () => h(Landing)],
	["Landing, guest", () => within(asGuest(), h(Landing))],
	["Settings", () => h(Settings)],
	["Settings, guest", () => within(asGuest(), h(Settings))],
	...(
		[
			["loading", { kind: "loading" }],
			["failed", { kind: "failed" }],
			["none yet", { kind: "ready", titles: { unlocked: [], wearing: null } }],
			[
				"wearing one",
				{
					kind: "ready",
					titles: {
						unlocked: [
							{ title: "tuyul", unlockedAt: 1 },
							{ title: "buto", unlockedAt: 2 },
						],
						wearing: "tuyul",
					},
				},
			],
		] as const
	).map(
		([name, state]) =>
			[
				`Titles, ${name}`,
				() => h(TitlesView, { state, saving: false, failed: true, onWear: noop, onRetry: noop }),
			] as const,
	),
	...([false, true] as const).map(
		(worn) =>
			[
				`new title card, ${worn ? "worn" : "not worn"}`,
				() =>
					h(NewTitleCard, {
						title: "rahwana",
						worn,
						saving: false,
						failed: !worn,
						onWear: noop,
					}),
			] as const,
	),
	["Alert", () => h(Alert, { message: "x", tone: "info", onDismiss: noop })],
	["Alert, error", () => h(Alert, { message: "x", tone: "error", onDismiss: noop })],
	["Alert, no notice", () => h(Alert, { message: null, tone: "info", onDismiss: noop })],
	["Setup", () => h(Setup)],
	["Rules page in the reading frame", () => h(ReadingFrame, null, h(RulesPage))],
	["Privacy page in the reading frame", () => h(ReadingFrame, null, h(PrivacyPage))],
	[
		"Setup, custom options",
		() =>
			h(CustomOptions, {
				mode: 16,
				rules: presetRules("klasik", 16),
				draw: "",
				onChange: noop,
				onDrawChange: noop,
			}),
	],
	["History, loading", () => h(History)],
	...(
		[
			[
				"list, and a later page failed",
				AsyncData.Success({ data: { entries, nextCursor: null } }),
				"failed",
			],
			["refreshing", AsyncData.Refreshing({ data: { entries, nextCursor: null } }), "idle"],
			[
				"stale",
				AsyncData.Stale({ data: { entries, nextCursor: null }, error: "unavailable" as const }),
				"idle",
			],
			["loading", AsyncData.Loading(), "idle"],
			["failed", AsyncData.Failure({ error: "unavailable" as const }), "idle"],
		] as const
	).map(
		([name, list, more]) =>
			[
				`History, ${name}`,
				() =>
					h(HistoryView, {
						list,
						filter: null,
						hasMore: true,
						canLoadMore: true,
						moreStatus: more,
						now,
						onMore: noop,
						onRetry: noop,
						onPlay: noop,
					}),
			] as const,
	),
	...([null, "win", "loss", "draw"] as const).map(
		(filter) =>
			[
				`History, empty under ${filter ?? "all"}`,
				() =>
					h(HistoryView, {
						list: AsyncData.Success({ data: { entries: [], nextCursor: null } }),
						filter,
						hasMore: false,
						canLoadMore: false,
						moreStatus: "idle",
						now,
						onMore: noop,
						onRetry: noop,
						onPlay: noop,
					}),
			] as const,
	),
	["History totals", () => h(HistoryTotals, { totals: { win: 1, loss: 2, draw: 3 } })],
	[
		"outcome chips",
		() =>
			h(
				"div",
				null,
				entries.map((e) => h(OutcomeChip, { outcome: e.outcome })),
			),
	],
	["match header, online", () => h(MatchHeader, { title: "Klasik", online: true, onMenu: noop })],
	["match header, local", () => h(MatchHeader, { title: "Klasik", online: false, onMenu: noop })],
	[
		"match header, computer",
		() =>
			h(MatchHeader, {
				title: "Klasik",
				online: false,
				sub: m.match_sub_computer(),
				onMenu: noop,
			}),
	],
	["match menu", () => menu("menu", true, false)],
	["match menu, local", () => menu("menu", false, false)],
	["match menu, draw offered", () => menu("menu", true, true)],
	["match menu, resign", () => menu("resign", true, false)],
	["match skeleton", () => h(Skeleton, { notice: "x" })],
	["match in another tab", () => h(OtherTab, { onTakeOver: noop })],
	[
		"draw prompt and controls",
		() =>
			h("div", null, [
				h(DrawPrompt, { name: "Dimas", onAnswer: noop }),
				h(DrawControls, {
					offered: false,
					locked: false,
					onOffer: noop,
					onResign: noop,
				}),
			]),
	],
	[
		"action bar",
		() =>
			h(ActionBar, {
				view,
				actions,
				picked: null,
				onDam: noop,
				onCancelDam: noop,
			}),
	],
	[
		"action bar, picking for DAM",
		() => h(ActionBar, { view, actions, picked: 1, onDam: noop, onCancelDam: noop }),
	],
	[
		"move list, empty",
		() => h(MoveList, { moves: [], you: "A", names: { A: "Sekar", B: "Dimas" } }),
	],
	[
		"move list",
		() =>
			h(MoveList, {
				moves: [
					{ n: 1, seat: "A", text: "3,3 → 3,4", missed: true },
					{ n: 2, seat: "B", text: "DAM", missed: false },
				],
				you: "A",
				names: { A: "Sekar", B: "Dimas" },
			}),
	],
	["board", () => h(BoardView, { view, orientation: "A", actions, picks: null, onTap: noop })],
	["tutorial", () => h(TutorialScreen)],
	["lesson card, a step", () => lessonCard(1, { step: turnStep, hint: false })],
	["lesson card, a step with a hint", () => lessonCard(1, { step: turnStep, hint: true })],
	[
		"lesson card, a DAM step with a hint",
		() => lessonCard(2, { step: { kind: "dam", text: m.tutorial_l3_claim, guide }, hint: true }),
	],
	["lesson card, lesson done", () => lessonCard(1, { step: null, hint: false })],
	["lesson card, last lesson done", () => lessonCard(3, { step: null, hint: false })],
	["lesson done bar", () => lessonDone(1)],
	["lesson done bar, last lesson", () => lessonDone(3)],
	["guide layer", () => h(GuideLayer, { guide: turnStep.guide, mode: view.setup.rules.mode })],
	["sound toggle", () => h(SoundToggle)],
	[
		"captured stones",
		() =>
			h("div", null, [
				h(CapturedStones, { seat: "A", count: 0 }),
				h(CapturedStones, { seat: "A", count: 3 }),
				h(CapturedStones, { seat: "A", count: 12 }),
			]),
	],
	[
		"away note",
		() =>
			h("div", null, [
				h(AwayNote, { deadline: null }),
				h(AwayNote, { deadline: Date.now() + 9000 }),
			]),
	],
	["timer ring", () => h(TimerRing, { seconds: 12, fraction: 0.4, warning: false })],
	[
		"player cards",
		() =>
			h("div", null, [
				h(PlayerCardView, {
					seat: "A",
					name: "Sekar",
					left: 16,
					captured: null,
					clock: null,
					active: false,
					label: "x",
					away: { deadline: null },
				}),
				h(PlayerCardView, {
					seat: "B",
					name: "Dimas",
					left: 1,
					captured: null,
					clock: { seconds: 3, fraction: 0.1, warning: true },
					active: true,
					label: null,
				}),
			]),
	],
	[
		"result, win by resign",
		() => result(rematchOf([], now + 9000), { kind: "win", winner: "A", reason: "resign" }),
	],
	[
		"result, loss by timeout",
		() => result(rematchOf(["B"], now + 9000), { kind: "win", winner: "B", reason: "timeout" }),
	],
	[
		"result, no stones",
		() => result(rematchOf(["A"], now + 9000), { kind: "win", winner: "B", reason: "no_stones" }),
	],
	[
		"result, no moves",
		() => result(rematchOf([], null), { kind: "win", winner: "B", reason: "no_moves" }),
	],
	[
		"result, disconnect",
		() =>
			result(
				rematchOf(["A", "B"], now + 9000),
				{ kind: "win", winner: "A", reason: "disconnect" },
				"reconnecting",
			),
	],
	[
		"result, quiet draw",
		() => result(rematchOf([], now - 1), { kind: "draw", reason: "quiet_moves" }),
	],
	[
		"result, repetition draw",
		() => result(rematchOf([], now + 9000, true), { kind: "draw", reason: "repetition" }),
	],
	[
		"result, agreed draw",
		() => result(rematchOf([], now + 9000), { kind: "draw", reason: "agreed" }),
	],
	["result, aborted", () => result(rematchOf([], now + 9000), { kind: "aborted" })],
	["result, over", () => result(rematchOf([], now + 9000), { kind: "over" })],
	...(
		[
			["win", { kind: "win", winner: "A", reason: "no_moves" }],
			["draw", { kind: "draw", reason: "agreed" }],
			["aborted", { kind: "aborted" }],
		] as const
	).map(
		([name, outcome]) =>
			[
				`game end banner, ${name}`,
				() => h(GameEndBanner, { outcome, view, onAgain: noop }),
			] as const,
	),
	...(
		[
			["you win", { kind: "win", winner: "A", reason: "no_moves" }],
			["the computer wins", { kind: "win", winner: "B", reason: "no_moves" }],
		] as const
	).map(
		([name, outcome]) =>
			[
				`game end banner against the computer, ${name}`,
				() => h(GameEndBanner, { outcome, view, onAgain: noop, you: "A" }),
			] as const,
	),
	[
		"game end banner, over",
		() => h(GameEndBanner, { outcome: { kind: "over" }, view, onAgain: noop }),
	],
]

const unescape = (text: string) =>
	text
		.replaceAll("&#x27;", "'")
		.replaceAll("&quot;", '"')
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&")

/** What the markup tells a person: its text and its aria-labels, one per line. Other attributes are code. */
const shownBy = (markup: string) =>
	unescape(
		[
			...markup.replaceAll(/<[^>]*>/g, "\n").split("\n"),
			...[...markup.matchAll(/aria-label="([^"]*)"/g)].map((label) => label[1] ?? ""),
		].join("\n"),
	)

const asked = new Set([...id.values()].flat())
/**
 * The English the Indonesian screens must not show. A text both files share, such as a brand name, cannot tell them
 * apart. A text with a placeholder counts by its fixed parts of 4 letters or more.
 */
const english = [...en.values()]
	.flat()
	.filter((text) => !asked.has(text))
	.flatMap((text) =>
		text.includes("{")
			? text
					.split(/\{\w+\}/)
					.map((part) => part.trim())
					.filter((part) => part.length >= 4 && !asked.has(part))
			: [text],
	)

const expectNoEnglish = (shown: string, where: string) => {
	for (const text of english) {
		expect(shown, `English text "${text}" on ${where}`).not.toContain(text)
	}
}

describe("the screens under Indonesian", () => {
	for (const [name, screen] of screens) {
		test(`${name} has no English message`, () => {
			expectNoEnglish(shownBy(inLocale("id", () => renderToString(screen()))), name)
		})
	}

	test("the same screens under English do show English, so the check can fail", () => {
		const shown = shownBy(
			inLocale("en", () =>
				renderToString(
					result(rematchOf([], now + 9000), { kind: "win", winner: "A", reason: "resign" }),
				),
			),
		)
		expect(shown).toContain("You win!")
		expect(shown).toContain("Dimas")
		const indonesian = shownBy(
			inLocale("id", () =>
				renderToString(
					result(rematchOf([], now + 9000), { kind: "win", winner: "A", reason: "resign" }),
				),
			),
		)
		expect(indonesian).toContain("Kamu menang!")
		expect(indonesian).not.toContain("You win!")
	})

	test("the check fails on a leftover English message", () => {
		expect(() => expectNoEnglish("You win!", "a screen")).toThrow()
	})

	/** The card's text a player sees: the hidden copies that only size the card are left out. */
	const cardShows = (index: number, progress: Progress, canSkip = true) =>
		shownBy(
			inLocale("en", () =>
				renderToString(lessonCard(index, progress, canSkip)).replaceAll(
					/<div class="lesson-sizer"[^>]*>.*?<\/div>/g,
					"",
				),
			),
		)

	test("the lesson card names the lesson and shows the hint only when there is one", () => {
		expect(cardShows(1, { step: turnStep, hint: true })).toContain("Lesson 2 of 4")
		expect(cardShows(1, { step: turnStep, hint: true })).toContain("Try the stone with the ring.")
		expect(cardShows(1, { step: turnStep, hint: false })).not.toContain(
			"Try the stone with the ring.",
		)
		const ready = cardShows(3, { step: null, hint: false })
		expect(ready).toContain("You're ready")
		expect(ready).not.toContain("Skip tutorial")
	})

	test("the lesson card holds one height: every text it can show sits hidden in it", () => {
		const markup = inLocale("en", () =>
			renderToString(lessonCard(0, { step: turnStep, hint: false })),
		)
		expect(markup).toContain('class="lesson-sizer" aria-hidden="true"')
		expect(markup).toContain("Try the stone with the ring.")
		expect(markup).toContain("You're ready")
	})

	test("a finished lesson puts what comes next in the buttons' slot", () => {
		const shown = (index: number) =>
			shownBy(inLocale("en", () => renderToString(lessonDone(index))))
		expect(shown(1)).toContain("Lesson 2 of 4 complete")
		expect(shown(1)).toContain("Next lesson")
		expect(shown(3)).toContain("Quick match")
		expect(shown(3)).toContain("Back to lobby")
		expect(shown(3)).not.toContain("Next lesson")
	})

	test("the last lesson offers the computer beside Quick match", () => {
		const shown = (index: number) =>
			shownBy(inLocale("en", () => renderToString(lessonDone(index))))
		expect(shown(3)).toContain("Play vs computer")
		expect(shown(1)).not.toContain("Play vs computer")
	})

	test("the computer's level comes from ?level=, and a missing or unknown one is easy", () => {
		for (const [search, expected] of [
			["?vs=computer&level=hard", "hard"],
			["?vs=computer&level=medium", "medium"],
			["?vs=computer", "easy"],
			["?vs=computer&level=impossible", "easy"],
		] as const) {
			Object.assign(location, { search })
			expect(levelOfUrl(), search).toBe(expected)
		}
		Object.assign(location, { search: "" })
	})

	test("the lobby offers Play vs computer next to the tutorial", () => {
		const shown = shownBy(inLocale("en", () => renderToString(within(lobbyWith({}), h(Lobby)))))
		expect(shown).toContain("Play vs computer")
		expect(shown).toContain("Learn in 3 minutes")
	})

	test("the lobby shows the cached profile and friends on its first render, and neither once cleared", () => {
		const lobby = () =>
			shownBy(inLocale("en", () => renderToString(within(lobbyWith({}), h(Lobby)))))
		meCache.save({
			userId: userId("a"),
			name: "Sekar",
			avatarUrl: null,
			provider: null,
			username: null,
			rated: false,
			title: null,
		})
		friendsCache.save({
			friends: [{ ...card("b", "Dimas"), username: "dimas", presence: "online", invitable: true }],
			incoming: [],
			outgoing: [],
		})
		try {
			expect(lobby()).toContain("Sekar")
			expect(lobby()).toContain("Dimas")
		} finally {
			meCache.clear()
			friendsCache.clear()
		}
		expect(lobby()).not.toContain("Sekar")
		expect(lobby()).not.toContain("Dimas")
	})

	test("/match?vs=computer is the computer game, and /match alone is the one-device game", () => {
		for (const [search, expected] of [
			["?vs=computer", true],
			["", false],
			["?vs=friend", false],
		] as const) {
			Object.assign(location, { search })
			expect(computerOfUrl(), search).toBe(expected)
		}
		Object.assign(location, { search: "" })
	})

	test("against the computer, the player's win says so and the computer's win names no reason", () => {
		const banner = (winner: Seat) =>
			shownBy(
				inLocale("en", () =>
					renderToString(
						h(GameEndBanner, {
							outcome: { kind: "win", winner, reason: "no_stones" },
							view,
							onAgain: noop,
							you: "A",
						}),
					),
				),
			)
		expect(banner("A")).toContain("You win!")
		expect(banner("B")).toContain("Dimas wins")
		expect(banner("B")).not.toContain("no stones")
	})

	test("Skip is only for a first run: a player replaying the tutorial just leaves", () => {
		expect(cardShows(1, { step: turnStep, hint: false }, true)).toContain("Skip tutorial")
		expect(cardShows(1, { step: turnStep, hint: false }, false)).not.toContain("Skip tutorial")
	})

	test("preset names stay Indonesian in both languages", () => {
		for (const locale of ["en", "id"] as const) {
			const shown = shownBy(inLocale(locale, () => renderToString(h(Setup))))
			expect(shown).toContain("Klasik")
			expect(shown).toContain("Wajib makan")
			expect(shown).toContain("Raja terbang")
		}
	})
})

describe("Setup with a friend", () => {
	const setupShows = (search: string) => {
		location.search = search
		try {
			return shownBy(inLocale("en", () => renderToString(h(Setup))))
		} finally {
			location.search = ""
		}
	}

	test("?to= hides the queue button and offers Send invite", () => {
		const shown = setupShows(`?to=us_${"a".repeat(26)}`)
		expect(shown).toContain("Send invite")
		expect(shown).not.toContain("Find a match")
	})

	test("a ?to= that is not a user id shows the problem and the queue button", () => {
		const shown = setupShows("?to=nobody")
		expect(shown).toContain("This player is not on your friends list.")
		expect(shown).toContain("Find a match")
		expect(shown).not.toContain("Send invite")
	})

	test("with no ?to= Setup is the queue", () => {
		const shown = setupShows("")
		expect(shown).toContain("Find a match")
		expect(shown).not.toContain("Send invite")
	})
})

describe("guest screens", () => {
	const english = (registry: AtomRegistry.AtomRegistry, screen: View) =>
		inLocale("en", () => renderToString(within(registry, screen)))

	const lobbyRender = (registry: AtomRegistry.AtomRegistry) => {
		const history = spyOn(historyCache, "get")
		const friends = spyOn(friendsCache, "get")
		try {
			const markup = english(registry, h(Lobby))
			return {
				shown: shownBy(markup),
				useHistory: history.mock.calls.length > 0,
				useFriends: friends.mock.calls.length > 0,
				useLobby: registry.getNodes().has(lobbyAtom),
			}
		} finally {
			history.mockRestore()
			friends.mockRestore()
		}
	}

	test("the guest lobby calls no hook that fetches history or friends or opens the lobby socket", () => {
		expect(lobbyRender(AtomRegistry.make())).toMatchObject({
			useHistory: true,
			useFriends: true,
			useLobby: true,
		})
		expect(lobbyRender(asGuest())).toMatchObject({
			useHistory: false,
			useFriends: false,
			useLobby: false,
		})
	})

	test("the guest lobby shows the sign-in card in place of Play", () => {
		const { shown } = lobbyRender(asGuest())
		expect(shown).toContain("Guest")
		expect(shown).toContain("Sign in to play people online")
		expect(shown).toContain("Play vs computer")
		expect(shown).toContain("Learn in 3 minutes")
		expect(shown).not.toContain("Pick rules, then find a match")
		expect(shown).not.toContain("Welcome")
		expect(lobbyRender(AtomRegistry.make()).shown).toContain("Pick rules, then find a match")
		expect(english(asGuest(), h(Lobby))).toContain('href="/"')
	})

	test("Settings shows a guest the sign-in card in place of the account row, and no Rate us", () => {
		meCache.save({
			userId: userId("a"),
			name: "Sekar",
			avatarUrl: null,
			provider: null,
			username: null,
			rated: false,
			title: null,
		})
		try {
			const signedIn = english(AtomRegistry.make(), h(Settings))
			expect(signedIn).toContain('href="/settings/account"')
			expect(shownBy(signedIn)).toContain(m.rating_row({}, { locale: "en" }))
		} finally {
			meCache.clear()
		}
		const guest = english(asGuest(), h(Settings))
		expect(shownBy(guest)).toContain("Sign in to play people online")
		expect(guest).not.toContain('href="/settings/account"')
		expect(shownBy(guest)).not.toContain(m.rating_row({}, { locale: "en" }))
	})

	test("Landing offers to try as a guest, and to continue once the flag is set", () => {
		const fresh = shownBy(english(AtomRegistry.make(), h(Landing)))
		expect(fresh).toContain("Try as guest")
		expect(fresh).not.toContain("Continue as guest")
		const guest = shownBy(english(asGuest(), h(Landing)))
		expect(guest).toContain("Continue as guest")
		expect(guest).not.toContain("Try as guest")
	})
})
