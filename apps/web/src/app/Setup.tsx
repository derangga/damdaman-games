import { customRules, presetRules } from "@damdaman/engine"
import { UserId } from "@damdaman/protocol"
import type { MatchSetup, Mode } from "@damdaman/protocol"
import { useAtom, useAtomValue } from "@effect/atom-solid"
import { Option, Schema } from "effect"
import { createMemo, For, Show } from "solid-js"
import type { Element } from "solid-js"
import { playSound } from "../audio/engine"
import { useFriends } from "../friends/use-friends"
import { useLobby } from "../lobby/store"
import { m } from "../paraglide/messages.js"
import { PRESET_LABELS, PRESET_LINES, PRESET_ORDER } from "../presets"
import { DAM_PENALTIES, KINGS, MODES, PROMOTIONS } from "../rule-choices"
import { settingsAtom } from "../settings/settings"
import { MiniBoard } from "../ui/MiniBoard"
import { Toggle } from "../ui/Toggle"
import { acceptingAtom } from "./accepting"
import { can, connectionMessage } from "./lobby-messages"
import { Link } from "./Link"
import { useNavigate } from "./router"
import { setupAtom } from "./setup-choices"
import type { Choice, SetupChoices } from "./setup-choices"
import { SunButton } from "./SunButton"
import "./lobby.css"
import "./setup.css"

type Rules = MatchSetup["rules"]

/** The moves before a draw, or null while the field is not a whole number from 1 to 999. */
const drawOf = (text: string): number | null => {
	const value = /^\d{1,3}$/.test(text.trim()) ? Number(text) : Number.NaN
	return value >= 1 && value <= 999 ? value : null
}

const Icon = (props: { children: Element; size?: number; width?: number }) => (
	<svg
		width={props.size ?? 22}
		height={props.size ?? 22}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width={props.width ?? 2.2}
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{props.children}
	</svg>
)

/** The icons are the ones the design draws. */
const BackIcon = () => (
	<Icon>
		<path d="M15 5l-7 7 7 7" />
	</Icon>
)
const SendIcon = () => (
	<Icon>
		<path d="M4 12l16-8-6 16-2-7z" />
	</Icon>
)
/** The design draws a magnifier here, not the play triangle the issue text names. */
const FindIcon = () => (
	<Icon>
		<circle cx="11" cy="11" r="6" />
		<path d="M20 20l-4-4" />
	</Icon>
)

/** One radio, drawn as a card. The native input stays in the page, so arrow keys and screen readers just work. `lead` replaces the round mark. */
const Radio = (props: {
	name: string
	label: string
	line: string
	checked: boolean
	onChange: () => void
	lead?: Element
	class?: string
}) => (
	<label class={props.class ?? "choice"}>
		<input
			type="radio"
			name={props.name}
			checked={props.checked}
			onChange={() => props.onChange()}
		/>
		{props.lead ?? <span class="choice-mark" aria-hidden="true" />}
		<span class="choice-text">
			<span class="choice-label">{props.label}</span>
			<span class="choice-line">{props.line}</span>
		</span>
	</label>
)

/** A stone card: a picture of the board, the label under it and a yellow check on the chosen one. */
const ModeCard = (props: {
	mode: Mode
	label: string
	line: string
	checked: boolean
	onChange: () => void
}) => {
	const settings = useAtomValue(() => settingsAtom)
	return (
		<Radio
			name="mode"
			label={props.label}
			line={props.line}
			checked={props.checked}
			onChange={() => props.onChange()}
			class={`choice choice-mode choice-mode-${props.mode}`}
			lead={
				<>
					<span class="choice-picture">
						<MiniBoard mode={props.mode} theme={settings().theme} />
					</span>
					<span class="choice-check" aria-hidden="true">
						<Icon size={18} width={3}>
							<path d="M5 12.5 10 17.5 19 7" />
						</Icon>
					</span>
				</>
			}
		/>
	)
}

/** One option with a few values, all in sight. Native radios under a legend, so arrow keys and screen readers just work. */
const Chips = <V extends string | number>(props: {
	legend: string
	name: string
	choices: ReadonlyArray<{ value: V; label: () => string }>
	value: V
	onChange: (value: V) => void
	disabled?: boolean
}) => (
	<fieldset class="chips" disabled={props.disabled ?? false}>
		<legend>{props.legend}</legend>
		<div class="chips-row">
			<For each={props.choices}>
				{(choice) => (
					<label class="chip">
						<input
							type="radio"
							name={props.name}
							checked={props.value === choice.value}
							onChange={() => props.onChange(choice.value)}
						/>
						{choice.label()}
					</label>
				)}
			</For>
		</div>
	</fieldset>
)

/** Every option of the rules, for an invite. Rules the player leaves alone stay as the chosen preset set them. */
export const CustomOptions = (props: {
	mode: Mode
	rules: Rules
	/** The text in the draw field, kept as typed so the player can clear it and type again. */
	draw: string
	onChange: (rules: Rules) => void
	onDrawChange: (text: string) => void
}) => (
	<fieldset class="custom">
		<legend>{m.setup_custom_legend()}</legend>
		{/* A fieldset cannot hold its own background: the legend would sit on its top edge. */}
		<div class="custom-card">
			<div>
				<Toggle
					label={m.setup_opt_backward()}
					checked={props.rules.backwardMove}
					onChange={(backwardMove) => props.onChange({ ...props.rules, backwardMove })}
				/>
				<Toggle
					label={m.setup_opt_must_capture()}
					checked={props.rules.mustCapture}
					onChange={(mustCapture) => props.onChange({ ...props.rules, mustCapture })}
				/>
				<Toggle
					label={m.setup_opt_must_jump()}
					checked={props.rules.mustContinueJump}
					onChange={(mustContinueJump) => props.onChange({ ...props.rules, mustContinueJump })}
				/>
			</div>
			<Chips
				legend={m.setup_opt_dam_penalty()}
				name="dam-penalty"
				choices={DAM_PENALTIES}
				value={props.rules.damPenalty}
				onChange={(damPenalty) => props.onChange({ ...props.rules, damPenalty })}
			/>
			<Chips
				legend={m.setup_opt_king()}
				name="king"
				choices={KINGS}
				value={props.rules.king}
				onChange={(king) => props.onChange({ ...props.rules, king })}
			/>
			{/* The 10-stone board has no apex. */}
			<Chips
				legend={m.setup_opt_promotion()}
				name="promotion"
				choices={PROMOTIONS}
				value={props.mode === 10 ? "farRow" : props.rules.promotionTarget}
				disabled={props.mode === 10}
				onChange={(promotionTarget) => props.onChange({ ...props.rules, promotionTarget })}
			/>
			<label class="option">
				{m.setup_opt_draw_after()}
				<input
					type="text"
					inputmode="numeric"
					value={props.draw}
					aria-invalid={drawOf(props.draw) === null ? "true" : "false"}
					aria-describedby={drawOf(props.draw) === null ? "draw-error" : undefined}
					onInput={(event) => props.onDrawChange(event.currentTarget.value)}
				/>
			</label>
			<Show when={drawOf(props.draw) === null}>
				<p id="draw-error" class="option-error">
					{m.setup_draw_error()}
				</p>
			</Show>
		</div>
	</fieldset>
)

const decodeUserId = Schema.decodeUnknownOption(UserId)

/**
 * "Playing with a friend": `/setup?to=<userId>`. The friend's card comes from the friends list. An id that is not a friend
 * (or a list that does not load) shows a short problem and Setup works as usual, for the queue.
 */
const useFriendMode = () => {
	const friends = useFriends()
	const raw = new URLSearchParams(window.location.search).get("to")
	const to = raw === null ? null : Option.getOrNull(decodeUserId(raw))
	return createMemo(() => {
		if (raw === null) {
			return { kind: "none" } as const
		}
		if (to === null) {
			return { kind: "missing", failed: false } as const
		}
		const list = friends.list()
		const friend = list?.friends.find((one) => one.userId === to)
		if (friend !== undefined) {
			return { kind: "friend", friend } as const
		}
		if (list === null && !friends.failed()) {
			return { kind: "loading" } as const
		}
		return { kind: "missing", failed: list === null } as const
	})
}

export const Setup = () => {
	const lobby = useLobby()
	const navigate = useNavigate()
	const friendMode = useFriendMode()
	const friend = createMemo(() => {
		const mode = friendMode()
		return mode.kind === "friend" ? mode.friend : null
	})
	const missing = createMemo(() => {
		const mode = friendMode()
		return mode.kind === "missing" ? mode : null
	})
	const withFriend = () => friendMode().kind === "friend" || friendMode().kind === "loading"
	const [choices, setChoices] = useAtom(() => setupAtom)
	const change = (patch: Partial<SetupChoices>) =>
		setChoices((previous) => ({ ...previous, ...patch }))

	// Custom starts from the preset the player had picked.
	const pick = (next: Choice) => {
		const { choice, mode } = choices()
		if (next === "custom" && choice !== "custom") {
			const start = presetRules(choice, mode)
			change({ choice: next, custom: start, draw: String(start.drawAfterQuietMoves) })
		} else {
			change({ choice: next })
		}
	}

	const accepting = useAtomValue(() => acceptingAtom)
	const allowed = createMemo(() =>
		can(lobby.state().status, lobby.state().connection, accepting() !== null),
	)
	const problem = createMemo(() => connectionMessage(lobby.state().connection))
	const drawValue = createMemo(() => drawOf(choices().draw))
	const rules = createMemo(() => {
		const { choice, custom, mode } = choices()
		return choice === "custom"
			? customRules({
					...custom,
					mode,
					drawAfterQuietMoves: drawValue() ?? custom.drawAfterQuietMoves,
				})
			: presetRules(choice, mode)
	})
	const customInvalid = () => choices().choice === "custom" && drawValue() === null

	return (
		<div class="setup">
			<header class="setup-header">
				<Link to="lobby" class="setup-back">
					<BackIcon />
					{/* Link takes no aria-label, so the name is text. */}
					<span class="sr-only">{m.common_back()}</span>
				</Link>
				<h1>{m.title_setup()}</h1>
			</header>

			<Show when={friend()}>
				{(one) => <p class="setup-with">{m.invite_playing_with({ name: one().name })}</p>}
			</Show>
			<Show when={missing()}>
				{(one) => (
					<p class="lobby-connection" role="status">
						{one().failed ? m.friends_failed() : m.invite_not_a_friend()}
					</p>
				)}
			</Show>

			<div class="setup-columns">
				<fieldset class="setup-group">
					<legend>{m.setup_stones_legend()}</legend>
					<div class="setup-modes">
						<For each={MODES}>
							{(item) => (
								<ModeCard
									mode={item.mode}
									label={m.stones_count({ count: item.mode })}
									line={item.line()}
									checked={choices().mode === item.mode}
									onChange={() => change({ mode: item.mode })}
								/>
							)}
						</For>
					</div>
				</fieldset>

				<div class="setup-side">
					<fieldset class="setup-group">
						<legend>{m.setup_rules_legend()}</legend>
						<For each={PRESET_ORDER}>
							{(preset) => (
								<Radio
									name="rules"
									label={PRESET_LABELS[preset]()}
									line={PRESET_LINES[preset]()}
									checked={choices().choice === preset}
									onChange={() => pick(preset)}
								/>
							)}
						</For>
						<Radio
							name="rules"
							label={PRESET_LABELS.custom()}
							line={m.setup_custom_line()}
							checked={choices().choice === "custom"}
							onChange={() => pick("custom")}
						/>
					</fieldset>

					<Show when={choices().choice === "custom"}>
						<CustomOptions
							mode={choices().mode}
							rules={choices().custom}
							draw={choices().draw}
							onChange={(next) => change({ custom: next })}
							onDrawChange={(text) => change({ draw: text })}
						/>
					</Show>

					<Link to="rules" class="setup-rules-link">
						{m.rules_link()}
					</Link>

					<Show when={problem()}>
						{(text) => (
							<p class="lobby-connection" role="status">
								{text()}
							</p>
						)}
					</Show>
					<Show when={problem() === null && !allowed().queue && !allowed().invite}>
						<p class="lobby-connection" role="status">
							{lobby.state().status === "in_match" ? m.setup_in_match() : m.setup_busy()}
						</p>
					</Show>

					<div class="setup-actions">
						<Show
							when={withFriend()}
							fallback={
								// Custom rules cannot be queued, so the way on is to pick a friend. The choices are kept.
								<Show
									when={choices().choice !== "custom"}
									fallback={
										<SunButton onClick={() => navigate("friends")}>
											<SendIcon />
											{m.setup_invite_friend()}
										</SunButton>
									}
								>
									<SunButton
										disabled={!allowed().queue}
										onClick={() => {
											const { choice, mode } = choices()
											if (choice !== "custom") {
												playSound("click")
												lobby.actions.joinQueue(mode, choice)
												navigate("lobby")
											}
										}}
									>
										<FindIcon />
										{m.setup_find()}
									</SunButton>
								</Show>
							}
						>
							<SunButton
								disabled={friend() === null || !allowed().invite || customInvalid()}
								onClick={() => {
									const one = friend()
									if (one !== null) {
										lobby.actions.sendInvite(one.userId, {
											rules: rules(),
											preset: choices().choice,
										})
										navigate("lobby")
									}
								}}
							>
								<SendIcon />
								{m.invite_send()}
							</SunButton>
						</Show>
					</div>
				</div>
			</div>
		</div>
	)
}
