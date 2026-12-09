import { onSettled, Show } from "solid-js"
import { takeAccountDeleted } from "../auth/api"
import { signInMessage, signInProblemOf } from "../auth/signin"
import type { SignInProblem } from "../auth/signin"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { LanguageSwitch } from "../ui/LanguageSwitch"
import { MiniBoard } from "../ui/MiniBoard"
import { DevSignIn } from "./DevSignIn"
import { Link } from "./Link"
import "./landing.css"

const GoogleMark = () => (
	<span class="landing-google" aria-hidden="true">
		G
	</span>
)

const GitHubMark = () => (
	<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
		<path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" />
	</svg>
)

// The artboards' two boards: toy tilted -7 degrees on float-a, kite tilted 9 on float-b. Kite goes first so toy sits on top.
const LandingBoards = () => (
	<div class="landing-boards" aria-hidden="true">
		<div class="landing-board landing-board-kite">
			<div class="landing-drift landing-drift-b">
				<MiniBoard mode={16} theme="kite" stones />
			</div>
		</div>
		<div class="landing-board landing-board-toy">
			<div class="landing-drift landing-drift-a">
				<MiniBoard mode={16} theme="toy" stones />
			</div>
		</div>
	</div>
)

/** The one line above the sign-in buttons: the deleted-account notice wins over a sign-in problem. Null shows nothing. */
const noticeOf = (deleted: boolean, problem: SignInProblem | null): string | null => {
	if (deleted) {
		return m.landing_account_deleted()
	}
	return problem === null ? null : signInMessage(problem)
}

export const Landing = () => {
	// Read once, then drop the param from the URL so a reload does not show the message again.
	const problem = signInProblemOf(window.location.search)
	// Set by Settings once the account is gone. Read once, so a reload shows nothing.
	const deleted = takeAccountDeleted()
	const notice = noticeOf(deleted, problem)
	// An alert already in the page is often not announced, so move focus to it.
	let alertEl: HTMLParagraphElement | undefined
	onSettled(() => {
		alertEl?.focus()
		const url = new URL(window.location.href)
		if (url.searchParams.has("signin_error")) {
			url.searchParams.delete("signin_error")
			window.history.replaceState(null, "", url)
		}
	})

	return (
		<main class="landing">
			<div class="landing-language">
				<LanguageSwitch compact />
			</div>
			<div class="landing-wordmark" aria-hidden="true">
				Dam-daman
			</div>
			<div class="landing-grid">
				<LandingBoards />
				<div class="landing-copy">
					<div class="landing-hero">
						<h1>Dam-daman</h1>
						<p class="landing-tagline">{m.landing_tagline()}</p>
						<p>
							{m.landing_intro()}
							<span class="landing-more"> {m.landing_intro_more()}</span>
						</p>
					</div>
					<div class="landing-actions">
						<Show when={notice}>
							{(text) => (
								<p
									ref={(node) => (alertEl = node)}
									tabindex={-1}
									role="alert"
									class="landing-error"
								>
									{text()}
								</p>
							)}
						</Show>
						<Button.PageLink tone="light" href="/auth/google/start">
							<GoogleMark />
							{m.landing_google()}
						</Button.PageLink>
						<Button.PageLink tone="slate" href="/auth/github/start">
							<GitHubMark />
							{m.landing_github()}
						</Button.PageLink>
						<Show when={import.meta.env.DEV}>
							<DevSignIn />
						</Show>
						<p class="landing-consent">
							{m.landing_consent()} <Link to="privacy">{m.title_privacy()}</Link>.
						</p>
						<Link to="rules" class="landing-rules">
							{m.rules_link()}
						</Link>
					</div>
				</div>
			</div>
		</main>
	)
}
