import { describe, expect, test } from "bun:test"
import { lathe, STONE_PROFILE } from "../src/shared/lathe"

describe("lathe", () => {
	const segments = 24
	const mesh = lathe(STONE_PROFILE, segments)

	test("makes two triangles for every profile segment and turn step", () => {
		const vertices = segments * (STONE_PROFILE.length - 1) * 6
		expect(mesh.positions).toHaveLength(vertices * 3)
		expect(mesh.normals).toHaveLength(vertices * 3)
	})

	test("every normal has unit length and every position is finite", () => {
		for (let i = 0; i < mesh.normals.length; i += 3) {
			expect(Math.hypot(mesh.normals[i]!, mesh.normals[i + 1]!, mesh.normals[i + 2]!)).toBeCloseTo(
				1,
				5,
			)
		}
		expect(mesh.positions.every(Number.isFinite)).toBe(true)
	})

	test("the stone has radius 1, sits on y = 0, and its normal points up at the top and down at the bottom", () => {
		const vertices = Array.from({ length: mesh.positions.length / 3 }, (_, i) => ({
			r: Math.hypot(mesh.positions[i * 3]!, mesh.positions[i * 3 + 2]!),
			y: mesh.positions[i * 3 + 1]!,
			ny: mesh.normals[i * 3 + 1]!,
		}))
		expect(Math.max(...vertices.map((v) => v.r))).toBeCloseTo(1, 5)
		expect(Math.min(...vertices.map((v) => v.y))).toBe(0)
		const top = Math.max(...vertices.map((v) => v.y))
		for (const v of vertices.filter((u) => u.r === 0)) {
			expect(v.ny).toBeCloseTo(v.y === top ? 1 : -1, 5)
		}
	})
})
