import { useAtom } from "@effect/atom-solid"
import { THEME_IDS } from "@damdaman/renderer"
import type { BoardTheme, StoneStyle } from "@damdaman/renderer"
import { For } from "solid-js"
import { m } from "../paraglide/messages.js"
import { BoardPreview } from "../settings/BoardPreview"
import { settingsAtom } from "../settings/settings"
import type { Settings } from "../settings/settings"
import { MiniBoard } from "../ui/MiniBoard"
import { Toggle } from "../ui/Toggle"
import { SubHeader } from "./settings-parts"
import "./settings.css"

const STONE_STYLES: ReadonlyArray<StoneStyle> = ["glossy", "paper", "random"]

export const STONE_LABELS: Record<StoneStyle, () => string> = {
	glossy: m.settings_stone_glossy,
	paper: m.settings_stone_paper,
	random: m.settings_stone_random,
}

/** The renderer names its themes in English, so the screen names them from the messages. */
export const THEME_LABELS: Record<BoardTheme, () => string> = {
	toy: m.settings_theme_toy,
	kite: m.settings_theme_kite,
	cement: m.settings_theme_cement,
	teak: m.settings_theme_teak,
	sand: m.settings_theme_sand,
	terrazzo: m.settings_theme_terrazzo,
}

const Check = () => (
	<svg
		width="18"
		height="18"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="3"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M5 12.5 10 17.5 19 7" />
	</svg>
)

/** Theme and stones, with a live preview. Saved on this device as they change, and never sent to the opponent. */
export const SettingsBoard = () => {
	const [settings, setSettings] = useAtom(() => settingsAtom)
	const change = (patch: Partial<Settings>) =>
		setSettings((previous) => ({ ...previous, ...patch }))

	return (
		<div class="settings settings-board">
			<SubHeader route="settingsBoard" />
			<BoardPreview theme={settings().theme} stoneStyle={settings().stoneStyle} />
			<div class="settings-main">
				<fieldset class="settings-group">
					<legend>{m.settings_theme_legend()}</legend>
					<div class="settings-themes">
						<For each={THEME_IDS}>
							{(id) => (
								<label class="settings-theme">
									<input
										type="radio"
										name="theme"
										checked={settings().theme === id}
										onChange={() => change({ theme: id })}
									/>
									<span class="settings-thumb" aria-hidden="true">
										<MiniBoard mode={16} theme={id} class="settings-thumb-board" />
									</span>
									<span class="settings-theme-label">{THEME_LABELS[id]()}</span>
									<span class="settings-theme-check" aria-hidden="true">
										<Check />
									</span>
								</label>
							)}
						</For>
					</div>
				</fieldset>
				<Toggle
					label={m.settings_random_theme()}
					checked={settings().randomTheme}
					onChange={(randomTheme) => change({ randomTheme })}
				/>
				<fieldset class="settings-group">
					<legend>{m.settings_stones()}</legend>
					<div class="settings-styles">
						<For each={STONE_STYLES}>
							{(style) => (
								<label class="settings-style">
									<input
										type="radio"
										name="stone-style"
										checked={settings().stoneStyle === style}
										onChange={() => change({ stoneStyle: style })}
									/>
									<Check />
									{STONE_LABELS[style]()}
								</label>
							)}
						</For>
					</div>
				</fieldset>
			</div>
		</div>
	)
}
