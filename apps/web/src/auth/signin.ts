import { Option, Schema } from "effect"
import { m } from "../paraglide/messages.js"

/** The Worker owns this list of `signin_error` values. This is a copy that decodes it. */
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

export const signInProblemOf = (search: string): SignInProblem | null => {
	const value = new URLSearchParams(search).get("signin_error")
	return value === null ? null : Option.getOrElse(decodeCode(value), () => "unknown" as const)
}
