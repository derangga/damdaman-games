/** A stand-in for the browser's AudioContext. It records what the audio graph does, so no real Web Audio is needed. */
export const fakeAudio = () => {
	const started: Array<{ buffer: unknown; rate: number; pan: number; when: number }> = []
	const gains: Array<{ gain: { value: number } }> = []
	const calls: Array<string> = []
	let currentTime = 10
	const context = {
		get currentTime() {
			return currentTime
		},
		state: "suspended",
		destination: {},
		createGain: () => {
			const gain = { gain: { value: 1 }, connect: () => {} }
			gains.push(gain)
			return gain
		},
		createBuffer: (_channels: number, length: number) => ({
			length,
			data: new Float32Array(length),
			getChannelData() {
				return this.data
			},
		}),
		createStereoPanner: () => ({ pan: { value: 0 }, connect: () => {} }),
		createBufferSource: () => {
			const source = {
				buffer: null as unknown,
				playbackRate: { value: 1 },
				pan: 0,
				connect: (node: { pan?: { value: number } }) => {
					source.pan = node.pan?.value ?? 0
				},
				start: (when: number) =>
					started.push({
						buffer: source.buffer,
						rate: source.playbackRate.value,
						// The panner is connected before start, so its value is final here.
						pan: source.pan,
						when,
					}),
			}
			return source
		},
		decodeAudioData: (bytes: ArrayBuffer) => Promise.resolve({ decoded: bytes.byteLength }),
		resume: () => {
			calls.push("resume")
			return Promise.resolve()
		},
		suspend: () => {
			calls.push("suspend")
			return Promise.resolve()
		},
		close: () => {
			calls.push("close")
			return Promise.resolve()
		},
	}
	return {
		context,
		started,
		gains,
		calls,
		setTime: (time: number) => {
			currentTime = time
		},
	}
}
