import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { deflateSync } from "node:zlib"

const crc = (bytes: Uint8Array) => {
	let c = ~0
	for (const byte of bytes) {
		c ^= byte
		for (let k = 0; k < 8; k++) {
			c = c & 1 ? (c >>> 1) ^ 0xed_b8_83_20 : c >>> 1
		}
	}
	return ~c >>> 0
}

const chunk = (type: string, body: Uint8Array) => {
	const out = new Uint8Array(12 + body.length)
	const view = new DataView(out.buffer)
	view.setUint32(0, body.length)
	out.set(new TextEncoder().encode(type), 4)
	out.set(body, 8)
	view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)))
	return out
}

/** A 2x2 RGB PNG whose rows use the Sub filter and the Up filter, so both are unfiltered on the way in. */
const png = (p: ReadonlyArray<number>) => {
	const header = new Uint8Array(13)
	new DataView(header.buffer).setUint32(0, 2)
	new DataView(header.buffer).setUint32(4, 2)
	header.set([8, 2, 0, 0, 0], 8)
	const at = (i: number) => p[i] ?? 0
	const sub = [1, at(0), at(1), at(2), at(3) - at(0), at(4) - at(1), at(5) - at(2)]
	const up = [2, ...[6, 7, 8, 9, 10, 11].map((i) => at(i) - at(i - 6))]
	const idat = deflateSync(Uint8Array.from([...sub, ...up].map((v) => v & 255)))
	return Uint8Array.from([
		137,
		80,
		78,
		71,
		13,
		10,
		26,
		10,
		...chunk("IHDR", header),
		...chunk("IDAT", idat),
		...chunk("IEND", new Uint8Array()),
	])
}

const dir = mkdtempSync(join(tmpdir(), "compare-"))
afterAll(() => rmSync(dir, { recursive: true }))

const run = async (a: ReadonlyArray<number>, b: ReadonlyArray<number>, ...flags: Array<string>) => {
	writeFileSync(join(dir, "a.png"), png(a))
	writeFileSync(join(dir, "b.png"), png(b))
	const proc = Bun.spawn(
		[
			"bun",
			`${import.meta.dir}/../dev/compare.ts`,
			join(dir, "a.png"),
			join(dir, "b.png"),
			...flags,
		],
		{ stdout: "pipe" },
	)
	return { out: await new Response(proc.stdout).text(), code: await proc.exited }
}

describe("compare", () => {
	const a = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]
	const b = [...a]
	b[0] = 50 // one pixel of four is off by 40
	b[3] = 45 // within the tolerance of 16

	test("passes identical images", async () => {
		const { out, code } = await run(a, a)
		expect(code).toBe(0)
		expect(out).toContain("size 2x2, mean difference 0.000, 0.000%")
	})
	test("fails when the share of differing pixels is over the limit, and passes with a looser --max", async () => {
		const strict = await run(a, b)
		expect(strict.code).toBe(1)
		expect(strict.out).toContain("25.000%") // also proves the Sub and Up filters decode to the same pixels
		expect((await run(a, b, "--max=30")).code).toBe(0)
	})
})
