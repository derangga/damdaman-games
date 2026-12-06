/** A profile is (radius, height) pairs from the bottom centre, up the rim and over the top to the top centre. */
export type Profile = ReadonlyArray<readonly [number, number]>
export type Mesh = { positions: Float32Array; normals: Float32Array }

/** A stone of radius 1: a flat base, a rounded rim and a low dome. */
export const STONE_PROFILE: Profile = [
	[0, 0],
	[0.9, 0],
	[0.98, 0.04],
	[1, 0.12],
	[0.97, 0.22],
	[0.88, 0.3],
	[0.7, 0.36],
	[0.45, 0.4],
	[0.2, 0.425],
	[0, 0.43],
]

/** The unit normal of the profile at point `i`, from the line through its two neighbours, pointing outward. */
const profileNormal = (profile: Profile, i: number): readonly [number, number] => {
	if (profile[i]?.[0] === 0) {
		return [0, i === 0 ? -1 : 1] // a point on the axis faces straight down or up
	}
	const a = profile[Math.max(0, i - 1)] ?? [0, 0]
	const b = profile[Math.min(profile.length - 1, i + 1)] ?? [0, 0]
	const [tr, ty] = [b[0] - a[0], b[1] - a[1]]
	const n = Math.hypot(tr, ty) || 1
	return [ty / n, -tr / n]
}

/** Turns the profile around the y axis into triangles, with the profile's normal at every vertex. */
export const lathe = (profile: Profile, segments: number): Mesh => {
	const vertices = segments * (profile.length - 1) * 6
	const positions = new Float32Array(vertices * 3)
	const normals = new Float32Array(vertices * 3)
	let v = 0
	const put = (i: number, s: number) => {
		const [r, y] = profile[i] ?? [0, 0]
		const [nr, ny] = profileNormal(profile, i)
		const angle = (s / segments) * Math.PI * 2
		const [c, sn] = [Math.cos(angle), Math.sin(angle)]
		positions.set([r * c, y, r * sn], v * 3)
		normals.set([nr * c, ny, nr * sn], v * 3)
		v++
	}
	for (let i = 0; i < profile.length - 1; i++) {
		for (let s = 0; s < segments; s++) {
			for (const [pi, ps] of [
				[i, s],
				[i + 1, s],
				[i, s + 1],
				[i, s + 1],
				[i + 1, s],
				[i + 1, s + 1],
			] as const) {
				put(pi, ps)
			}
		}
	}
	return { positions, normals }
}
