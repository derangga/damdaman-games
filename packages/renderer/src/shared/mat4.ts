/** 4×4 matrices as column-major Float32Arrays, the layout WebGL's `uniformMatrix4fv` takes. */
export type Mat4 = Float32Array
export type Vec3 = readonly [number, number, number]

const at = (m: ArrayLike<number>, i: number) => m[i] ?? 0

/** A GL projection: the view volume maps to z from -1 (near) to 1 (far). */
export const perspective = (fovy: number, aspect: number, near: number, far: number): Mat4 => {
	const f = 1 / Math.tan(fovy / 2)
	const m = new Float32Array(16)
	m[0] = f / aspect
	m[5] = f
	m[10] = (far + near) / (near - far)
	m[11] = -1
	m[14] = (2 * far * near) / (near - far)
	return m
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const unit = (a: Vec3): Vec3 => {
	const n = Math.hypot(a[0], a[1], a[2])
	return [a[0] / n, a[1] / n, a[2] / n]
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** The view matrix of a camera at `eye` looking at `target`. `up` must not be parallel to the view direction. */
export const lookAt = (eye: Vec3, target: Vec3, up: Vec3): Mat4 => {
	const f = unit(sub(target, eye))
	const s = unit(cross(f, up))
	const u = cross(s, f)
	// Rows are right, up and backward, then the eye moves to the origin.
	return new Float32Array([
		s[0],
		u[0],
		-f[0],
		0,
		s[1],
		u[1],
		-f[1],
		0,
		s[2],
		u[2],
		-f[2],
		0,
		-dot(s, eye),
		-dot(u, eye),
		dot(f, eye),
		1,
	])
}

/** `a * b`: apply `b` first, then `a`. */
export const multiply = (a: Mat4, b: Mat4): Mat4 => {
	const out = new Float32Array(16)
	for (let col = 0; col < 4; col++) {
		for (let row = 0; row < 4; row++) {
			let sum = 0
			for (let k = 0; k < 4; k++) {
				sum += at(a, k * 4 + row) * at(b, col * 4 + k)
			}
			out[col * 4 + row] = sum
		}
	}
	return out
}

const TO_ZERO_ONE = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0, 0, 0, 0.5, 1]) // z' = 0.5 z + 0.5 w

/** A GL projection recast for a depth range of 0 to 1, the one WebGPU clips to. x, y and the perspective divide stay as they were. */
export const depthZeroToOne = (m: Mat4): Mat4 => multiply(TO_ZERO_ONE, m)

/** The inverse, by cofactors. Throws when the matrix is singular, which no camera here is. */
export const invert = (m: Mat4): Mat4 => {
	const [a00 = 0, a01 = 0, a02 = 0, a03 = 0, a10 = 0, a11 = 0, a12 = 0, a13 = 0] = m
	const [a20 = 0, a21 = 0, a22 = 0, a23 = 0, a30 = 0, a31 = 0, a32 = 0, a33 = 0] = m.subarray(8)
	const b00 = a00 * a11 - a01 * a10
	const b01 = a00 * a12 - a02 * a10
	const b02 = a00 * a13 - a03 * a10
	const b03 = a01 * a12 - a02 * a11
	const b04 = a01 * a13 - a03 * a11
	const b05 = a02 * a13 - a03 * a12
	const b06 = a20 * a31 - a21 * a30
	const b07 = a20 * a32 - a22 * a30
	const b08 = a20 * a33 - a23 * a30
	const b09 = a21 * a32 - a22 * a31
	const b10 = a21 * a33 - a23 * a31
	const b11 = a22 * a33 - a23 * a32
	const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
	if (det === 0) {
		throw new Error("The matrix cannot be inverted")
	}
	const d = 1 / det
	return new Float32Array([
		(a11 * b11 - a12 * b10 + a13 * b09) * d,
		(a02 * b10 - a01 * b11 - a03 * b09) * d,
		(a31 * b05 - a32 * b04 + a33 * b03) * d,
		(a22 * b04 - a21 * b05 - a23 * b03) * d,
		(a12 * b08 - a10 * b11 - a13 * b07) * d,
		(a00 * b11 - a02 * b08 + a03 * b07) * d,
		(a32 * b02 - a30 * b05 - a33 * b01) * d,
		(a20 * b05 - a22 * b02 + a23 * b01) * d,
		(a10 * b10 - a11 * b08 + a13 * b06) * d,
		(a01 * b08 - a00 * b10 - a03 * b06) * d,
		(a30 * b04 - a31 * b02 + a33 * b00) * d,
		(a21 * b02 - a20 * b04 - a23 * b00) * d,
		(a11 * b07 - a10 * b09 - a12 * b06) * d,
		(a00 * b09 - a01 * b07 + a02 * b06) * d,
		(a31 * b01 - a30 * b03 - a32 * b00) * d,
		(a20 * b03 - a21 * b01 + a22 * b00) * d,
	])
}

/** Applies `m` to a point, then divides by w. */
export const transformPoint = (m: Mat4, x: number, y: number, z: number): Vec3 => {
	const w = at(m, 3) * x + at(m, 7) * y + at(m, 11) * z + at(m, 15)
	return [
		(at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12)) / w,
		(at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13)) / w,
		(at(m, 2) * x + at(m, 6) * y + at(m, 10) * z + at(m, 14)) / w,
	]
}
