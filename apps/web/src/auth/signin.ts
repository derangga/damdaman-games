import { Option, Schema } from "effect"
import { m } from "../paraglide/messages.js"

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

/** Each message says what happened, then what to do next. Every one is a message in `messages/`: call it. */
const messages: Record<SignInProblem, () => string> = {
	state_mismatch: m.signin_state_mismatch,
	token_exchange: m.signin_token_exchange,
	profile: m.signin_profile,
	email_not_verified: m.signin_email_not_verified,
	denied: m.signin_denied,
	provider_unavailable: m.signin_provider_unavailable,
	rate_limited: m.signin_rate_limited,
	unknown: m.signin_unknown,
}

export const signInMessage = (problem: SignInProblem): string => messages[problem]()

/** The problem named by `?signin_error=` in a URL query string, or null when there is none. An unknown value is `"unknown"`. */
export const signInProblemOf = (search: string): SignInProblem | null => {
	const value = new URLSearchParams(search).get("signin_error")
	return value === null ? null : Option.getOrElse(decodeCode(value), () => "unknown" as const)
}
