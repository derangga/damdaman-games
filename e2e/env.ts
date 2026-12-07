/**
 * The turn clock the stack runs with. The timeout test waits this long, so the default is short but longer than a move.
 * With `E2E_REUSE=true` the tests use a stack that is already running, so set TURN_SECONDS to what that stack uses.
 */
export const TURN_SECONDS = Number(process.env.TURN_SECONDS ?? 10)

export const REUSE = process.env.E2E_REUSE === "true"
