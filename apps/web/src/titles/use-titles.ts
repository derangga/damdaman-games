import type { Api, Title } from "@damdaman/protocol"
import { createSignal, onSettled } from "solid-js"
import { AsyncData, fail, revalidate } from "../net/async-data"
import { fetchTitles, wearTitle } from "./api"
import { titlesCache } from "./cache"

export type TitlesList = AsyncData<Api.Titles, "unavailable">

type State = { readonly list: TitlesList; readonly saving: boolean; readonly failed: boolean }

/** The screen's state without Solid, so a test can order the answers. */
export const createTitles = (
	api: { readonly fetch: typeof fetchTitles; readonly wear: typeof wearTitle },
	onChange: (state: State) => void,
) => {
	const held = titlesCache.get()
	let state: State = {
		list: held === null ? AsyncData.Loading() : AsyncData.Refreshing({ data: held }),
		saving: false,
		failed: false,
	}
	let latest = 0
	let left = false
	let stopListening: (() => void) | null = null
	const set = (next: Partial<State>) => {
		state = { ...state, ...next }
		onChange(state)
	}

	const load = () => {
		const mine = ++latest
		const editsAtSend = titlesCache.edits()
		void api.fetch().then((titles) => {
			if (left || mine !== latest) {
				return
			}
			if (titlesCache.edits() !== editsAtSend) {
				load()
			} else if (titles === null) {
				set({ list: fail(state.list, "unavailable") })
			} else {
				titlesCache.save(titles)
				set({ list: AsyncData.Success({ data: titles }) })
			}
		})
	}

	return {
		state: () => state,
		open: () => {
			stopListening = titlesCache.onWear((data) => {
				if ("data" in state.list) {
					set({ list: { ...state.list, data } })
				}
			})
			load()
		},
		retry: () => {
			set({ list: revalidate(state.list) })
			load()
		},
		wear: async (title: Title | null) => {
			set({ saving: true, failed: false })
			const result = await api.wear(title)
			set({ saving: false, failed: result === "failed" })
			return result
		},
		leave: () => {
			left = true
			stopListening?.()
		},
	}
}

export const useTitles = () => {
	const titles = createTitles({ fetch: fetchTitles, wear: wearTitle }, (next) => setState(next))
	const [state, setState] = createSignal(titles.state())
	onSettled(() => {
		titles.open()
		return titles.leave
	})
	return { state, retry: titles.retry, wear: titles.wear }
}
