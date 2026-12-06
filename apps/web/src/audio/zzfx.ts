/*
 * ZzFX - Zuper Zmall Zound Zynth v1.4.0 by Frank Force
 * https://github.com/KilledByAPixel/ZzFX
 *
 * ZzFX MIT License
 *
 * Copyright (c) 2019 - Frank Force
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Adapted from ZzFX's `buildSamples`: TypeScript, named parameters instead of a positional list, and no playback.
 * The caller puts the samples in an AudioBuffer, so every sound goes through one audio graph.
 */

/** The sample rate the samples are made at. The AudioBuffer is created with it too. */
export const ZZFX_RATE = 44_100

/** ZzFX's 20 parameters, by name. Every one is optional and keeps ZzFX's default. */
export type ZzfxParams = {
	volume?: number
	/** Random pitch change per generation. 0 here, because the player varies the pitch at play time. */
	randomness?: number
	/** Hz */
	frequency?: number
	/** Seconds */
	attack?: number
	sustain?: number
	release?: number
	/** 0 sine, 1 triangle, 2 saw, 3 tan, 4 noise, 5 square */
	wave?: number
	waveCurve?: number
	slide?: number
	deltaSlide?: number
	pitchJump?: number
	pitchJumpTime?: number
	repeatTime?: number
	noise?: number
	modulation?: number
	bitCrush?: number
	delay?: number
	sustainVolume?: number
	decay?: number
	tremolo?: number
	/** Positive low-pass, negative high-pass, in Hz. */
	filter?: number
}

const PI2 = Math.PI * 2
const sign = (v: number) => (v < 0 ? -1 : 1)

/** One mono sound of ZzFX samples, -1 to 1. */
export const zzfxSamples = ({
	volume = 1,
	randomness = 0,
	frequency: hz = 220,
	attack: attackSec = 0,
	sustain: sustainSec = 0,
	release: releaseSec = 0.1,
	wave = 0,
	waveCurve = 1,
	slide: slideIn = 0,
	deltaSlide: deltaSlideIn = 0,
	pitchJump: pitchJumpIn = 0,
	pitchJumpTime: pitchJumpTimeIn = 0,
	repeatTime: repeatTimeIn = 0,
	noise = 0,
	modulation: modulationIn = 0,
	bitCrush = 0,
	delay: delayIn = 0,
	sustainVolume = 1,
	decay: decayIn = 0,
	tremolo = 0,
	filter = 0,
}: ZzfxParams = {}): Float32Array => {
	const sampleRate = ZZFX_RATE
	let slide = slideIn * ((500 * PI2) / sampleRate / sampleRate)
	const startSlide = slide
	let frequency = hz * (((1 + randomness * 2 * Math.random() - randomness) * PI2) / sampleRate)
	let startFrequency = frequency
	let modOffset = 0
	let repeat = 0
	let crush = 0
	let jump = 1
	let t = 0
	let s = 0
	let x1 = 0
	let x2 = 0
	let y1 = 0
	let y2 = 0

	// biquad low-pass or high-pass filter
	const quality = 2
	const w = (PI2 * Math.abs(filter) * 2) / sampleRate
	const cos = Math.cos(w)
	const alpha = Math.sin(w) / 2 / quality
	const a0 = 1 + alpha
	const a1 = (-2 * cos) / a0
	const a2 = (1 - alpha) / a0
	const b0 = (1 + sign(filter) * cos) / 2 / a0
	const b1 = -(sign(filter) + cos) / a0
	const b2 = b0

	// scale by sample rate
	const attack = attackSec * sampleRate || 9 // at least 9 samples, or the start pops
	const decay = decayIn * sampleRate
	const sustain = sustainSec * sampleRate
	const release = releaseSec * sampleRate
	const delay = delayIn * sampleRate
	const deltaSlide = (deltaSlideIn * 500 * PI2) / sampleRate ** 3
	const modulation = (modulationIn * PI2) / sampleRate
	const pitchJump = (pitchJumpIn * PI2) / sampleRate
	const pitchJumpTime = pitchJumpTimeIn * sampleRate
	const repeatTime = (repeatTimeIn * sampleRate) | 0

	const length = (attack + decay + sustain + release + delay) | 0
	const b = new Float32Array(length > 0 ? length : 0)

	for (let i = 0; i < length; b[i++] = s * volume) {
		if (!(++crush % ((bitCrush * 100) | 0))) {
			s = wave
				? wave > 1
					? wave > 2
						? wave > 3
							? wave > 4
								? (t / PI2) % 1 < waveCurve / 2
									? 1
									: -1 // 5 square duty
								: Math.sin(t ** 3) // 4 noise
							: Math.max(Math.min(Math.tan(t), 1), -1) // 3 tan
						: 1 - (((((2 * t) / PI2) % 2) + 2) % 2) // 2 saw
					: 1 - 4 * Math.abs(Math.round(t / PI2) - t / PI2) // 1 triangle
				: Math.sin(t) // 0 sine

			s =
				(repeatTime ? 1 - tremolo + tremolo * Math.sin((PI2 * i) / repeatTime) : 1) *
				(wave > 4 ? s : sign(s) * Math.abs(s) ** waveCurve) *
				(i < attack
					? i / attack
					: i < attack + decay
						? 1 - ((i - attack) / decay) * (1 - sustainVolume)
						: i < attack + decay + sustain
							? sustainVolume
							: i < length - delay
								? ((length - i - delay) / release) * sustainVolume
								: 0)

			s = delay
				? s / 2 +
					(delay > i
						? 0
						: (i < length - delay ? 1 : (length - i) / delay) *
							((b[(i - delay) | 0] ?? 0) / 2 / volume))
				: s

			if (filter) {
				const x = s
				s = y1 = b2 * x2 + b1 * (x2 = x1) + b0 * (x1 = x) - a2 * y2 - a1 * (y2 = y1)
			}
		}

		const f = (frequency += slide += deltaSlide) * Math.cos(modulation * modOffset++)
		t += f + f * noise * (((i * i * PI2) % 2) - 1)

		if (jump && ++jump > pitchJumpTime) {
			frequency += pitchJump
			startFrequency += pitchJump
			jump = 0
		}

		if (repeatTime && !(++repeat % repeatTime)) {
			frequency = startFrequency
			slide = startSlide
			jump ||= 1
		}
	}
	return b
}
