import type { BoardData, BoardTheme } from "../renderer"
import { newCanvas } from "../shared/canvas"
import type { AnyCanvas, Ctx2D } from "../shared/canvas"
import type { Layout } from "../shared/layout"
import { toScreen } from "../shared/layout"
import type { ThemeFade } from "../shared/look-state"
import { chips, grainPixels, pebbles, seedOf, waves, wobble } from "../shared/noise"
import { THEMES } from "../shared/themes"
import type { LineLight, ThemeSpec } from "../shared/themes"

type Ctx = Ctx2D

const GRAIN_TILE = 256

const circle = (c: Ctx, x: number, y: number, r: number) => {
	c.beginPath()
	c.arc(x, y, r, 0, Math.PI * 2)
}

const framePath = (c: Ctx, l: Layout, dx = 0, dy = 0) => {
	const f = l.frame
	c.beginPath()
	c.roundRect(f.x + dx, f.y + dy, f.w, f.h, f.radius)
}

/** Grain as a tiling pattern of black pixels at about one CSS pixel, so it does not grow with the board. */
const grainPattern = (c: Ctx, theme: BoardTheme): CanvasPattern | null => {
	const tile = newCanvas(GRAIN_TILE, GRAIN_TILE)
	const t = tile.getContext("2d")
	if (!t) {
		return null
	}
	t.putImageData(new ImageData(grainPixels(GRAIN_TILE, seedOf(`${theme}:grain`)), GRAIN_TILE), 0, 0)
	return c.createPattern(tile, "repeat")
}

const drawTexture = (c: Ctx, l: Layout, spec: ThemeSpec, theme: BoardTheme) => {
	const { frame: f, scale: s } = l
	const { texture } = spec
	const seed = seedOf(theme)
	if (texture.kind === "wood") {
		c.strokeStyle = texture.color
		c.globalAlpha = texture.alpha
		for (const wave of waves(seed, f.h / s)) {
			c.lineWidth = wave.width * s
			c.beginPath()
			for (let x = 0; x <= f.w; x += s * 0.2) {
				const y =
					f.y +
					(wave.y +
						wave.amplitude * Math.sin((x / s / wave.wavelength) * Math.PI * 2 + wave.phase)) *
						s
				if (x) {
					c.lineTo(f.x + x, y)
				} else {
					c.moveTo(f.x + x, y)
				}
			}
			c.stroke()
		}
	} else if (texture.kind === "chips") {
		for (const chip of chips(seed, f.w / s, f.h / s, texture.colors.length)) {
			c.beginPath()
			chip.points.forEach(([x, y], i) => {
				if (i) {
					c.lineTo(f.x + x * s, f.y + y * s)
				} else {
					c.moveTo(f.x + x * s, f.y + y * s)
				}
			})
			c.closePath()
			c.fillStyle = texture.colors[chip.color] ?? texture.colors[0] ?? "#000"
			c.fill()
		}
	} else if (texture.kind === "pebbles") {
		c.fillStyle = texture.color
		c.globalAlpha = texture.alpha
		for (const p of pebbles(seed, f.w / s, f.h / s)) {
			c.beginPath()
			c.ellipse(f.x + p.x * s, f.y + p.y * s, p.rx * s, p.ry * s, 0, 0, Math.PI * 2)
			c.fill()
		}
	}
	c.globalAlpha = 1
}

/** The 20 lines. Every line is straight, so its two ends are enough, and chalk wanders between them. */
const strokeLines = (
	c: Ctx,
	l: Layout,
	board: BoardData,
	spec: ThemeSpec["line"],
	seed: number,
	look: { color: string; width: number; dx: number; dy: number },
) => {
	const s = l.scale
	c.strokeStyle = look.color
	c.lineWidth = look.width * s
	c.lineCap = c.lineJoin = "round"
	c.globalAlpha = spec.alpha
	c.beginPath()
	board.lines.forEach((line, k) => {
		const a = toScreen(l, line[0] ?? "")
		const b = toScreen(l, line.at(-1) ?? "")
		if (!a || !b) {
			return
		}
		const [ax, ay] = [a.x + look.dx * s, a.y + look.dy * s]
		const [bx, by] = [b.x + look.dx * s, b.y + look.dy * s]
		const length = Math.hypot(bx - ax, by - ay) || 1
		const n = spec.wobble > 0 ? Math.ceil(length / (s * 0.3)) : 1
		const off = spec.wobble > 0 ? wobble(seed + k, n, spec.wobble) : []
		for (let i = 0; i <= n; i++) {
			const u = i / n
			const side = (off[i] ?? 0) * s
			const x = ax + (bx - ax) * u - ((by - ay) / length) * side
			const y = ay + (by - ay) * u + ((bx - ax) / length) * side
			if (i) {
				c.lineTo(x, y)
			} else {
				c.moveTo(x, y)
			}
		}
	})
	c.stroke()
	c.globalAlpha = 1
}

/** One theme's board, all of it: the frame, its texture, the triangles, the lines and the points. */
const paintTheme = (
	c: Ctx,
	l: Layout,
	board: BoardData,
	theme: BoardTheme,
	grain: CanvasPattern | null,
) => {
	const spec = THEMES[theme]
	const { frame: f, scale: s } = l
	c.save()
	c.fillStyle = spec.edge.color
	c.globalAlpha = spec.edge.alpha
	framePath(c, l, spec.edge.dx * s, spec.edge.dy * s)
	c.fill()
	c.globalAlpha = 1
	c.fillStyle = spec.frame
	framePath(c, l)
	c.fill()

	c.save()
	framePath(c, l)
	c.clip()
	drawTexture(c, l, spec, theme)
	const corner = toScreen(l, "0,2")
	const opposite = toScreen(l, "4,6")
	if (spec.field && corner && opposite) {
		c.fillStyle = spec.field
		c.fillRect(
			Math.min(corner.x, opposite.x),
			Math.min(corner.y, opposite.y),
			Math.abs(corner.x - opposite.x),
			Math.abs(corner.y - opposite.y),
		)
	}
	c.restore()

	const tri = spec.triangle
	if (tri) {
		c.lineJoin = "round"
		for (const t of l.triangles) {
			// Yours is the one at the bottom of the screen.
			const yours = t.reduce((sum, p) => sum + p.y, 0) / t.length > f.y + f.h / 2
			c.fillStyle = c.strokeStyle = yours ? tri.yours : tri.theirs
			c.beginPath()
			t.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
			c.closePath()
			c.fill()
			if (tri.outline) {
				c.strokeStyle = tri.outline.color
				c.lineWidth = tri.outline.width * s
				c.stroke()
			}
		}
	}

	if (spec.grain > 0 && grain) {
		c.save()
		framePath(c, l)
		c.clip()
		c.globalAlpha = spec.grain
		c.fillStyle = grain
		c.fillRect(f.x, f.y, f.w, f.h)
		c.restore()
	}

	const { line } = spec
	const seed = seedOf(`${theme}:lines`)
	const light = (look: LineLight) => strokeLines(c, l, board, line, seed, look)
	if (line.light && !line.light.over) {
		light(line.light)
	}
	strokeLines(c, l, board, line, seed, { ...line, dx: 0, dy: 0 })
	if (line.light?.over) {
		light(line.light)
	}

	c.fillStyle = spec.dot.color
	for (const p of l.positions.values()) {
		circle(c, p.x, p.y, s * spec.dot.r)
		c.fill()
	}
	c.restore()
}

/** Everything that decides how a board looks at one size, as a string. */
const keyOf = (c: Ctx, l: Layout, board: BoardData, theme: BoardTheme) => {
	const { frame: f } = l
	const first = l.positions.values().next().value
	return [
		theme,
		c.canvas.width,
		c.canvas.height,
		l.scale,
		f.x,
		f.y,
		f.w,
		f.h,
		board.points.length,
		board.lines.length,
		l.triangles.length,
		first?.x,
		first?.y,
	].join()
}

/**
 * The textured boards of one renderer. A board is painted once per theme and size into an offscreen canvas, and every
 * frame after that copies it, so noise is never generated while a stone moves. It holds one canvas per theme, and
 * a resize or a new board replaces it. Each renderer makes its own, so nothing is shared between two screens.
 */
export const createBoardArt = () => {
	const cache = new Map<BoardTheme, { key: string; canvas: AnyCanvas }>()
	const grains = new Map<BoardTheme, CanvasPattern | null>()

	const copyOf = (
		c: Ctx,
		l: Layout,
		board: BoardData,
		theme: BoardTheme,
		dpr: number,
	): AnyCanvas | null => {
		const key = keyOf(c, l, board, theme)
		const hit = cache.get(theme)
		if (hit?.key === key) {
			return hit.canvas
		}
		const canvas = hit?.canvas ?? newCanvas()
		canvas.width = c.canvas.width
		canvas.height = c.canvas.height
		const off = canvas.getContext("2d")
		if (!off) {
			return null
		}
		off.setTransform(dpr, 0, 0, dpr, 0, 0)
		if (!grains.has(theme)) {
			grains.set(theme, grainPattern(off, theme))
		}
		paintTheme(off, l, board, theme, grains.get(theme) ?? null)
		cache.set(theme, { key, canvas })
		return canvas
	}

	/** Draws the board of `fade.to` over that of `fade.from`, at the context's current transform. */
	return (c: Ctx, l: Layout, board: BoardData, fade: ThemeFade) => {
		const alpha = c.globalAlpha
		const dpr = c.getTransform().a
		c.save()
		c.setTransform(1, 0, 0, 1, 0, 0) // the copies are in device pixels
		for (const [theme, opacity] of [
			[fade.from, 1],
			[fade.to, fade.t],
		] as const) {
			const canvas = theme ? copyOf(c, l, board, theme, dpr) : null
			if (canvas) {
				c.globalAlpha = alpha * opacity
				c.drawImage(canvas, 0, 0)
			}
		}
		c.restore()
	}
}
export type BoardArt = ReturnType<typeof createBoardArt>
