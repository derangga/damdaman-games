/**
 * The clock the stack runs with. The timeout test waits out a whole bank, so the bank is short. The increment gives a
 * player back what a quick move spends, so a long match never runs out. The still-there check comes before the bank
 * runs out, and its answer time is longer than the bank, so a player who does nothing loses by timeout.
 * With `E2E_REUSE=true` the tests use a stack that is already running, so set these to what that stack uses.
 */
const env = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
export const BANK_SECONDS = env("BANK_SECONDS", 30)
export const INCREMENT_SECONDS = env("INCREMENT_SECONDS", 10)
export const AFK_CHECK_SECONDS = env("AFK_CHECK_SECONDS", 12)
export const AFK_ANSWER_SECONDS = env("AFK_ANSWER_SECONDS", 30)

export const REUSE = process.env.E2E_REUSE === "true"
