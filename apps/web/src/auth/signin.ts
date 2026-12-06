import { Option, Schema } from "effect"

/** The `signin_error` values the Worker redirects to `/` with. The Worker owns the list; this copy decodes it. */
const SignInErrorCode = Schema.Literals([
	"state_mismatch",
	"token_exchange",
	"profile",
	"email_not_verified",
	"denied",
	"provider_unavailable",
	"rate_limited",
])
const decodeCode = Schema.decodeUnknownOption(SignInErrorCode)

export type SignInProblem = typeof SignInErrorCode.Type | "unknown"

/** Each message says what happened, then what to do next. */
const messages: Record<SignInProblem, string> = {
	state_mismatch:
		"We could not confirm that this sign-in started in this browser. Choose a sign-in option to try again. If it keeps happening, check that your browser accepts cookies.",
	token_exchange:
		"Google or GitHub did not accept the sign-in. Choose a sign-in option to try again.",
	profile:
		"You signed in, but we could not read your profile from Google or GitHub. Choose a sign-in option to try again.",
	email_not_verified:
		"Your email address is not verified with Google or GitHub. Verify it there, then choose a sign-in option to try again.",
	denied:
		"You cancelled the sign-in, so nothing changed. Choose a sign-in option when you are ready.",
	provider_unavailable:
		"Google or GitHub is not responding right now. Wait a moment, then choose a sign-in option to try again.",
	rate_limited:
		"There were too many sign-in attempts from this network. Wait a minute, then choose a sign-in option to try again.",
	unknown: "Sign-in did not work. Choose a sign-in option to try again, or try the other one.",
}

export const signInMessage = (problem: SignInProblem): string => messages[problem]

/** The problem named by `?signin_error=` in a URL query string, or null when there is none. An unknown value is `"unknown"`. */
export const signInProblemOf = (search: string): SignInProblem | null => {
	const value = new URLSearchParams(search).get("signin_error")
	return value === null ? null : Option.getOrElse(decodeCode(value), () => "unknown" as const)
}
