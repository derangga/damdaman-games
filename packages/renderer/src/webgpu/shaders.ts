// WGSL ports of webgl2/shaders.ts, with the same math. Vertex locations 0 and 1 are per vertex, 2 and 3 are per
// instance: aA = (x, z, rise, scale), aB = (alpha, tile, ring, unused), as packed by shared/instances.ts.
// Every fragment shader writes premultiplied alpha, and the blend is one, one-minus-src-alpha.
// World units are CSS pixels, x right, z down the screen, y up from the board. The matrix maps depth to 0..1.
//
// All three programs read one uniform struct, written once per frame. It is a matrix then vec4 fields only, so WGSL
// padding never bites: 144 bytes, 36 floats. The floats are in this order, see UNIFORM_FLOATS in gpu.ts.
const UNIFORMS = /* wgsl */ `
struct Uniforms {
	viewProj: mat4x4f,
	params: vec4f, // base (the stone's radius at scale 1, in pixels), flat (1 for Paper), board width, board height
	offset: vec4f, // xy: where the shadow sits from the stone, in stone radii
	ring: vec4f, // rgb
	shadowYou: vec4f, // rgb, the look of tile % 2 == 0, see shared/look.ts tileOf
	shadowOpponent: vec4f, // rgb
}
@group(0) @binding(0) var<uniform> u: Uniforms;
`

const TEXTURE = /* wgsl */ `
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
`

export const STONE = /* wgsl */ `${UNIFORMS}${TEXTURE}
struct VsOut {
	@builtin(position) position: vec4f,
	@location(0) normal: vec3f,
	@location(1) uv: vec2f,
	@location(2) alpha: f32,
}

@vertex
fn vs(
	@location(0) aPos: vec3f,
	@location(1) aNormal: vec3f,
	@location(2) aA: vec4f,
	@location(3) aB: vec4f,
) -> VsOut {
	let r = u.params.x * aA.w;
	let world = vec3f(aA.x + aPos.x * r, aA.z + aPos.y * r, aA.y + aPos.z * r);
	// The look atlas is 2x2 tiles of the stone seen from above, row by row, as shared/look.ts tileOf numbers them.
	// The rim samples a little inside the painted stone.
	let tile = vec2f(aB.y % 2.0, floor(aB.y / 2.0));
	var out: VsOut;
	out.position = u.viewProj * vec4f(world, 1.0);
	out.normal = aNormal;
	out.uv = (tile + 0.5 + aPos.xz * 0.45) / 2.0;
	out.alpha = aB.x;
	return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
	let light = normalize(vec3f(-0.35, 0.85, -0.4));
	let flatFace = u.params.y; // 1 for Paper stones: a flat face with no light and no gloss
	let n = normalize(in.normal);
	let paint = textureSample(tex, samp, in.uv);
	let shade = mix(0.55 + 0.5 * max(dot(n, light), 0.0), 1.0, flatFace);
	// The eye is straight above, so the half vector leans from the light toward up.
	let gloss = pow(max(dot(n, normalize(light + vec3f(0.0, 1.0, 0.0))), 0.0), 48.0) * 0.35 * (1.0 - flatFace);
	return vec4f(paint.rgb * shade + vec3f(gloss) * paint.a, paint.a) * in.alpha;
}
`

export const SHADOW = /* wgsl */ `${UNIFORMS}
struct VsOut {
	@builtin(position) position: vec4f,
	@location(0) p: vec2f, // in stone radii
	@location(1) @interpolate(flat) a: vec4f, // scale, rise in stone radii
	@location(2) @interpolate(flat) b: vec4f,
}

@vertex
fn vs(@location(0) aCorner: vec2f, @location(2) aA: vec4f, @location(3) aB: vec4f) -> VsOut {
	let base = u.params.x;
	// A quad of 2 x 2 stone radii centred on the stone, in the board plane.
	let offset = aCorner * base * 2.0;
	var out: VsOut;
	out.position = u.viewProj * vec4f(aA.x + offset.x, 0.0, aA.y + offset.y, 1.0);
	out.p = aCorner * 2.0;
	out.a = vec4f(aA.w, aA.z / base, 0.0, 0.0);
	out.b = aB;
	return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
	let scale = in.a.x;
	// The shadow stays on the ground, offset from the stone, and widens as the stone floats.
	let radius = scale * (1.0 + in.a.y / 4.0);
	let edge = 1.0 - smoothstep(radius * 0.8, radius, length(in.p - u.offset.xy));
	let tint = select(u.shadowYou.rgb, u.shadowOpponent.rgb, in.b.y % 2.0 >= 0.5);
	let color = vec4f(tint * 0.85 * edge, 0.85 * edge);
	// The ring of a selected stone: 1.22 radii out, 0.16 wide.
	let width = fwidth(length(in.p));
	let ring = (1.0 - smoothstep(0.08 * scale - width, 0.08 * scale + width, abs(length(in.p) - 1.22 * scale))) * in.b.z;
	return (vec4f(u.ring.rgb * ring, ring) + color * (1.0 - ring)) * in.b.x;
}
`

export const BOARD = /* wgsl */ `${UNIFORMS}${TEXTURE}
struct VsOut {
	@builtin(position) position: vec4f,
	@location(0) uv: vec2f,
}

@vertex
fn vs(@location(0) aCorner: vec2f) -> VsOut {
	var out: VsOut;
	out.uv = aCorner * 0.5 + 0.5;
	out.position = u.viewProj * vec4f(out.uv.x * u.params.z, 0.0, out.uv.y * u.params.w, 1.0);
	return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
	return textureSample(tex, samp, in.uv);
}
`
