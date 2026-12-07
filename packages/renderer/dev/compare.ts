// The Phase 7 gate: compares two screenshots of the same position and theme.
// Run: bun packages/renderer/dev/compare.ts a.png b.png [--max=1]
// Prints the size, the mean absolute channel difference and the share of pixels whose largest channel difference is over
// 16. Exits 1 when the sizes differ or the share is over --max percent (default 1).
import { inflateSync } from "node:zlib"

type Image = { width: number; height: number; channels: 3 | 4; data: Uint8Array }

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

const paeth = (a: number, b: number, c: number) => {
	const p = a + b - c
	const pa = Math.abs(p - a)
	const pb = Math.abs(p - b)
	const pc = Math.abs(p - c)
	if (pa <= pb && pa <= pc) {
		return a
	}
	return pb <= pc ? b : c
}

const predict = (filter: number | undefined, left: number, up: number, upLeft: number) => {
	switch (filter) {
		case 0:
			return 0
		case 1:
			return left
		case 2:
			return up
		case 3:
			return (left + up) >> 1
		case 4:
			return paeth(left, up, upLeft)
		default:
			throw new Error(`bad PNG filter ${filter}`)
	}
}

/** An 8-bit RGB or RGBA PNG without interlacing. Anything else throws. */
const decodePng = (bytes: Uint8Array): Image => {
	if (SIGNATURE.some((byte, i) => bytes[i] !== byte)) {
		throw new Error("not a PNG")
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let width = 0
	let height = 0
	let channels: 3 | 4 = 3
	const parts: Array<Uint8Array> = []
	for (let at = 8; at < bytes.length;) {
		const length = view.getUint32(at)
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
		const body = bytes.subarray(at + 8, at + 8 + length)
		if (type === "IHDR") {
			const [depth = 0, colour = 0, , , interlace = 0] = body.subarray(8, 13)
			if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) {
				throw new Error("only 8-bit RGB or RGBA PNGs without interlacing are supported")
			}
			width = new DataView(body.buffer, body.byteOffset).getUint32(0)
			height = new DataView(body.buffer, body.byteOffset).getUint32(4)
			channels = colour === 2 ? 3 : 4
		} else if (type === "IDAT") {
			parts.push(body)
		}
		at += 12 + length
	}
	const raw = inflateSync(Buffer.concat(parts))
	const stride = width * channels
	const data = new Uint8Array(stride * height)
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)]
		const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
		for (let x = 0; x < stride; x++) {
			const left = x >= channels ? (data[y * stride + x - channels] ?? 0) : 0
			const up = y > 0 ? (data[(y - 1) * stride + x] ?? 0) : 0
			const upLeft = y > 0 && x >= channels ? (data[(y - 1) * stride + x - channels] ?? 0) : 0
			data[y * stride + x] = ((line[x] ?? 0) + predict(filter, left, up, upLeft)) & 255
		}
	}
	return { width, height, channels, data }
}

/** The mean channel difference, and the share of pixels whose largest channel difference is over `tolerance`. */
const diff = (a: Image, b: Image, tolerance = 16) => {
	let sum = 0
	let over = 0
	for (let p = 0; p < a.width * a.height; p++) {
		let largest = 0
		for (let c = 0; c < 3; c++) {
			const d = Math.abs((a.data[p * a.channels + c] ?? 0) - (b.data[p * b.channels + c] ?? 0))
			sum += d
			largest = Math.max(largest, d)
		}
		over += largest > tolerance ? 1 : 0
	}
	const pixels = a.width * a.height
	return { mean: sum / (pixels * 3), share: over / pixels }
}

const files = Bun.argv.slice(2).filter((arg: string) => !arg.startsWith("--"))
const max = Number(Bun.argv.find((arg: string) => arg.startsWith("--max="))?.slice(6) ?? 1)
const [fileA, fileB] = files
if (!fileA || !fileB || files.length !== 2 || Number.isNaN(max)) {
	console.error("usage: bun compare.ts a.png b.png [--max=<percent>]")
	process.exit(2)
}
const [a, b] = await Promise.all(
	[fileA, fileB].map(async (f) => decodePng(await Bun.file(f).bytes())),
)
if (!a || !b) {
	process.exit(2)
}
if (a.width !== b.width || a.height !== b.height) {
	console.log(`size differs: ${a.width}x${a.height} vs ${b.width}x${b.height}`)
	process.exit(1)
}
const { mean, share } = diff(a, b)
console.log(
	`size ${a.width}x${a.height}, mean difference ${mean.toFixed(3)}, ${(share * 100).toFixed(3)}% of pixels differ by more than 16`,
)
process.exit(share * 100 > max ? 1 : 0)
