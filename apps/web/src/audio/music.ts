import { audioOutput } from "./engine"
import { BEATS_BY_STEP, LOOP_STEPS, STEPS_PER_BAR, STEP_SECONDS } from "./score"
import type { Beat } from "./score"

export type Bus = { input: GainNode; echo: GainNode; noise: AudioBuffer }

const LOOKAHEAD = 0.4
const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

const envelope = (
	ctx: BaseAudioContext,
	to: AudioNode,
	when: number,
	peak: number,
	tail: number,
	attack = 0.005,
) => {
	const gain = ctx.createGain()
	gain.gain.setValueAtTime(0.0001, when)
	gain.gain.linearRampToValueAtTime(Math.max(peak, 0.0002), when + attack)
	gain.gain.exponentialRampToValueAtTime(0.0001, when + attack + tail)
	gain.connect(to)
	return gain
}

const tone = (
	ctx: BaseAudioContext,
	type: OscillatorType,
	from: number,
	when: number,
	length: number,
	to: AudioNode,
	end = from,
) => {
	const osc = ctx.createOscillator()
	osc.type = type
	osc.frequency.setValueAtTime(from, when)
	if (end !== from) {
		osc.frequency.exponentialRampToValueAtTime(end, when + length)
	}
	osc.connect(to)
	osc.start(when)
	osc.stop(when + length + 0.05)
	return osc
}

/** The bus feeds `out`. The echo send gives the bells their dotted-eighth tail. */
export const makeBus = (ctx: BaseAudioContext, out: AudioNode): Bus => {
	const input = ctx.createGain()
	const squash = ctx.createDynamicsCompressor()
	input.connect(squash)
	squash.connect(out)
	const echo = ctx.createGain()
	echo.gain.value = 0.3
	const delay = ctx.createDelay(1)
	delay.delayTime.value = STEP_SECONDS * 3
	const feedback = ctx.createGain()
	feedback.gain.value = 0.35
	const dull = ctx.createBiquadFilter()
	dull.type = "lowpass"
	dull.frequency.value = 2500
	echo.connect(delay)
	delay.connect(dull)
	dull.connect(feedback)
	feedback.connect(delay)
	dull.connect(input)
	const noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.25), ctx.sampleRate)
	const data = noise.getChannelData(0)
	for (let i = 0; i < data.length; i++) {
		data[i] = Math.random() * 2 - 1
	}
	return { input, echo, noise }
}

/** `sparkle` doubles the bells an octave up, so the second pass through the loop is not a copy of the first. */
export const playBeat = (
	ctx: BaseAudioContext,
	bus: Bus,
	beat: Beat,
	when: number,
	sparkle = false,
) => {
	const { input, echo, noise } = bus
	const f = hertz(beat.midi)
	const { vel } = beat
	switch (beat.voice) {
		case "bell": {
			for (const [mult, peak, tail] of sparkle
				? ([
						[1, 0.2, 1.1],
						[3, 0.07, 0.35],
						[2, 0.06, 0.6],
					] as const)
				: ([
						[1, 0.2, 1.1],
						[3, 0.07, 0.35],
					] as const)) {
				const gain = envelope(ctx, input, when, peak * vel, tail)
				gain.connect(echo)
				tone(ctx, "sine", f * mult, when, tail + 0.01, gain)
			}
			break
		}
		case "bass": {
			const lowpass = ctx.createBiquadFilter()
			lowpass.type = "lowpass"
			lowpass.frequency.value = 500
			lowpass.connect(envelope(ctx, input, when, 0.16 * vel, beat.steps * STEP_SECONDS, 0.01))
			tone(ctx, "sawtooth", f, when, beat.steps * STEP_SECONDS + 0.2, lowpass)
			break
		}
		case "pad": {
			const gain = envelope(ctx, input, when, 0.04, 2.1, 0.6)
			tone(ctx, "sine", f, when, 2.8, gain).detune.value = (beat.midi % 3) * 6 - 6
			break
		}
		case "kick":
			tone(ctx, "sine", 130, when, 0.14, envelope(ctx, input, when, 0.5 * vel, 0.2, 0.002), 45)
			break
		case "hat": {
			const source = ctx.createBufferSource()
			source.buffer = noise
			const highpass = ctx.createBiquadFilter()
			highpass.type = "highpass"
			highpass.frequency.value = 7000
			source.connect(highpass)
			highpass.connect(envelope(ctx, input, when, 0.07 * vel, 0.045, 0.002))
			source.start(when)
			source.stop(when + 0.1)
			break
		}
		case "tok":
			tone(
				ctx,
				"triangle",
				620,
				when,
				0.07,
				envelope(ctx, input, when, 0.14 * vel, 0.07, 0.002),
				430,
			)
			break
	}
}

let wanted = false
let timer: ReturnType<typeof setInterval> | undefined
let live: { ctx: AudioContext; bus: Bus; faded: boolean } | null = null
let step = 0
let nextTime = 0

const tick = () => {
	const out = audioOutput()
	if (!out) {
		live = null
		return
	}
	if (live?.ctx !== out.audio) {
		live = { ctx: out.audio, bus: makeBus(out.audio, out.music), faded: true }
		live.bus.input.gain.value = 0
		step = 0
	}
	const { ctx, bus } = live
	if (wanted === live.faded) {
		live.faded = !wanted
		bus.input.gain.cancelScheduledValues(ctx.currentTime)
		bus.input.gain.setTargetAtTime(wanted ? 1 : 0, ctx.currentTime, wanted ? 0.5 : 0.25)
	}
	if (!wanted) {
		return
	}
	if (nextTime < ctx.currentTime) {
		// A late start or a long pause: pick up on the next bar line instead of racing to catch up.
		step = Math.ceil(step / STEPS_PER_BAR) * STEPS_PER_BAR
		nextTime = ctx.currentTime + 0.05
	}
	while (nextTime < ctx.currentTime + LOOKAHEAD) {
		const sparkle = Math.floor(step / LOOP_STEPS) % 2 === 1
		for (const beat of BEATS_BY_STEP[step % LOOP_STEPS] ?? []) {
			playBeat(ctx, bus, beat, nextTime, sparkle)
		}
		step++
		nextTime += STEP_SECONDS
	}
}

/** Silent until the first tap unlocks audio, then it fades in. The loop pauses with the tab, because the audio clock does. */
export const setMusic = (on: boolean) => {
	wanted = on
	timer ??= setInterval(tick, 100)
}
