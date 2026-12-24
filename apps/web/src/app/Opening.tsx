import type { ComputerLevel, Title } from "@damdaman/protocol"
import { createMemo, Show } from "solid-js"
import type { Scene, Stage } from "../match/opening"
import { CLASH_FROM } from "../match/opening"
import { m } from "../paraglide/messages.js"
import { ComputerFace } from "../titles/ComputerFace"
import { TitlePlate } from "../titles/TitlePlate"
import { initials } from "./lobby-messages"
import "./opening.css"

export type Side = {
	readonly name: string
	readonly seat: "A" | "B"
	readonly title?: Title | undefined
	/** Set for the computer, which has a face of its own. */
	readonly computer?: ComputerLevel | undefined
}

/** A test render has no `matchMedia`. */
const matches = (query: string) => "matchMedia" in window && window.matchMedia(query).matches

/** Who this side is. `missing` dims it while the match waits for it. */
const Person = (props: { side: Side; place: "them" | "you"; missing: boolean }) => {
	const large = matches("(min-width: 1040px) and (min-height: 600px)")
	return (
		<div class="opening-panel" data-place={props.place}>
			<div class="opening-fill" aria-hidden="true" />
			<div class="opening-side" data-missing={props.missing ? "true" : "false"}>
				<div class="opening-person">
					<div class="opening-face">
						<Show
							when={props.side.computer}
							fallback={
								<div class="opening-avatar" data-seat={props.side.seat} aria-hidden="true">
									{initials(props.side.name)}
								</div>
							}
						>
							{(level) => <ComputerFace level={level()} size={large ? 180 : 150} />}
						</Show>
					</div>
					<p class="opening-name">{props.side.name}</p>
				</div>
				<Show
					when={props.side.title}
					// Holds the plate's place, so both players stand at the same height.
					fallback={
						<div class="opening-plate-space" style={{ height: `${large ? 172 : 120}px` }} />
					}
				>
					{(title) => (
						<div class="opening-title">
							<TitlePlate title={title()} scale={large ? 1.15 : 0.8} once />
						</div>
					)}
				</Show>
			</div>
		</div>
	)
}

/** The scene over the match: two sides, two stones that meet, and the board loading under it. */
export const Opening = (props: {
	stage: Exclude<Stage, "done">
	kind: Scene["kind"]
	you: Side
	opponent: Side
	/** Who moves first and the rules. Null before the first snapshot. */
	info: { readonly first: string; readonly setup: string } | null
	/** Who the `waiting` stage waits for. */
	missing: "them" | "you"
	/** Null hides the countdown. */
	seconds: number | null
}) => {
	const waiting = () => props.stage === "waiting"
	// Titles that showed during a wait stay, and do not pop in a second time.
	const waited = createMemo((before?: boolean) => before === true || waiting())
	return (
		<div
			class="opening"
			data-stage={props.stage}
			data-kind={props.kind}
			data-waited={waited() ? "true" : undefined}
			style={{ "--from": `${CLASH_FROM[props.kind]}ms` }}
		>
			<Person side={props.opponent} place="them" missing={waiting() && props.missing === "them"} />
			<Person side={props.you} place="you" missing={waiting() && props.missing === "you"} />
			<div class="opening-middle" aria-hidden="true">
				<Show
					when={waiting()}
					fallback={
						<>
							<div class="opening-ring" />
							<div class="opening-stone" data-place="them" data-seat={props.opponent.seat} />
							<div class="opening-stone" data-place="you" data-seat={props.you.seat} />
							<svg class="opening-vs" width="240" height="160" viewBox="0 0 240 160">
								<text x="120" y="80" text-anchor="middle" dominant-baseline="central">
									VS
								</text>
							</svg>
						</>
					}
				>
					<div
						class="opening-mark"
						data-place="them"
						data-here={props.missing !== "them"}
						data-seat={props.opponent.seat}
					/>
					<div
						class="opening-mark"
						data-place="you"
						data-here={props.missing !== "you"}
						data-seat={props.you.seat}
					/>
				</Show>
			</div>
			<div class="opening-text" role="status">
				<Show
					when={waiting()}
					fallback={
						<span class="sr-only">
							{m.opening_versus({ you: props.you.name, opponent: props.opponent.name })}
						</span>
					}
				>
					<p class="opening-lead">
						{props.missing === "them"
							? m.start_waiting_them({ name: props.opponent.name })
							: m.start_waiting_you()}
					</p>
					<Show when={props.missing === "you"}>
						<p>{m.start_waiting_you_sub()}</p>
					</Show>
					<Show when={props.missing === "them" && props.seconds !== null}>
						<p>{m.start_seconds_left({ seconds: props.seconds ?? 0 })}</p>
					</Show>
				</Show>
			</div>
			<Show when={!waiting() && props.info}>
				{(info) => (
					<div class="opening-text opening-info">
						<p class="opening-lead">{info().first}</p>
						<p>{info().setup}</p>
					</div>
				)}
			</Show>
		</div>
	)
}
