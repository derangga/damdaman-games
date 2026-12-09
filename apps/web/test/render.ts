import { RegistryContext } from "@effect/atom-solid"
import { Dynamic } from "@solidjs/web"
import type { AtomRegistry } from "effect/reactivity"
import { createComponent } from "solid-js"
import type { Component, Element } from "solid-js"

/**
 * A component and its props, not run yet. Solid runs a component once, when it renders, so a test builds a view and
 * `renderToString` runs it inside whatever wraps it, such as a registry.
 */
export type View = () => Element

/** Builds a view the way `createElement` built an element: a component or a tag, its props, then its children. */
export const h =
	<P extends object>(
		type: Component<P> | "div",
		props?: P | null,
		...children: Array<View | ReadonlyArray<View>>
	): View =>
	() => {
		const views = children.flat()
		const all = {
			...props,
			...(views.length > 0 && {
				get children() {
					return views.length === 1 ? views[0]?.() : views.map((view) => view())
				},
			}),
		}
		// A test props object is a fixture, so its type is the component's own.
		return type === "div"
			? createComponent(Dynamic, { component: "div", ...all })
			: createComponent(type, all as P)
	}

/** Renders `view` with `registry` as the atom registry, as `RegistryProvider` does in the app. */
export const within =
	(registry: AtomRegistry.AtomRegistry, view: View): View =>
	() =>
		createComponent(RegistryContext, {
			value: registry,
			get children() {
				return view()
			},
		})
