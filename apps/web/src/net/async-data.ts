import { Data } from "effect"

/**
 * Data that loads from the server and can be loaded again. Refreshing and Stale keep the last good data, so a screen
 * keeps showing it while a fresh copy loads, and after that load fails. The shape is foldkit's AsyncData without Idle:
 * every load here starts when its screen mounts.
 */
export type AsyncData<A, E> = Data.TaggedEnum<{
	/** The first load is in flight and there is no data yet. */
	Loading: Record<never, never>
	/** A load is in flight and the last good data still shows. */
	Refreshing: { readonly data: A }
	Success: { readonly data: A }
	/** The load failed and there is no data to show. */
	Failure: { readonly error: E }
	/** A load failed and the last good data still shows. */
	Stale: { readonly data: A; readonly error: E }
}>

interface AsyncDataDef extends Data.TaggedEnum.WithGenerics<2> {
	readonly taggedEnum: AsyncData<this["A"], this["B"]>
}

export const AsyncData = Data.taggedEnum<AsyncDataDef>()

/** Loads again: data that is there stays, as Refreshing, and a failure with no data goes back to Loading. A load in flight is left as it is. */
export const revalidate = <A, E>(self: AsyncData<A, E>): AsyncData<A, E> =>
	AsyncData.$match(self, {
		Loading: () => self,
		Refreshing: () => self,
		Success: ({ data }) => AsyncData.Refreshing({ data }),
		Stale: ({ data }) => AsyncData.Refreshing({ data }),
		Failure: () => AsyncData.Loading(),
	})

/** A load failed: the data there is kept, as Stale, and with none it is a Failure. */
export const fail = <A, E>(self: AsyncData<A, E>, error: E): AsyncData<A, E> => {
	const data = dataOf(self)
	return data === null ? AsyncData.Failure({ error }) : AsyncData.Stale({ data, error })
}

/** The data to show, or null when there is none yet. */
export const dataOf = <A, E>(self: AsyncData<A, E>): A | null => ("data" in self ? self.data : null)
