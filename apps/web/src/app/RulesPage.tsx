import { useAtomValue } from "@effect/atom-react"
import { m } from "../paraglide/messages.js"
import { PRESET_LABELS, PRESET_LINES, PRESET_ORDER } from "../presets"
import { settingsAtom } from "../settings/settings"
import { MiniBoard } from "../ui/MiniBoard"
import { optionRows, presetChanges, STEPS } from "./rules-content"
import type { Figure } from "./rules-content"
import "./rules.css"

/** The boards are `aria-hidden`, so the caption is their text alternative and everyone reads it. */
const FigureView = ({ figure }: { figure: Figure }) => {
	const { theme } = useAtomValue(settingsAtom)
	return (
		<figure className="rules-figure">
			<div className="rules-boards">
				{figure.boards.map((board) => (
					<div key={board.mode} className={`rules-board rules-board-${board.mode}`}>
						<MiniBoard mode={board.mode} theme={theme} stones={board.stones} path={board.path} />
					</div>
				))}
			</div>
			<figcaption>{figure.caption()}</figcaption>
		</figure>
	)
}

/** How to play, the three rule sets and the options of a match, in the words Setup uses. Public: it needs no session. */
export const RulesPage = () => (
	<article className="rules">
		<h1>{m.title_rules()}</h1>

		<section aria-labelledby="rules-how">
			<h2 id="rules-how">{m.rules_how_title()}</h2>
			<p>{m.rules_how_intro()}</p>
			<ol className="rules-steps">
				{STEPS.map((step) => (
					<li key={step.id}>
						<h3>{step.title()}</h3>
						<p>{step.body()}</p>
						{step.figure && <FigureView figure={step.figure} />}
					</li>
				))}
			</ol>
		</section>

		<section aria-labelledby="rules-presets">
			<h2 id="rules-presets">{m.rules_presets_title()}</h2>
			<p>{m.rules_presets_intro()}</p>
			{PRESET_ORDER.map((preset) => {
				const changes = presetChanges(preset, 16)
				return (
					<div key={preset} className="rules-card">
						<h3>{PRESET_LABELS[preset]()}</h3>
						<p>{PRESET_LINES[preset]()}</p>
						{changes.length === 0 ? (
							<p className="rules-muted">{m.rules_preset_none()}</p>
						) : (
							<>
								<h4>{m.rules_preset_changes()}</h4>
								<ul>
									{changes.map((change) => (
										<li key={change.field}>{change.text}</li>
									))}
								</ul>
							</>
						)}
					</div>
				)
			})}
		</section>

		<section aria-labelledby="rules-options">
			<h2 id="rules-options">{m.rules_options_title()}</h2>
			<p>{m.rules_options_intro()}</p>
			{optionRows().map((option) => (
				<div key={option.label} className="rules-card">
					<h3>{option.label}</h3>
					<p>{option.help}</p>
					{option.choices.length > 0 && (
						<ul className="rules-choices">
							{option.choices.map((choice) => (
								<li key={choice}>{choice}</li>
							))}
						</ul>
					)}
					{option.fallback !== null && (
						<p className="rules-muted">{m.rules_default({ value: option.fallback })}</p>
					)}
				</div>
			))}
		</section>
	</article>
)
