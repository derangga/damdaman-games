import { Data } from "effect"

// foldkit's AsyncData without Idle: every load here starts when its screen mounts.
export type AsyncData<A, E> = Data.TaggedEnum<{
	Loading: Record<never, never>
	Refreshing: { readonly data: A }
	Success: { readonly data: A }
	Failure: { readonly error: E }
	Stale: { readonly data: A; readonly error: E }
}>

interface AsyncDataDef extends Data.TaggedEnum.WithGenerics<2> {
	readonly taggedEnum: AsyncData<this["A"], this["B"]>
}

export const AsyncData = Data.taggedEnum<AsyncDataDef>()

export const revalidate = <A, E>(self: AsyncData<A, E>): AsyncData<A, E> =>
	AsyncData.$match(self, {
		Loading: () => self,
		Refreshing: () => self,
		Success: ({ data }) => AsyncData.Refreshing({ data }),
		Stale: ({ data }) => AsyncData.Refreshing({ data }),
		Failure: () => AsyncData.Loading(),
	})

export const fail = <A, E>(self: AsyncData<A, E>, error: E): AsyncData<A, E> => {
	const data = dataOf(self)
	return data === null ? AsyncData.Failure({ error }) : AsyncData.Stale({ data, error })
}

export const dataOf = <A, E>(self: AsyncData<A, E>): A | null => ("data" in self ? self.data : null)
