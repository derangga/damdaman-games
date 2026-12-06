/**
 * Draws the app icons into `public/icons/`: a board with a red and a white stone, in the colors of `src/tokens.css`.
 * Run `bun apps/web/scripts/make-icons.ts` from the repo root after changing the drawing, then commit the PNGs.
 * There is no image library: each pixel is sampled 4x4 times, and the PNG is written by hand with `node:zlib`.
 */
import { deflateSync, crc32 } from "node:zlib"

type Rgb = readonly [number, number, number]
const hex = (value: string): Rgb => [
	Number.parseInt(value.slice(0, 2), 16),
	Number.parseInt(value.slice(2, 4), 16),
	Number.parseInt(value.slice(4), 16),
]
const sky = hex("1e66e0")
const deep = hex("11449e")
const line = hex("a8cbfb")
const red = hex("e8432c")
const redEdge = hex("9e2414")
const white = hex("ffffff")
const whiteRing = hex("1d3e8a")

/** A layer paints `color` where it covers (x, y). Units run 0..1 across the icon. */
type Layer = { readonly color: Rgb; readonly covers: (x: number, y: number) => boolean }

const disc = (cx: number, cy: number, r: number, color: Rgb): Layer => ({
	color,
	covers: (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r,
})
const box = (cx: number, cy: number, half: number, round: number, color: Rgb): Layer => ({
	color,
	covers: (x, y) => {
		// Distance to the inner square of the rounded box: inside when within `round` of it.
		const dx = Math.max(Math.abs(x - cx) - (half - round), 0)
		const dy = Math.max(Math.abs(y - cy) - (half - round), 0)
		return dx * dx + dy * dy <= round * round
	},
})
const bar = (x0: number, y0: number, x1: number, y1: number, width: number, color: Rgb): Layer => ({
	color,
	covers: (x, y) => {
		const t = Math.max(
			0,
			Math.min(
				1,
				((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2),
			),
		)
		return Math.hypot(x - (x0 + t * (x1 - x0)), y - (y0 + t * (y1 - y0))) <= width / 2
	},
})

/** `half` is the board's half-width. `corner` rounds the icon itself; 0 fills the square, as a maskable icon must. */
const mark = (half: number, corner: number): ReadonlyArray<Layer> => {
	const a = 0.5 - half * 0.5
	const b = 0.5 + half * 0.5
	const stone = half * 0.34
	const w = half * 0.07
	const lo = 0.5 - half * 0.82
	const hi = 0.5 + half * 0.82
	return [
		box(0.5, 0.5, 0.5, corner, sky),
		box(0.5, 0.5, half, half * 0.22, deep),
		bar(a, lo, a, hi, w, line),
		bar(b, lo, b, hi, w, line),
		bar(lo, a, hi, a, w, line),
		bar(lo, b, hi, b, w, line),
		bar(lo, lo, hi, hi, w, line),
		bar(lo, hi, hi, lo, w, line),
		disc(a, b, stone, redEdge),
		disc(a, b, stone * 0.86, red),
		disc(b, a, stone, whiteRing),
		disc(b, a, stone * 0.8, white),
	]
}

const samples = 4

const render = (size: number, layers: ReadonlyArray<Layer>) => {
	const rgba = Buffer.alloc(size * size * 4)
	for (let py = 0; py < size; py++) {
		for (let px = 0; px < size; px++) {
			let r = 0
			let g = 0
			let b = 0
			let a = 0
			for (let sy = 0; sy < samples; sy++) {
				for (let sx = 0; sx < samples; sx++) {
					const x = (px + (sx + 0.5) / samples) / size
					const y = (py + (sy + 0.5) / samples) / size
					const top = layers.findLast((layer) => layer.covers(x, y))
					if (top) {
						r += top.color[0]
						g += top.color[1]
						b += top.color[2]
						a += 1
					}
				}
			}
			const at = (py * size + px) * 4
			// Colors are averaged over the covered samples only, so an edge keeps its color and only its alpha fades.
			rgba[at] = a ? Math.round(r / a) : 0
			rgba[at + 1] = a ? Math.round(g / a) : 0
			rgba[at + 2] = a ? Math.round(b / a) : 0
			rgba[at + 3] = Math.round((a / (samples * samples)) * 255)
		}
	}
	return rgba
}

const chunk = (type: string, data: Buffer) => {
	const body = Buffer.concat([Buffer.from(type, "ascii"), data])
	const out = Buffer.alloc(body.length + 8)
	out.writeUInt32BE(data.length, 0)
	body.copy(out, 4)
	out.writeUInt32BE(crc32(body), body.length + 4)
	return out
}

const png = (size: number, rgba: Buffer) => {
	const header = Buffer.alloc(13)
	header.writeUInt32BE(size, 0)
	header.writeUInt32BE(size, 4)
	// 8 bits, color type 6 (RGBA), no interlace.
	header.set([8, 6, 0, 0, 0], 8)
	const rows = Buffer.alloc(size * (size * 4 + 1))
	for (let y = 0; y < size; y++) {
		// Filter byte 0 (none) starts each row.
		rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
	}
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(rows, { level: 9 })),
		chunk("IEND", Buffer.alloc(0)),
	])
}

const out = new URL("../public/icons/", import.meta.url)
// Maskable icons are cropped to a circle of 40% of the width, so the board stays inside it.
const icons = [
	{ file: "icon-192.png", size: 192, layers: mark(0.36, 0.22) },
	{ file: "icon-512.png", size: 512, layers: mark(0.36, 0.22) },
	{ file: "icon-maskable-512.png", size: 512, layers: mark(0.27, 0) },
]
for (const { file, size, layers } of icons) {
	await Bun.write(new URL(file, out), png(size, render(size, layers)))
}
