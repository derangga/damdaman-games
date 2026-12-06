import { customRules, presetRules } from "@damdaman/engine"
import type { MatchSetup, Mode, PresetName } from "@damdaman/protocol"
import { useAtomValue } from "@effect/atom-react"
import { useState } from "react"
import type { ReactNode } from "react"
import { playSound } from "../audio/engine"
import { useLobby } from "../lobby/store"
import { settingsAtom } from "../settings/settings"
import { Button } from "../ui/Button"
import { MiniBoard } from "../ui/MiniBoard"
import { acceptingAtom } from "./accepting"
import { can, connectionMessage } from "./lobby-messages"
import { Link } from "./Link"
import { useNavigate } from "./router"
import { SunButton } from "./SunButton"
import "./lobby.css"
import "./setup.css"

type Choice = PresetName | "custom"
type Rules = MatchSetup["rules"]

/** The moves before a draw, or null while the field is not a whole number from 1 to 999. */
const drawOf = (text: string): number | null => {
	const value = /^\d{1,3}$/.test(text.trim()) ? Number(text) : Number.NaN
	return value >= 1 && value <= 999 ? value : null
}

const MODES: ReadonlyArray<{ mode: Mode; label: string; line: string }> = [
	{ mode: 16, label: "16 stones", line: "Full board" },
	{ mode: 10, label: "10 stones", line: "Small board" },
]

const PRESETS: ReadonlyArray<{ preset: PresetName; label: string; line: string }> = [
	{ preset: "klasik", label: "Klasik", line: "Classic rules, DAM is on" },
	{ preset: "wajib-makan", label: "Wajib makan", line: "You must capture. No DAM." },
	{ preset: "raja-terbang", label: "Raja terbang", line: "Kings fly, stones step back" },
]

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
const CustomOptions = ({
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
		<legend>Custom options</legend>
		<Toggle
			label="Stones may step backward"
			checked={rules.backwardMove}
			onChange={(backwardMove) => onChange({ ...rules, backwardMove })}
		/>
		<Toggle
			label="A player must capture"
			checked={rules.mustCapture}
			onChange={(mustCapture) => onChange({ ...rules, mustCapture })}
		/>
		<Toggle
			label="A stone must keep jumping"
			checked={rules.mustContinueJump}
			onChange={(mustContinueJump) => onChange({ ...rules, mustContinueJump })}
		/>
		<label className="option">
			DAM penalty
			<select
				value={rules.damPenalty}
				onChange={(event) => {
					const value = Number(event.target.value)
					if (value === 0 || value === 1 || value === 2 || value === 3) {
						onChange({ ...rules, damPenalty: value })
					}
				}}
			>
				<option value={0}>DAM off</option>
				<option value={1}>1 stone</option>
				<option value={2}>2 stones</option>
				<option value={3}>3 stones</option>
			</select>
		</label>
		<label className="option">
			Kings
			<select
				value={rules.king}
				onChange={(event) => {
					const value = event.target.value
					if (value === "oddSteps" || value === "flying" || value === "none") {
						onChange({ ...rules, king: value })
					}
				}}
			>
				<option value="oddSteps">Slide an odd number of points</option>
				<option value="flying">Fly any distance</option>
				<option value="none">No kings</option>
			</select>
		</label>
		<label className="option">
			A stone becomes a king on
			<select
				value={mode === 10 ? "farRow" : rules.promotionTarget}
				disabled={mode === 10}
				onChange={(event) => {
					const value = event.target.value
					if (value === "apex" || value === "farRow") {
						onChange({ ...rules, promotionTarget: value })
					}
				}}
			>
				<option value="apex">The apex</option>
				<option value="farRow">The far row</option>
			</select>
		</label>
		<label className="option">
			Draw after quiet moves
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
				Enter a whole number from 1 to 999.
			</p>
		)}
	</fieldset>
)

export const Setup = () => {
	const { state, actions } = useLobby()
	const navigate = useNavigate()
	const [mode, setMode] = useState<Mode>(16)
	const [choice, setChoice] = useState<Choice>("klasik")
	const [custom, setCustom] = useState<Rules>(() => presetRules("klasik", 16))
	const [draw, setDraw] = useState(() => String(presetRules("klasik", 16).drawAfterQuietMoves))

	// Custom starts from the preset the player had picked.
	const pick = (next: Choice) => {
		if (next === "custom" && choice !== "custom") {
			const start = presetRules(choice, mode)
			setCustom(start)
			setDraw(String(start.drawAfterQuietMoves))
		}
		setChoice(next)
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
					<span className="sr-only">Back</span>
				</Link>
				<h1>Match setup</h1>
			</header>

			<div className="setup-columns">
				<fieldset className="setup-group">
					<legend>Stones</legend>
					<div className="setup-modes">
						{MODES.map((item) => (
							<ModeCard
								key={item.mode}
								mode={item.mode}
								label={item.label}
								line={item.line}
								checked={mode === item.mode}
								onChange={() => setMode(item.mode)}
							/>
						))}
					</div>
				</fieldset>

				<div className="setup-side">
					<fieldset className="setup-group">
						<legend>Rules</legend>
						{PRESETS.map((item) => (
							<Radio
								key={item.preset}
								name="rules"
								label={item.label}
								line={item.line}
								checked={choice === item.preset}
								onChange={() => pick(item.preset)}
							/>
						))}
						<Radio
							name="rules"
							label="Custom"
							line="Custom rules are for invites only"
							checked={choice === "custom"}
							onChange={() => pick("custom")}
						/>
					</fieldset>

					{choice === "custom" && (
						<CustomOptions
							mode={mode}
							rules={custom}
							draw={draw}
							onChange={setCustom}
							onDrawChange={setDraw}
						/>
					)}

					{problem !== null && (
						<p className="lobby-connection" role="status">
							{problem}
						</p>
					)}
					{problem === null && !allowed.queue && !allowed.invite && (
						<p className="lobby-connection" role="status">
							{state.status === "in_match"
								? "You are in a match. Return to it from the lobby first."
								: "You are busy right now. Finish or leave your queue or invite in the lobby first."}
						</p>
					)}

					<div className="setup-actions">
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
							Find a match
						</SunButton>
						<Button.Paper
							disabled={!allowed.invite || customInvalid}
							onClick={() => {
								actions.sendInvite({ rules, preset: choice })
								navigate("lobby")
							}}
						>
							<SendIcon />
							Invite a friend
						</Button.Paper>
					</div>
				</div>
			</div>
		</div>
	)
}
