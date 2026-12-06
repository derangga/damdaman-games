// GLSL ES 3.00. Locations 0 and 1 are per vertex, 2 and 3 are per instance:
// aA = (x, z, rise, scale), aB = (alpha, tile, ring, unused), as packed by shared/instances.ts.
// Every fragment shader writes premultiplied alpha, and the blend is ONE, ONE_MINUS_SRC_ALPHA.
// World units are CSS pixels, x right, z down the screen, y up from the board.

export const STONE_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aA;
layout(location = 3) in vec4 aB;
uniform mat4 uViewProj;
uniform float uBase; // the stone's radius at scale 1, in pixels
out vec3 vNormal;
out vec2 vUv;
out float vAlpha;
void main() {
	float r = uBase * aA.w;
	vec3 world = vec3(aA.x + aPos.x * r, aA.z + aPos.y * r, aA.y + aPos.z * r);
	gl_Position = uViewProj * vec4(world, 1.0);
	vNormal = aNormal;
	// The look atlas is 2x2 tiles of the stone seen from above, row by row, as shared/look.ts tileOf numbers them.
	// The rim samples a little inside the painted stone.
	vec2 tile = vec2(mod(aB.y, 2.0), floor(aB.y / 2.0));
	vUv = (tile + 0.5 + aPos.xz * 0.45) / 2.0;
	vAlpha = aB.x;
}`

export const STONE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
uniform float uFlat; // 1 for Paper stones: a flat face with no light and no gloss
in vec3 vNormal;
in vec2 vUv;
in float vAlpha;
out vec4 outColor;
const vec3 LIGHT = normalize(vec3(-0.35, 0.85, -0.4));
void main() {
	vec3 n = normalize(vNormal);
	vec4 paint = texture(uAtlas, vUv);
	float shade = mix(0.55 + 0.5 * max(dot(n, LIGHT), 0.0), 1.0, uFlat);
	// The eye is straight above, so the half vector leans from the light toward up.
	float gloss = pow(max(dot(n, normalize(LIGHT + vec3(0.0, 1.0, 0.0))), 0.0), 48.0) * 0.35 * (1.0 - uFlat);
	outColor = vec4(paint.rgb * shade + vec3(gloss) * paint.a, paint.a) * vAlpha;
}`

export const SHADOW_VERT = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 2) in vec4 aA;
layout(location = 3) in vec4 aB;
uniform mat4 uViewProj;
uniform float uBase;
out vec2 vP;
flat out vec4 vA;
flat out vec4 vB;
void main() {
	// A quad of 2 x 2 stone radii centred on the stone, in the board plane.
	vec2 offset = aCorner * uBase * 2.0;
	gl_Position = uViewProj * vec4(aA.x + offset.x, 0.0, aA.y + offset.y, 1.0);
	vP = aCorner * 2.0; // in stone radii
	vA = vec4(aA.w, aA.z / uBase, 0.0, 0.0);
	vB = aB;
}`

export const SHADOW_FRAG = `#version 300 es
precision highp float;
uniform vec3 uShadow[2]; // you, opponent: the look of tile mod 2, see shared/look.ts tileOf
uniform vec3 uRing;
uniform vec2 uOffset; // where the shadow sits from the stone, in stone radii
in vec2 vP;
flat in vec4 vA; // scale, rise in stone radii
flat in vec4 vB;
out vec4 outColor;
void main() {
	float scale = vA.x;
	// The shadow stays on the ground, offset from the stone, and widens as the stone floats.
	float radius = scale * (1.0 + vA.y / 4.0);
	float edge = 1.0 - smoothstep(radius * 0.8, radius, length(vP - uOffset));
	vec4 color = vec4(uShadow[int(mod(vB.y, 2.0))] * 0.85 * edge, 0.85 * edge);
	// The ring of a selected stone: 1.22 radii out, 0.16 wide.
	float width = fwidth(length(vP));
	float ring = (1.0 - smoothstep(0.08 * scale - width, 0.08 * scale + width, abs(length(vP) - 1.22 * scale))) * vB.z;
	outColor = (vec4(uRing * ring, ring) + color * (1.0 - ring)) * vB.x;
}`

export const BOARD_VERT = `#version 300 es
layout(location = 0) in vec2 aCorner;
uniform mat4 uViewProj;
uniform vec2 uSize;
out vec2 vUv;
void main() {
	vUv = aCorner * 0.5 + 0.5;
	gl_Position = uViewProj * vec4(vUv.x * uSize.x, 0.0, vUv.y * uSize.y, 1.0);
}`

export const BOARD_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uBoard;
in vec2 vUv;
out vec4 outColor;
void main() {
	outColor = texture(uBoard, vUv);
}`
