import { useAtom } from "@effect/atom-react"
import { THEME_IDS, THEMES } from "@damdaman/renderer"
import type { StoneStyle } from "@damdaman/renderer"
import { useEffect, useRef, useState } from "react"
import { closeAudio } from "../audio/engine"
import { fetchMe, logout } from "../auth/api"
import type { Me } from "../auth/api"
import { disconnectLobby } from "../lobby/store"
import { notificationPermission } from "../pwa/notify"
import { BoardPreview } from "../settings/BoardPreview"
import { settingsAtom } from "../settings/settings"
import type { Settings as SettingsValue } from "../settings/settings"
import { Button } from "../ui/Button"
import { MiniBoard } from "../ui/MiniBoard"
import { Avatar } from "./Avatar"
import { useNavigate } from "./router"
import "./settings.css"

const STONE_STYLES: ReadonlyArray<{ style: StoneStyle; label: string }> = [
	{ style: "glossy", label: "Glossy" },
	{ style: "paper", label: "Paper" },
	{ style: "random", label: "Random" },
]

const PROVIDER_LABELS = { google: "Google", github: "GitHub" } as const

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
	disabled = false,
}: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
	disabled?: boolean
}) => (
	<label className="settings-switch">
		{label}
		<input
			type="checkbox"
			role="switch"
			aria-checked={checked}
			checked={checked}
			disabled={disabled}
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

/**
 * Invite notifications. The switch is the player's choice on this device. The browser's permission decides the rest,
 * and a page can neither take it back nor ask again once it is denied. Hidden where the browser has no Notification API.
 */
const Notifications = ({
	enabled,
	onChange,
}: {
	enabled: boolean
	onChange: (value: boolean) => void
}) => {
	const [permission, setPermission] = useState(notificationPermission)
	if (permission === null) {
		return null
	}
	return (
		<section className="settings-block" aria-labelledby="settings-notify-heading">
			<h2 id="settings-notify-heading" className="settings-heading">
				Notifications
			</h2>
			<div className="settings-card">
				<Switch
					label="Notify me about invites"
					checked={enabled && permission !== "denied"}
					disabled={permission === "denied"}
					onChange={onChange}
				/>
				{permission === "default" && (
					<Button.Slate
						onClick={() => {
							onChange(true)
							// A refused or closed prompt leaves the permission as it was, and the button stays.
							void Notification.requestPermission().then(() =>
								setPermission(notificationPermission()),
							)
						}}
					>
						Allow notifications
					</Button.Slate>
				)}
				{permission === "denied" && (
					<p className="settings-note">
						Your browser blocks notifications for this site. Allow them in the site settings of your
						browser, then reload the page.
					</p>
				)}
			</div>
		</section>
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

	// The name beside Sign out. A failed fetch leaves just the button.
	const [me, setMe] = useState<Me | null>(null)
	useEffect(() => {
		let live = true
		void fetchMe()
			.then((value) => {
				if (live) {
					setMe(value)
				}
			})
			.catch(() => {
				if (live) {
					setMe(null)
				}
			})
		return () => {
			live = false
		}
	}, [])

	// Sign out asks first, so a stray tap does not end the session.
	const confirm = useRef<HTMLDialogElement>(null)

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
								<span className="settings-thumb" aria-hidden="true">
									<MiniBoard mode={16} theme={id} className="settings-thumb-board" />
								</span>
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
				<section className="settings-block" aria-labelledby="settings-sound-heading">
					<h2 id="settings-sound-heading" className="settings-heading">
						Sound
					</h2>
					<div className="settings-sound">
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
					</div>
				</section>
				<Notifications
					enabled={settings.inviteNotifications}
					onChange={(inviteNotifications) => change({ inviteNotifications })}
				/>
				<section className="settings-block" aria-labelledby="settings-account-heading">
					<h2 id="settings-account-heading" className="settings-heading">
						Account
					</h2>
					<div className="settings-account">
						{me && (
							<>
								<Avatar name={me.name} />
								<span className="settings-account-who">
									<span className="settings-account-name">{me.name}</span>
									{me.provider && (
										<span className="settings-account-provider">
											Signed in with {PROVIDER_LABELS[me.provider]}
										</span>
									)}
								</span>
							</>
						)}
						<Button.Slate disabled={busy} onClick={() => confirm.current?.showModal()}>
							Sign out
						</Button.Slate>
					</div>
					{failed && (
						<p ref={alert} tabIndex={-1} role="alert">
							We could not sign you out, so you are still signed in. Check your connection, then try
							again.
						</p>
					)}
				</section>
			</div>
			{/* A modal: Escape closes it, Tab stays inside, and focus goes back to Sign out. */}
			<dialog
				ref={confirm}
				className="settings-confirm"
				aria-labelledby="settings-confirm-title"
				aria-describedby="settings-confirm-body"
			>
				<h2 id="settings-confirm-title">Sign out?</h2>
				<p id="settings-confirm-body">You will need to sign in again to play on this device.</p>
				<div className="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the session. */}
					<Button.Paper autoFocus onClick={() => confirm.current?.close()}>
						Stay signed in
					</Button.Paper>
					<Button.Slate
						onClick={() => {
							confirm.current?.close()
							void signOut()
						}}
					>
						Sign out
					</Button.Slate>
				</div>
			</dialog>
		</div>
	)
}
