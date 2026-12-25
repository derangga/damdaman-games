import type { Title } from "@damdaman/protocol"
import { Show } from "solid-js"

// The art is the approved design's, shape for shape.

/** `x` and `fs` place the name, `p` colours the plate, `e` its edge, `t` the letters and `o` their outline. */
export const KINDS: Readonly<
	Record<
		Title,
		Readonly<
			Record<"p1" | "p2" | "e1" | "e2" | "t1" | "t2" | "t3" | "o", string> & {
				x: number
				fs: number
			}
		>
	>
> = {
	tuyul: {
		x: 214,
		fs: 38,
		p1: "#1a5a3e",
		p2: "#0a261b",
		e1: "#8df0b4",
		e2: "#2f8f5d",
		t1: "#f2fff6",
		t2: "#b9f5cd",
		t3: "#62d08e",
		o: "#06180f",
	},
	buto: {
		x: 216,
		fs: 40,
		p1: "#5b4d40",
		p2: "#251d17",
		e1: "#cbb08c",
		e2: "#6d5a45",
		t1: "#fff2d8",
		t2: "#ffc885",
		t3: "#e07b2e",
		o: "#150d08",
	},
	rahwana: {
		x: 216,
		fs: 40,
		p1: "#3a0c08",
		p2: "#100203",
		e1: "#ffc64d",
		e2: "#c2391a",
		t1: "#fffbe6",
		t2: "#ffd45c",
		t3: "#ff7a1a",
		o: "#1d0302",
	},
	jago: {
		x: 224,
		fs: 38,
		p1: "#8a2a16",
		p2: "#430f08",
		e1: "#ffc05a",
		e2: "#c25a1e",
		t1: "#fffaf0",
		t2: "#ffe6ae",
		t3: "#ffb74a",
		o: "#2d0904",
	},
	pendekar: {
		x: 218,
		fs: 42,
		p1: "#3a4658",
		p2: "#141a24",
		e1: "#e6f0ff",
		e2: "#6e84a3",
		t1: "#ffffff",
		t2: "#dbe7f7",
		t3: "#8fa9c9",
		o: "#0b0f16",
	},
	senopati: {
		x: 220,
		fs: 42,
		p1: "#7a4a18",
		p2: "#2f1905",
		e1: "#ffd08a",
		e2: "#a8692a",
		t1: "#fff8e6",
		t2: "#ffdc9a",
		t3: "#e39a40",
		o: "#1f1003",
	},
	mahapatih: {
		x: 230,
		fs: 42,
		p1: "#4b2385",
		p2: "#1a0a36",
		e1: "#ffe08a",
		e2: "#c8922e",
		t1: "#fffbe2",
		t2: "#ffe08a",
		t3: "#e2a332",
		o: "#12062a",
	},
	cakrawarti: {
		x: 236,
		fs: 42,
		p1: "#1d1746",
		p2: "#070613",
		e1: "#ffe9a8",
		e2: "#9be7ff",
		t1: "#ffffff",
		t2: "#fff3c9",
		t3: "#a8e6ff",
		o: "#05040f",
	},
	"juru-kunci": {
		x: 230,
		fs: 40,
		p1: "#1f4668",
		p2: "#0a1a2c",
		e1: "#b9dcf8",
		e2: "#4b7ca6",
		t1: "#ffffff",
		t2: "#d4eaff",
		t3: "#86bdea",
		o: "#061120",
	},
	"tiga-jurus": {
		x: 220,
		fs: 40,
		p1: "#2b2b36",
		p2: "#0d0d12",
		e1: "#d5d5e2",
		e2: "#5f5f72",
		t1: "#ffffff",
		t2: "#f2f2f8",
		t3: "#b9b9ca",
		o: "#050507",
	},
	kebal: {
		x: 234,
		fs: 44,
		p1: "#11646a",
		p2: "#052629",
		e1: "#a6fff5",
		e2: "#2f9c97",
		t1: "#ffffff",
		t2: "#c9fff8",
		t3: "#5fe0d5",
		o: "#021517",
	},
}

// Drawn twice, behind the plate and over its face, so they can leave the edge without sliding down the face.
const Fingers = () => (
	<g fill="#b5efc9" stroke="#0c2a1f" stroke-width="1.500">
		<rect x="66" y="40" width="8" height="14" rx="4"></rect>
		<rect x="75" y="40" width="8" height="15" rx="4"></rect>
		<rect x="102" y="40" width="8" height="15" rx="4"></rect>
		<rect x="111" y="40" width="8" height="14" rx="4"></rect>
	</g>
)

/** What sits behind the plate. */
export const Behind = (props: { title: Title }) => (
	<>
		<Show when={props.title === "tuyul"}>
			<g data-m="peek">
				<path d="M70 36L54 22L76 24ZM114 36L130 22L108 24Z" fill="#7fc99a"></path>
				<ellipse cx="92" cy="40" rx="25" ry="24" fill="#b5efc9"></ellipse>
				<path
					d="M88 17Q92 8 98 14"
					fill="none"
					stroke="#7fc99a"
					stroke-width="3"
					stroke-linecap="round"
				></path>
				<g data-m="blink" style="transform-box: fill-box; transform-origin: center">
					<ellipse cx="83" cy="35" rx="5" ry="6.5" fill="#0c2a1f"></ellipse>
					<ellipse cx="102" cy="35" rx="5" ry="6.5" fill="#0c2a1f"></ellipse>
					<circle cx="85" cy="32.500" r="1.800" fill="#ffffff"></circle>
					<circle cx="104" cy="32.500" r="1.800" fill="#ffffff"></circle>
				</g>
			</g>
			<g data-m="hands">
				<Fingers />
			</g>
		</Show>
		<Show when={props.title === "buto"}>
			<path
				d="M64 54C46 38 48 16 68 2C66 20 76 34 94 52Z"
				fill="#f4e3bf"
				stroke="#8c7248"
				stroke-width="2"
			></path>
			<path
				d="M146 54C164 38 162 16 142 2C144 20 134 34 116 52Z"
				fill="#f4e3bf"
				stroke="#8c7248"
				stroke-width="2"
			></path>
		</Show>
		<Show when={props.title === "mahapatih"}>
			<g data-m="spinSlow" style="transform-origin: 74px 54px">
				<path
					d="M74 2L81 29L111 17L99 47L126 54L99 61L111 91L81 79L74 106L67 79L37 91L49 61L22 54L49 47L37 17L67 29Z"
					fill="#ffd76a"
				></path>
				<path
					d="M74 14L79 38L98 30L90 49L114 54L90 59L98 78L79 70L74 94L69 70L50 78L58 59L34 54L58 49L50 30L69 38Z"
					fill="#b9791a"
				></path>
			</g>
		</Show>
		<Show when={props.title === "cakrawarti"}>
			<g data-m="spin" style="transform-origin: 70px 58px">
				<path
					d="M70 4L78 18L70 24L62 18ZM70 112L62 98L70 92L78 98ZM16 58L30 50L36 58L30 66ZM124 58L110 66L104 58L110 50ZM32 20L47 24L46 34L36 35ZM108 96L93 92L94 82L104 81ZM108 20L104 35L94 34L93 24ZM32 96L36 81L46 82L47 92Z"
					fill="#fff0bd"
				></path>
				<circle cx="70" cy="58" r="37" fill="#171238" stroke="#ffe9a8" stroke-width="5"></circle>
				<circle cx="70" cy="58" r="28" fill="none" stroke="#9be7ff" stroke-width="1.500"></circle>
				<path
					d="M70 22V94M34 58H106M44.500 32.500L95.500 83.500M95.500 32.500L44.500 83.500"
					stroke="#ffe9a8"
					stroke-width="3"
				></path>
			</g>
		</Show>
		<Show when={props.title === "jago"}>
			<path d="M330 104C372 104 398 84 402 50C386 66 372 72 350 78Z" fill="#1f6f5c"></path>
			<path d="M322 108C370 116 404 104 416 74C396 90 372 92 346 90Z" fill="#ffb03a"></path>
			<path d="M310 110C356 130 396 126 414 104C390 110 366 106 340 100Z" fill="#e8432c"></path>
		</Show>
		<Show when={props.title === "kebal"}>
			<path
				data-m="ring"
				d="M66 14L104 26V62C104 90 88 108 66 118C44 108 28 90 28 62V26Z"
				fill="none"
				stroke="#7ff0e6"
				stroke-width="3"
				style="transform-origin: 66px 66px; opacity: 0"
			></path>
		</Show>
	</>
)

/** What sits on the plate, under the flames. */
export const Crest = (props: { title: Title; edge: string }) => (
	<>
		<Show when={props.title === "rahwana"}>
			<path
				d="M162 46C164 42.85 168 41.95 170 37C172 41.95 176 42.85 178 46ZM180 46C182 42.15 186 41.05 188 35C190 41.05 194 42.15 196 46ZM198 46C200 41.1 204 39.7 206 32C208 39.7 212 41.1 214 46ZM216 46C218 40.05 222 38.35 224 29C226 38.35 230 40.05 232 46ZM234 46C236 39 240 37 242 26C244 37 248 39 250 46ZM252 46C254 39 258 37 260 26C262 37 266 39 268 46ZM270 46C272 40.05 276 38.35 278 29C280 38.35 284 40.05 286 46ZM288 46C290 41.1 294 39.7 296 32C298 39.7 302 41.1 304 46ZM306 46C308 42.15 312 41.05 314 35C316 41.05 320 42.15 322 46ZM324 46C326 42.85 330 41.95 332 37C334 41.95 338 42.85 340 46Z"
				fill={`url(#${props.edge})`}
				stroke="#5a1606"
				stroke-width="1"
			></path>
			<path d="M158 46H336" stroke="#ffc64d" stroke-width="3" stroke-linecap="round"></path>
		</Show>
		<Show when={props.title === "cakrawarti"}>
			<path
				data-m="orbit"
				d="M62 46H370V98L358 110H50V58Z"
				pathLength="100"
				fill="none"
				stroke="#ffffff"
				stroke-width="4"
				stroke-linecap="round"
				stroke-dasharray="14 86"
				stroke-dashoffset="30"
			></path>
		</Show>
	</>
)

/** What runs along the left and the bottom, over the flames. */
export const Trim = (props: { title: Title; edge: string }) => (
	<>
		<Show when={props.title === "tuyul"}>
			<path
				d="M56 62V100Q56 112 68 112H306"
				fill="none"
				stroke="#5a3d12"
				stroke-width="7"
				stroke-linecap="round"
			></path>
			<path
				d="M56 62V100Q56 112 68 112H306"
				fill="none"
				stroke="#f0c45c"
				stroke-width="4.500"
				stroke-linecap="round"
				stroke-dasharray="7 4"
			></path>
			{/* A frame that stays put: a finger that slides above the plate's edge is gone. */}
			<svg x="60" y="44" width="66" height="16" viewBox="60 44 66 16">
				<g data-m="grip">
					<Fingers />
				</g>
			</svg>
			<g fill="#ffd60a" stroke="#8a6500" stroke-width="2">
				<circle cx="322" cy="112" r="9"></circle>
				<circle cx="352" cy="113" r="9"></circle>
				<circle data-m="coin" cx="337" cy="104" r="11"></circle>
			</g>
			<path
				data-m="coin"
				d="M337 98V110M333 101H340M333 107H341"
				stroke="#8a6500"
				stroke-width="2"
				stroke-linecap="round"
			></path>
		</Show>
		<Show when={props.title === "buto"}>
			<path
				d="M60 48L68 64L58 78L72 92L104 98L138 92L176 103L220 96L262 105L306 99L352 110"
				fill="none"
				stroke="#120c08"
				stroke-width="7"
				stroke-linejoin="bevel"
			></path>
			<path
				data-m="glow"
				d="M60 48L68 64L58 78L72 92L104 98L138 92L176 103L220 96L262 105L306 99L352 110"
				fill="none"
				stroke="#ff8a2b"
				stroke-width="2.800"
				stroke-linejoin="bevel"
			></path>
			<path d="M68 64L86 60M138 92L146 82M220 96L230 88" stroke="#120c08" stroke-width="3"></path>
			<g data-m="chips" fill="#6b5c4a" stroke="#120c08" stroke-width="1.500">
				<path d="M318 114L332 110L336 122L324 126Z"></path>
				<path d="M346 116L357 113L360 123L349 127Z"></path>
				<path d="M298 116L306 113L308 121Z"></path>
			</g>
		</Show>
		<Show when={props.title === "rahwana"}>
			<path
				d="M37 46C28 56 47 64 38 75C29 86 48 93 39 104C34 113 41 122 45 144C52 124 56 114 51 104C44 93 62 86 53 75C45 64 60 56 53 46Z"
				fill="#c9ced8"
				stroke="#2a0a08"
				stroke-width="2"
			></path>
			<path
				d="M45 47C39 57 54 65 46 76C38 87 53 94 46 105C43 113 45 122 45 139C42 122 36 113 40 104C48 93 30 86 39 75C47 64 29 56 38 47Z"
				fill="#6f7688"
			></path>
			<path
				d="M22 44C34 36 56 36 70 45L62 51H30Z"
				fill="#ffc64d"
				stroke="#5a1606"
				stroke-width="2"
			></path>
			<path
				d="M38 38C36 26 28 20 34 8C44 2 56 6 56 14C50 20 54 28 52 38Z"
				fill="#8f2413"
				stroke="#ffc64d"
				stroke-width="2"
			></path>
			<circle cx="45" cy="18" r="4" fill="#ffd60a"></circle>
		</Show>
		<Show when={props.title === "jago"}>
			<g data-m="crow" style="transform-origin: 72px 74px">
				<path
					d="M50 32C46 20 56 16 60 23C60 10 74 9 75 20C82 11 94 17 88 30Z"
					fill="#ff3b2a"
					stroke="#4d1209"
					stroke-width="2"
				></path>
				<path
					d="M50 40C50 24 88 20 92 42C94 58 104 66 96 76L46 84C40 66 50 56 50 40Z"
					fill="#ffb03a"
					stroke="#4d1209"
					stroke-width="2"
				></path>
				<path
					d="M46 40L24 48L48 54Z"
					fill="#ffe08a"
					stroke="#4d1209"
					stroke-width="2"
					stroke-linejoin="round"
				></path>
				<path d="M46 55C40 64 44 74 52 70C56 66 54 58 52 54Z" fill="#ff3b2a"></path>
				<circle cx="63" cy="40" r="4.500" fill="#2a0800"></circle>
				<circle cx="61.500" cy="38.500" r="1.500" fill="#ffffff"></circle>
			</g>
			<path
				d="M44 78C40 96 48 112 66 118C62 108 66 98 74 90L88 82Z"
				fill="#e8432c"
				stroke="#4d1209"
				stroke-width="2"
			></path>
			<path d="M62 100C72 116 110 120 316 112C200 110 110 108 84 92Z" fill="#ffb03a"></path>
		</Show>
		<Show when={props.title === "pendekar"}>
			<path
				d="M40 18C30 82 78 132 396 112C168 118 76 92 40 18Z"
				fill="#eef5ff"
				stroke="#171c25"
				stroke-width="1.500"
			></path>
			<path d="M52 24C50 72 94 112 300 113C150 108 84 84 52 24Z" fill="#8ea6c4"></path>
			<path
				data-m="slash"
				d="M41 22C44 92 124 118 392 112"
				pathLength="100"
				fill="none"
				stroke="#ffffff"
				stroke-width="5"
				stroke-linecap="round"
				stroke-dasharray="22 200"
				stroke-dashoffset="22"
			></path>
		</Show>
		<Show when={props.title === "senopati"}>
			<g data-m="banner" style="transform-origin: 50px 26px">
				<path
					d="M50 14C68 6 82 22 100 14C112 9 122 14 132 12L118 25L134 38C118 42 108 34 96 40C80 46 68 34 50 42Z"
					fill="#d8321c"
					stroke="#331c06"
					stroke-width="2"
				></path>
				<path d="M56 28C70 22 82 34 98 27" fill="none" stroke="#ffd27a" stroke-width="3"></path>
			</g>
			<path d="M50 14V142" stroke="#331c06" stroke-width="8" stroke-linecap="round"></path>
			<path d="M50 14V142" stroke="#c98a3c" stroke-width="4.500" stroke-linecap="round"></path>
			<path d="M50 -10L59 8L50 18L41 8Z" fill="#fff0d0" stroke="#331c06" stroke-width="2"></path>
			<path
				d="M58 112L68 92L78 112ZM80 112L90 93L100 112ZM102 112L112 94L122 112ZM124 112L134 95.500L144 112ZM146 112L156 97L166 112ZM168 112L178 98.500L188 112ZM190 112L200 100L210 112ZM212 112L222 101.500L232 112ZM234 112L244 103L254 112ZM256 112L266 104L276 112ZM278 112L288 105.500L298 112ZM300 112L310 107L320 112Z"
				fill="#f0b35a"
				stroke="#331c06"
				stroke-width="1"
			></path>
		</Show>
		<Show when={props.title === "mahapatih"}>
			<circle cx="74" cy="54" r="15" fill="#3a1a66" stroke="#ffe9a8" stroke-width="3"></circle>
			<path d="M74 44L77 51L84 54L77 57L74 64L71 57L64 54L71 51Z" fill="#ffd76a"></path>
			<path
				d="M50 74V104Q50 114 62 114H350"
				fill="none"
				stroke="#ffd76a"
				stroke-width="4"
				stroke-linecap="round"
			></path>
			<path
				d="M84 114C84 100 104 100 102 110C101 115 94 114 95 109M130 114C130 102 149 102 147 111C146 115 140 114 141 110M176 114C176 104 193 104 191 111C190 115 185 114 186 110M222 114C222 105 237 105 235 111C234 115 230 114 231 110M268 114C268 107 281 107 279 112"
				fill="none"
				stroke="#ffd76a"
				stroke-width="2.500"
				stroke-linecap="round"
			></path>
		</Show>
		<Show when={props.title === "cakrawarti"}>
			<circle cx="70" cy="58" r="10" fill="#ffe9a8"></circle>
			<circle cx="70" cy="58" r="4.500" fill="#171238"></circle>
			<path
				d="M50 96Q52 116 74 117H372"
				fill="none"
				stroke={`url(#${props.edge})`}
				stroke-width="3"
				stroke-linecap="round"
			></path>
			<g fill="#ffffff">
				<path
					data-m="star1"
					d="M382 84L385 95L396 98L385 101L382 112L379 101L368 98L379 95Z"
					style="transform-box: fill-box; transform-origin: center"
				></path>
				<path
					data-m="star2"
					d="M352 108L354 115L361 117L354 119L352 126L350 119L343 117L350 115Z"
					style="transform-box: fill-box; transform-origin: center"
				></path>
				<path
					data-m="star3"
					d="M396 116L397.500 121L402 122.500L397.500 124L396 129L394.500 124L390 122.500L394.500 121Z"
					style="transform-box: fill-box; transform-origin: center"
				></path>
			</g>
		</Show>
		<Show when={props.title === "juru-kunci"}>
			<g fill="none" stroke="#0b1d31" stroke-width="7">
				<path d="M66 113H330" stroke-linecap="round"></path>
			</g>
			<path d="M72 113H330" fill="none" stroke="#5f8db4" stroke-width="3"></path>
			<path
				d="M112 113H330"
				fill="none"
				stroke="#c4def5"
				stroke-width="8"
				stroke-dasharray="9 13"
				stroke-linecap="round"
			></path>
			<path
				data-m="shackle"
				d="M46 58V38C46 10 90 10 90 38V58"
				fill="none"
				stroke="#dcecff"
				stroke-width="8"
			></path>
			<rect
				x="36"
				y="52"
				width="64"
				height="56"
				rx="10"
				fill="#ffc64d"
				stroke="#6b4300"
				stroke-width="2.500"
			></rect>
			<path d="M42 60H94" stroke="#fff0bd" stroke-width="3" stroke-linecap="round"></path>
			<path d="M68 70A7 7 0 0 1 72 83L74 97H62L64 83A7 7 0 0 1 68 70Z" fill="#0b1d31"></path>
		</Show>
		<Show when={props.title === "tiga-jurus"}>
			<g fill="none" stroke="#0d0d12" stroke-width="10" stroke-linecap="round">
				<path d="M34 26V92Q34 128 70 128H262"></path>
				<path d="M48 16V88Q48 117 78 117H320"></path>
				<path d="M62 28V84Q62 106 86 106H372"></path>
			</g>
			<g fill="none" stroke-width="6" stroke-linecap="round">
				<path
					data-m="j1"
					d="M34 26V92Q34 128 70 128H262"
					pathLength="100"
					stroke-dasharray="100 200"
					stroke="#ff5a36"
				></path>
				<path
					data-m="j2"
					d="M48 16V88Q48 117 78 117H320"
					pathLength="100"
					stroke-dasharray="100 200"
					stroke="#ffd60a"
				></path>
				<path
					data-m="j3"
					d="M62 28V84Q62 106 86 106H372"
					pathLength="100"
					stroke-dasharray="100 200"
					stroke="#6fb0ff"
				></path>
			</g>
		</Show>
		<Show when={props.title === "kebal"}>
			<path d="M66 114H332" stroke="#0b3a3f" stroke-width="12" stroke-linecap="round"></path>
			<path d="M84 114H332" stroke="#3fc4bb" stroke-width="7" stroke-dasharray="14 5"></path>
			<path
				d="M66 14L104 26V62C104 90 88 108 66 118C44 108 28 90 28 62V26Z"
				fill="#0f7f80"
				stroke="#c9fff8"
				stroke-width="4"
				stroke-linejoin="round"
			></path>
			<path d="M66 24V107C48 98 37 82 37 60V33Z" fill="#3fc4bb"></path>
			<path d="M66 40L72 58L90 64L72 70L66 90L60 70L42 64L60 58Z" fill="#ffffff"></path>
		</Show>
	</>
)
