import { useAtomValue } from "@effect/atom-solid"
import { For, Show } from "solid-js"
import { m } from "../paraglide/messages.js"
import { PRESET_LABELS, PRESET_LINES, PRESET_ORDER } from "../presets"
import { settingsAtom } from "../settings/settings"
import { MiniBoard } from "../ui/MiniBoard"
import { optionRows, presetChanges, STEPS } from "./rules-content"
import type { Figure } from "./rules-content"
import "./rules.css"

/** The boards are `aria-hidden`, so the caption is their text alternative and everyone reads it. */
const FigureView = (props: { figure: Figure }) => {
	const settings = useAtomValue(() => settingsAtom)
	return (
		<figure class="rules-figure">
			<div class="rules-boards">
				<For each={props.figure.boards}>
					{(board) => (
						<div class={`rules-board rules-board-${board.mode}`}>
							<MiniBoard
								mode={board.mode}
								theme={settings().theme}
								stones={board.stones}
								path={board.path}
							/>
						</div>
					)}
				</For>
			</div>
			<figcaption>{props.figure.caption()}</figcaption>
		</figure>
	)
}

/** How to play, the three rule sets and the options of a match, in the words Setup uses. Public: it needs no session. */
export const RulesPage = () => (
	<article class="rules">
		<h1>{m.title_rules()}</h1>

		<section aria-labelledby="rules-how">
			<h2 id="rules-how">{m.rules_how_title()}</h2>
			<p>{m.rules_how_intro()}</p>
			<ol class="rules-steps">
				<For each={STEPS}>
					{(step) => (
						<li>
							<h3>{step.title()}</h3>
							<p>{step.body()}</p>
							<Show when={step.figure}>{(figure) => <FigureView figure={figure()} />}</Show>
						</li>
					)}
				</For>
			</ol>
		</section>

		<section aria-labelledby="rules-presets">
			<h2 id="rules-presets">{m.rules_presets_title()}</h2>
			<p>{m.rules_presets_intro()}</p>
			<For each={PRESET_ORDER}>
				{(preset) => {
					const changes = presetChanges(preset, 16)
					return (
						<div class="rules-card">
							<h3>{PRESET_LABELS[preset]()}</h3>
							<p>{PRESET_LINES[preset]()}</p>
							<Show
								when={changes.length > 0}
								fallback={<p class="rules-muted">{m.rules_preset_none()}</p>}
							>
								<h4>{m.rules_preset_changes()}</h4>
								<ul>
									<For each={changes}>{(change) => <li>{change.text}</li>}</For>
								</ul>
							</Show>
						</div>
					)
				}}
			</For>
		</section>

		<section aria-labelledby="rules-options">
			<h2 id="rules-options">{m.rules_options_title()}</h2>
			<p>{m.rules_options_intro()}</p>
			<For each={optionRows()}>
				{(option) => (
					<div class="rules-card">
						<h3>{option.label}</h3>
						<p>{option.help}</p>
						<Show when={option.choices.length > 0}>
							<ul class="rules-choices">
								<For each={option.choices}>{(choice) => <li>{choice}</li>}</For>
							</ul>
						</Show>
						<Show when={option.fallback}>
							{(value) => <p class="rules-muted">{m.rules_default({ value: value() })}</p>}
						</Show>
					</div>
				)}
			</For>
		</section>
	</article>
)
