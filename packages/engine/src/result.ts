export type Result<A, E> = { ok: true; value: A } | { ok: false; error: E }

export const ok = <A>(value: A) => ({ ok: true, value }) as const
export const fail = <E>(error: E) => ({ ok: false, error }) as const
