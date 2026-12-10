import { Schema } from "effect"
import { Username } from "@damdaman/protocol"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { closeAudio } from "../audio/engine"
import { deleteAccount, logout, markAccountDeleted, setUsername } from "../auth/api"
import { useMe } from "../auth/use-me"
import { disconnectLobby } from "../lobby/store"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { Avatar } from "./Avatar"
import { useNavigate } from "./router"
import { SubHeader } from "./settings-parts"
import "./settings.css"

const PROVIDER_LABELS = { google: "Google", github: "GitHub" } as const

const isUsername = Schema.is(Username)

type UsernameState = "idle" | "saving" | "saved" | "taken" | "failed"

/** The one line under the field: the format error first, then the server's answer, else the hint. */
const usernameNote = (formatError: boolean, state: UsernameState) => {
	if (formatError) {
		return m.settings_username_invalid()
	}
	if (state === "taken") {
		return m.settings_username_taken()
	}
	if (state === "failed") {
		return m.settings_username_failed()
	}
	return state === "saved" ? m.settings_username_saved() : m.settings_username_hint()
}

/**
 * The username, saved with its own button because a name is not a setting to flip: the server checks it, and another
 * player may hold it. The text is lowercased as it is typed, since a username has no capitals. The format error shows
 * after the field loses focus or on Save, never while the player is still typing "ab" on the way to "abc", and it goes
 * as soon as the text is valid. A name the server refuses shows its own message.
 */
const UsernameField = (props: {
	username: string | null
	onSaved: (username: Username) => void
}) => {
	// A memo, so a refreshed profile with the same name does not reset what the player is typing.
	const saved = createMemo(() => props.username ?? "")
	const [draft, setDraft] = createSignal(() => saved())
	const [shown, setShown] = createSignal(false)
	const [state, setState] = createSignal<UsernameState>("idle")
	const valid = () => isUsername(draft())
	const changed = () => draft() !== saved()
	const formatError = () => shown() && draft() !== "" && !valid()
	const problem = () => formatError() || state() === "taken" || state() === "failed"

	const save = async (event?: Event) => {
		event?.preventDefault()
		setShown(true)
		const text = draft()
		if (!isUsername(text) || !changed() || state() === "saving") {
			return
		}
		setState("saving")
		const result = await setUsername(text)
		if (result === "saved") {
			props.onSaved(text)
		}
		setState(result)
	}

	return (
		<form class="settings-username" onSubmit={(event) => void save(event)}>
			<label class="settings-username-label" for="settings-username">
				{m.settings_username()}
			</label>
			<div class="settings-username-row">
				<input
					id="settings-username"
					class="settings-username-input"
					value={draft()}
					autocapitalize="none"
					autocomplete="off"
					autocorrect="off"
					spellcheck="false"
					aria-invalid={formatError() || state() === "taken" ? "true" : "false"}
					aria-describedby="settings-username-note"
					onInput={(event) => {
						const next = event.currentTarget.value.toLowerCase()
						// Write it back: a lowercase value equal to the signal would not touch the field.
						event.currentTarget.value = next
						setDraft(next)
						setState("idle")
					}}
					onBlur={() => setShown(true)}
				/>
				<Button.Slate
					disabled={!valid() || !changed() || state() === "saving"}
					onClick={() => void save()}
				>
					{state() === "saving" ? m.settings_username_saving() : m.settings_username_save()}
				</Button.Slate>
			</div>
			{/* Live, so a screen reader hears the answer to Save and the format error. */}
			<p
				id="settings-username-note"
				class={
					problem() ? "settings-username-note settings-username-problem" : "settings-username-note"
				}
				aria-live="polite"
			>
				{usernameNote(formatError(), state())}
			</p>
		</form>
	)
}

/** Who is signed in, the username, Sign out and Delete account. */
export const SettingsAccount = () => {
	const navigate = useNavigate()
	const [busy, setBusy] = createSignal(false)
	const [failed, setFailed] = createSignal(false)

	// Who is signed in. With no profile to show, there are just the buttons.
	const { me, saveUsername } = useMe()

	// Sign out and Delete account ask first, so a stray tap does not end the session or the account.
	let signOutDialog: HTMLDialogElement | undefined
	let deleteDialog: HTMLDialogElement | undefined
	const [deleteProblem, setDeleteProblem] = createSignal<"in_match" | "failed" | null>(null)

	let alertText: HTMLParagraphElement | undefined
	let deleteAlertText: HTMLParagraphElement | undefined
	createEffect(failed, (isFailed) => {
		if (isFailed) {
			alertText?.focus()
		}
	})
	createEffect(deleteProblem, (problem) => {
		if (problem !== null) {
			deleteAlertText?.focus()
		}
	})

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

	// The dialog stays open while the request runs, so the press is answered at once and Escape cannot hide it.
	const [deleting, setDeleting] = createSignal(false)
	const removeAccount = async () => {
		setBusy(true)
		setDeleting(true)
		setDeleteProblem(null)
		const result = await deleteAccount()
		setBusy(false)
		setDeleting(false)
		deleteDialog?.close()
		if (result === "deleted") {
			// Like sign out: the session is gone, so close the lobby socket and the audio context.
			disconnectLobby()
			closeAudio()
			markAccountDeleted()
			navigate("landing", { replace: true })
		} else {
			setDeleteProblem(result)
		}
	}

	return (
		<div class="settings">
			<SubHeader route="settingsAccount" />
			<Show when={me()}>
				{(current) => (
					<>
						<div class="settings-account">
							<Avatar name={current().name} />
							<span class="settings-account-who">
								<span class="settings-account-name">{current().name}</span>
								<Show when={current().provider}>
									{(provider) => (
										<span class="settings-account-provider">
											{m.settings_signed_in_with({ provider: PROVIDER_LABELS[provider()] })}
										</span>
									)}
								</Show>
							</span>
						</div>
						<UsernameField username={current().username} onSaved={saveUsername} />
					</>
				)}
			</Show>
			<div class="settings-signout">
				<Button.Slate disabled={busy()} onClick={() => signOutDialog?.showModal()}>
					{m.settings_sign_out()}
				</Button.Slate>
			</div>
			<Show when={failed()}>
				<p ref={(node) => (alertText = node)} tabindex={-1} role="alert">
					{m.settings_sign_out_failed()}
				</p>
			</Show>
			<div class="settings-delete">
				<span class="settings-delete-text">
					<span class="settings-delete-name">{m.settings_delete()}</span>
					<span class="settings-delete-hint">{m.settings_delete_hint()}</span>
				</span>
				<Button.Slate
					disabled={busy()}
					aria-label={m.settings_delete()}
					onClick={() => deleteDialog?.showModal()}
				>
					{m.settings_delete_button()}
				</Button.Slate>
			</div>
			<Show when={deleteProblem()}>
				{(problem) => (
					<p ref={(node) => (deleteAlertText = node)} tabindex={-1} role="alert">
						{problem() === "in_match" ? m.settings_delete_in_match() : m.settings_delete_failed()}
					</p>
				)}
			</Show>
			{/* A modal: Escape closes it, Tab stays inside, and focus goes back to Sign out. */}
			<dialog
				ref={(node) => (signOutDialog = node)}
				class="settings-confirm"
				aria-labelledby="settings-confirm-title"
				aria-describedby="settings-confirm-body"
			>
				<h2 id="settings-confirm-title">{m.settings_sign_out_title()}</h2>
				<p id="settings-confirm-body">{m.settings_sign_out_body()}</p>
				<div class="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the session. */}
					<Button.Paper autofocus onClick={() => signOutDialog?.close()}>
						{m.settings_stay_signed_in()}
					</Button.Paper>
					<Button.Slate
						onClick={() => {
							signOutDialog?.close()
							void signOut()
						}}
					>
						{m.settings_sign_out()}
					</Button.Slate>
				</div>
			</dialog>
			<dialog
				ref={(node) => (deleteDialog = node)}
				class="settings-confirm settings-confirm-long"
				aria-busy={deleting() ? "true" : "false"}
				onCancel={(event) => {
					if (deleting()) {
						event.preventDefault()
					}
				}}
				aria-labelledby="settings-delete-title"
				aria-describedby="settings-delete-body"
			>
				<h2 id="settings-delete-title">{m.settings_delete_title()}</h2>
				<div id="settings-delete-body">
					<p>{m.settings_delete_intro()}</p>
					<ul>
						<li>{m.settings_delete_data()}</li>
						<li>{m.settings_delete_opponents()}</li>
						<li>{m.settings_delete_again()}</li>
					</ul>
					<p class="settings-confirm-warning">{m.settings_delete_undo()}</p>
				</div>
				<div class="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the account. */}
					<Button.Paper autofocus disabled={deleting()} onClick={() => deleteDialog?.close()}>
						{m.button_cancel()}
					</Button.Paper>
					<Button.Danger disabled={deleting()} onClick={() => void removeAccount()}>
						{deleting() ? m.settings_deleting() : m.settings_delete_button()}
					</Button.Danger>
				</div>
			</dialog>
		</div>
	)
}
