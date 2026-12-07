import { spyOn } from "bun:test"
import { Schema } from "effect"

/** What the client asked for, read back from the arguments Effect's fetch client passes. */
export type Asked = { readonly url: URL; readonly method: string; readonly body: string | null }

/** Replaces `fetch` with `answer`. A thrown error is a network error. Restore the spy after the test. */
export const stubFetch = (answer: (asked: Asked) => Response | Error) => {
	const asked: Array<Asked> = []
	const spy = spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(
			(async (input: string, init?: RequestInit) => {
				const request = new Request(input, init)
				const call = {
					url: new URL(request.url),
					method: request.method,
					body: request.body === null ? null : await request.text(),
				}
				asked.push(call)
				const response = answer(call)
				if (response instanceof Error) {
					throw response
				}
				return response
			}) as typeof fetch,
			{ preconnect: fetch.preconnect },
		),
	)
	return { asked, restore: () => spy.mockRestore() }
}

/** An error as the Worker sends it: its schema's encoded body, with the status the contract gives it. */
export const failure = <T>(schema: Schema.Codec<T, unknown>, error: T, status: number) =>
	Response.json(Schema.encodeSync(schema)(error), { status })
