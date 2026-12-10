import "./toggle.css"

/** An on/off switch: a checkbox you can focus, drawn as a track. */
export const Toggle = (props: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
	disabled?: boolean
}) => (
	<label class="toggle">
		{props.label}
		<input
			type="checkbox"
			role="switch"
			aria-checked={props.checked ? "true" : "false"}
			checked={props.checked}
			disabled={props.disabled ?? false}
			onChange={(event) => props.onChange(event.currentTarget.checked)}
		/>
		<span class="toggle-track" aria-hidden="true" />
	</label>
)
