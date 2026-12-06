import { describe, expect, test } from "bun:test"
import {
	depthZeroToOne,
	invert,
	lookAt,
	multiply,
	perspective,
	transformPoint,
} from "../src/shared/mat4"

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const near = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits = 5) => {
	for (let i = 0; i < expected.length; i++) {
		expect(actual[i]).toBeCloseTo(expected[i]!, digits)
	}
}

describe("mat4", () => {
	const view = lookAt([3, 4, 5], [0, 1, -2], [0, 1, 0])
	const proj = perspective(Math.PI / 3, 1.5, 0.5, 40)

	test("invert(m) * m is the identity", () => {
		for (const m of [view, proj, multiply(proj, view)]) {
			near(multiply(invert(m), m), identity, 4)
			near(multiply(m, invert(m)), identity, 4)
		}
	})

	test("a singular matrix cannot be inverted", () => {
		expect(() => invert(new Float32Array(16))).toThrow()
	})

	test("multiply applies the right matrix first", () => {
		const move = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1])
		const double = new Float32Array([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1])
		near(transformPoint(multiply(move, double), 1, 1, 1), [4, 2, 2])
		near(transformPoint(multiply(double, move), 1, 1, 1), [6, 2, 2])
	})

	test("lookAt puts the eye at the origin and the target straight ahead", () => {
		const v = lookAt([0, 0, 5], [0, 0, 0], [0, 1, 0])
		near(transformPoint(v, 0, 0, 5), [0, 0, 0])
		near(transformPoint(v, 0, 0, 0), [0, 0, -5])
		near(transformPoint(v, 1, 2, 0), [1, 2, -5]) // right and up stay right and up
	})

	test("perspective maps the near plane to -1 and the far plane to 1", () => {
		near(transformPoint(proj, 0, 0, -0.5), [0, 0, -1])
		near(transformPoint(proj, 0, 0, -40), [0, 0, 1])
		// At 60 degrees and aspect 1.5, the top edge is tan(30) up and the right edge 1.5 times that.
		const edge = Math.tan(Math.PI / 6) * 10
		near(transformPoint(proj, 1.5 * edge, edge, -10).slice(0, 2), [1, 1])
	})

	test("depthZeroToOne maps the near plane to 0 and the far plane to 1, and leaves x and y alone", () => {
		const zo = depthZeroToOne(proj)
		near(transformPoint(zo, 0, 0, -0.5), [0, 0, 0])
		near(transformPoint(zo, 0, 0, -40), [0, 0, 1])
		near(transformPoint(zo, 3, 2, -10).slice(0, 2), transformPoint(proj, 3, 2, -10).slice(0, 2))
	})
})
