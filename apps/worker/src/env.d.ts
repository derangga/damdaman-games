// workers-types has no ImportMeta. Alchemy's `main: import.meta.url` needs `url`.
interface ImportMeta {
	readonly url: string
}
