import { useAtom } from "@effect/atom-react"
import { THEME_IDS, THEMES } from "@damdaman/renderer"
import type { BoardTheme, StoneStyle } from "@damdaman/renderer"
import { useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import { closeAudio } from "../audio/engine"
import { logout } from "../auth/api"
import { disconnectLobby } from "../lobby/store"
import { BoardPreview } from "../settings/BoardPreview"
import { settingsAtom } from "../settings/settings"
import type { Settings as SettingsValue } from "../settings/settings"
import { Button } from "../ui/Button"
import { useNavigate } from "./router"
import "./settings.css"

const STONE_STYLES: ReadonlyArray<{ style: StoneStyle; label: string }> = [
	{ style: "glossy", label: "Glossy" },
	{ style: "paper", label: "Paper" },
	{ style: "random", label: "Random" },
]

/** A small picture of the theme: its frame with its line colour as a grid. */
const swatch = (theme: BoardTheme): CSSProperties => {
	const { frame, line } = THEMES[theme]
	const rule = `linear-gradient(${line.color} 2px, transparent 2px)`
	const column = `linear-gradient(90deg, ${line.color} 2px, transparent 2px)`
	return {
		backgroundColor: frame,
		backgroundImage: `${rule}, ${column}`,
		backgroundSize: "20px 20px",
	}
}

const Check = () => (
	<svg
		width="18"
		height="18"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		strokeWidth="3"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		<path d="M5 12.5 10 17.5 19 7" />
	</svg>
)

const Switch = ({
	label,
	checked,
	onChange,
}: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
}) => (
	<label className="settings-switch">
		{label}
		<input
			type="checkbox"
			role="switch"
			aria-checked={checked}
			checked={checked}
			onChange={(event) => onChange(event.target.checked)}
		/>
		<span className="settings-track" aria-hidden="true" />
	</label>
)

const Slider = ({
	label,
	value,
	onChange,
}: {
	label: string
	/** 0 to 1. */
	value: number
	onChange: (value: number) => void
}) => {
	const percent = Math.round(value * 100)
	return (
		<label className="settings-slider">
			<span className="settings-slider-head">
				{label}
				<span className="settings-percent">{percent}%</span>
			</span>
			<input
				type="range"
				min={0}
				max={100}
				step={1}
				value={percent}
				aria-valuetext={`${percent}%`}
				onChange={(event) => onChange(Number(event.target.value) / 100)}
			/>
		</label>
	)
}

/** Theme, stones and sound, saved on this device as they change, and sign out. Nothing here is sent to the opponent. */
export const Settings = () => {
	const navigate = useNavigate()
	const [settings, setSettings] = useAtom(settingsAtom)
	const change = (patch: Partial<SettingsValue>) =>
		setSettings((previous) => ({ ...previous, ...patch }))
	const [busy, setBusy] = useState(false)
	const [failed, setFailed] = useState(false)

	const alert = useRef<HTMLParagraphElement>(null)
	useEffect(() => {
		if (failed) {
			alert.current?.focus()
		}
	}, [failed])

	const signOut = async () => {
		setBusy(true)
		setFailed(false)
		const ok = await logout()
		setBusy(false)
		if (ok) {
			// Close the lobby socket, or it stays open on the old session.
			disconnectLobby()
			// The audio context ends with the session. The next tap opens a new one.
			closeAudio()
			// Replace, so Back does not return to a screen that needs a session.
			navigate("landing", { replace: true })
		} else {
			setFailed(true)
		}
	}

	return (
		<div className="settings">
			<h1>Settings</h1>
			<BoardPreview theme={settings.theme} stoneStyle={settings.stoneStyle} />
			<div className="settings-main">
				<fieldset className="settings-group">
					<legend>Board theme · only you see it</legend>
					<div className="settings-themes">
						{THEME_IDS.map((id) => (
							<label key={id} className="settings-theme">
								<input
									type="radio"
									name="theme"
									checked={settings.theme === id}
									onChange={() => change({ theme: id })}
								/>
								<span className="settings-swatch" style={swatch(id)} aria-hidden="true" />
								<span className="settings-theme-label">{THEMES[id].label}</span>
								<span className="settings-theme-check" aria-hidden="true">
									<Check />
								</span>
							</label>
						))}
					</div>
				</fieldset>
				<Switch
					label="Random theme each match"
					checked={settings.randomTheme}
					onChange={(randomTheme) => change({ randomTheme })}
				/>
				<fieldset className="settings-group">
					<legend>Stones</legend>
					<div className="settings-styles">
						{STONE_STYLES.map(({ style, label }) => (
							<label key={style} className="settings-style">
								<input
									type="radio"
									name="stone-style"
									checked={settings.stoneStyle === style}
									onChange={() => change({ stoneStyle: style })}
								/>
								<Check />
								{label}
							</label>
						))}
					</div>
				</fieldset>
				<section className="settings-sound" aria-label="Sound">
					<Slider
						label="Sound effects"
						value={settings.effectsVolume}
						onChange={(effectsVolume) => change({ effectsVolume })}
					/>
					<Slider
						label="Music"
						value={settings.musicVolume}
						onChange={(musicVolume) => change({ musicVolume })}
					/>
					<Switch
						label="Mute everything"
						checked={settings.muted}
						onChange={(muted) => change({ muted })}
					/>
				</section>
				<section className="settings-account">
					<Button.Slate disabled={busy} onClick={() => void signOut()}>
						Sign out
					</Button.Slate>
					{failed && (
						<p ref={alert} tabIndex={-1} role="alert">
							We could not sign you out, so you are still signed in. Check your connection, then try
							again.
						</p>
					)}
				</section>
			</div>
		</div>
	)
}
