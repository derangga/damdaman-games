import { customRules, presetRules } from "@damdaman/engine"
import { UserId } from "@damdaman/protocol"
import type { MatchSetup, Mode } from "@damdaman/protocol"
import { useAtom, useAtomValue } from "@effect/atom-react"
import { Option, Schema } from "effect"
import type { ReactNode } from "react"
import { playSound } from "../audio/engine"
import { useFriends } from "../friends/use-friends"
import { useLobby } from "../lobby/store"
import { m } from "../paraglide/messages.js"
import { PRESET_LABELS, PRESET_LINES, PRESET_ORDER } from "../presets"
import { DAM_PENALTIES, KINGS, MODES, PROMOTIONS } from "../rule-choices"
import { settingsAtom } from "../settings/settings"
import { MiniBoard } from "../ui/MiniBoard"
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

const Icon = ({
	children,
	size = 22,
	width = 2.2,
}: {
	children: ReactNode
	size?: number
	width?: number
}) => (
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		strokeWidth={width}
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		{children}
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
const Radio = ({
	name,
	label,
	line,
	checked,
	onChange,
	lead,
	className = "choice",
}: {
	name: string
	label: string
	line: string
	checked: boolean
	onChange: () => void
	lead?: ReactNode
	className?: string
}) => (
	<label className={className}>
		<input type="radio" name={name} checked={checked} onChange={onChange} />
		{lead ?? <span className="choice-mark" aria-hidden="true" />}
		<span className="choice-text">
			<span className="choice-label">{label}</span>
			<span className="choice-line">{line}</span>
		</span>
	</label>
)

/** A stone card: a picture of the board, the label under it and a yellow check on the chosen one. */
const ModeCard = ({
	mode,
	label,
	line,
	checked,
	onChange,
}: {
	mode: Mode
	label: string
	line: string
	checked: boolean
	onChange: () => void
}) => {
	const { theme } = useAtomValue(settingsAtom)
	return (
		<Radio
			name="mode"
			label={label}
			line={line}
			checked={checked}
			onChange={onChange}
			className={`choice choice-mode choice-mode-${mode}`}
			lead={
				<>
					<span className="choice-picture">
						<MiniBoard mode={mode} theme={theme} />
					</span>
					<span className="choice-check" aria-hidden="true">
						<Icon size={18} width={3}>
							<path d="M5 12.5 10 17.5 19 7" />
						</Icon>
					</span>
				</>
			}
		/>
	)
}

const Toggle = ({
	label,
	checked,
	onChange,
}: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
}) => (
	<label className="option">
		<input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
		{label}
	</label>
)

/** Every option of the rules, for an invite. Rules the player leaves alone stay as the chosen preset set them. */
export const CustomOptions = ({
	mode,
	rules,
	draw,
	onChange,
	onDrawChange,
}: {
	mode: Mode
	rules: Rules
	/** The text in the draw field, kept as typed so the player can clear it and type again. */
	draw: string
	onChange: (rules: Rules) => void
	onDrawChange: (text: string) => void
}) => (
	<fieldset className="custom">
		<legend>{m.setup_custom_legend()}</legend>
		<Toggle
			label={m.setup_opt_backward()}
			checked={rules.backwardMove}
			onChange={(backwardMove) => onChange({ ...rules, backwardMove })}
		/>
		<Toggle
			label={m.setup_opt_must_capture()}
			checked={rules.mustCapture}
			onChange={(mustCapture) => onChange({ ...rules, mustCapture })}
		/>
		<Toggle
			label={m.setup_opt_must_jump()}
			checked={rules.mustContinueJump}
			onChange={(mustContinueJump) => onChange({ ...rules, mustContinueJump })}
		/>
		<label className="option">
			{m.setup_opt_dam_penalty()}
			<select
				value={rules.damPenalty}
				onChange={(event) => {
					const picked = DAM_PENALTIES.find((c) => String(c.value) === event.target.value)
					if (picked) {
						onChange({ ...rules, damPenalty: picked.value })
					}
				}}
			>
				{DAM_PENALTIES.map((c) => (
					<option key={c.value} value={c.value}>
						{c.label()}
					</option>
				))}
			</select>
		</label>
		<label className="option">
			{m.setup_opt_king()}
			<select
				value={rules.king}
				onChange={(event) => {
					const picked = KINGS.find((c) => c.value === event.target.value)
					if (picked) {
						onChange({ ...rules, king: picked.value })
					}
				}}
			>
				{KINGS.map((c) => (
					<option key={c.value} value={c.value}>
						{c.label()}
					</option>
				))}
			</select>
		</label>
		<label className="option">
			{m.setup_opt_promotion()}
			<select
				value={mode === 10 ? "farRow" : rules.promotionTarget}
				disabled={mode === 10}
				onChange={(event) => {
					const picked = PROMOTIONS.find((c) => c.value === event.target.value)
					if (picked) {
						onChange({ ...rules, promotionTarget: picked.value })
					}
				}}
			>
				{PROMOTIONS.map((c) => (
					<option key={c.value} value={c.value}>
						{c.label()}
					</option>
				))}
			</select>
		</label>
		<label className="option">
			{m.setup_opt_draw_after()}
			<input
				type="text"
				inputMode="numeric"
				value={draw}
				aria-invalid={drawOf(draw) === null}
				aria-describedby={drawOf(draw) === null ? "draw-error" : undefined}
				onChange={(event) => onDrawChange(event.target.value)}
			/>
		</label>
		{drawOf(draw) === null && (
			<p id="draw-error" className="option-error">
				{m.setup_draw_error()}
			</p>
		)}
	</fieldset>
)

const decodeUserId = Schema.decodeUnknownOption(UserId)

/**
 * "Playing with a friend": `/setup?to=<userId>`. The friend's card comes from the friends list. An id that is not a friend
 * (or a list that does not load) shows a short problem and Setup works as usual, for the queue.
 */
const useFriendMode = () => {
	const { list, failed } = useFriends()
	const raw = new URLSearchParams(window.location.search).get("to")
	if (raw === null) {
		return { kind: "none" } as const
	}
	const to = Option.getOrNull(decodeUserId(raw))
	if (to === null) {
		return { kind: "missing", failed: false } as const
	}
	const friend = list?.friends.find((one) => one.userId === to)
	if (friend !== undefined) {
		return { kind: "friend", friend } as const
	}
	if (list === null && !failed) {
		return { kind: "loading" } as const
	}
	return { kind: "missing", failed: list === null } as const
}

export const Setup = () => {
	const { state, actions } = useLobby()
	const navigate = useNavigate()
	const friendMode = useFriendMode()
	const withFriend = friendMode.kind === "friend" || friendMode.kind === "loading"
	const [{ mode, choice, custom, draw }, setChoices] = useAtom(setupAtom)
	const change = (patch: Partial<SetupChoices>) =>
		setChoices((previous) => ({ ...previous, ...patch }))

	// Custom starts from the preset the player had picked.
	const pick = (next: Choice) => {
		if (next === "custom" && choice !== "custom") {
			const start = presetRules(choice, mode)
			change({ choice: next, custom: start, draw: String(start.drawAfterQuietMoves) })
		} else {
			change({ choice: next })
		}
	}

	const accepting = useAtomValue(acceptingAtom) !== null
	const allowed = can(state.status, state.connection, accepting)
	const problem = connectionMessage(state.connection)
	const drawValue = drawOf(draw)
	const rules =
		choice === "custom"
			? customRules({
					...custom,
					mode,
					drawAfterQuietMoves: drawValue ?? custom.drawAfterQuietMoves,
				})
			: presetRules(choice, mode)
	const customInvalid = choice === "custom" && drawValue === null

	return (
		<div className="setup">
			<header className="setup-header">
				<Link to="lobby" className="setup-back">
					<BackIcon />
					{/* Link takes no aria-label, so the name is text. */}
					<span className="sr-only">{m.common_back()}</span>
				</Link>
				<h1>{m.title_setup()}</h1>
			</header>

			{friendMode.kind === "friend" && (
				<p className="setup-with">{m.invite_playing_with({ name: friendMode.friend.name })}</p>
			)}
			{friendMode.kind === "missing" && (
				<p className="lobby-connection" role="status">
					{friendMode.failed ? m.friends_failed() : m.invite_not_a_friend()}
				</p>
			)}

			<div className="setup-columns">
				<fieldset className="setup-group">
					<legend>{m.setup_stones_legend()}</legend>
					<div className="setup-modes">
						{MODES.map((item) => (
							<ModeCard
								key={item.mode}
								mode={item.mode}
								label={m.stones_count({ count: item.mode })}
								line={item.line()}
								checked={mode === item.mode}
								onChange={() => change({ mode: item.mode })}
							/>
						))}
					</div>
				</fieldset>

				<div className="setup-side">
					<fieldset className="setup-group">
						<legend>{m.setup_rules_legend()}</legend>
						{PRESET_ORDER.map((preset) => (
							<Radio
								key={preset}
								name="rules"
								label={PRESET_LABELS[preset]()}
								line={PRESET_LINES[preset]()}
								checked={choice === preset}
								onChange={() => pick(preset)}
							/>
						))}
						<Radio
							name="rules"
							label={PRESET_LABELS.custom()}
							line={m.setup_custom_line()}
							checked={choice === "custom"}
							onChange={() => pick("custom")}
						/>
					</fieldset>

					<Link to="rules" className="setup-rules-link">
						{m.rules_link()}
					</Link>

					{choice === "custom" && (
						<CustomOptions
							mode={mode}
							rules={custom}
							draw={draw}
							onChange={(rules) => change({ custom: rules })}
							onDrawChange={(text) => change({ draw: text })}
						/>
					)}

					{problem !== null && (
						<p className="lobby-connection" role="status">
							{problem}
						</p>
					)}
					{problem === null && !allowed.queue && !allowed.invite && (
						<p className="lobby-connection" role="status">
							{state.status === "in_match" ? m.setup_in_match() : m.setup_busy()}
						</p>
					)}

					<div className="setup-actions">
						{withFriend ? (
							<SunButton
								disabled={friendMode.kind !== "friend" || !allowed.invite || customInvalid}
								onClick={() => {
									if (friendMode.kind === "friend") {
										actions.sendInvite(friendMode.friend.userId, { rules, preset: choice })
										navigate("lobby")
									}
								}}
							>
								<SendIcon />
								{m.invite_send()}
							</SunButton>
						) : (
							<SunButton
								disabled={choice === "custom" || !allowed.queue}
								onClick={() => {
									if (choice !== "custom") {
										playSound("click")
										actions.joinQueue(mode, choice)
										navigate("lobby")
									}
								}}
							>
								<FindIcon />
								{m.setup_find()}
							</SunButton>
						)}
					</div>
				</div>
			</div>
		</div>
	)
}
