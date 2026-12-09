import { dateLabel } from "../history/format"
import { m } from "../paraglide/messages.js"
import "./privacy.css"

/** Where players write to ask for a copy or a fix, or when they can no longer sign in to delete the account. A constant, not a message: both languages show it as it is. */
export const CONTACT_EMAIL = "contact@rangga.site"

/** When the text below last changed. Bump it with the text: the page shows it. */
export const LAST_UPDATED = Date.UTC(2026, 11, 9)

type Section = {
	id: string
	title: () => string
	intro?: () => string
	items?: ReadonlyArray<() => string>
	/** Paragraphs after the list. */
	after?: ReadonlyArray<() => string>
	/** The other companies' own policies, as links after `after`. */
	links?: ReadonlyArray<{ href: string; label: () => string }>
	mail?: boolean
}

/** What the page says, in the order it says it. Each text is a message, called when the page draws. */
const SECTIONS: ReadonlyArray<Section> = [
	{
		id: "collect",
		title: m.privacy_collect_title,
		intro: m.privacy_collect_intro,
		items: [
			m.privacy_collect_email,
			m.privacy_collect_name,
			m.privacy_collect_username,
			m.privacy_collect_picture,
			m.privacy_collect_session,
			m.privacy_collect_history,
			m.privacy_collect_queue,
		],
		after: [m.privacy_collect_outro],
	},
	{
		id: "see",
		title: m.privacy_see_title,
		items: [m.privacy_see_players, m.privacy_see_picture, m.privacy_see_email, m.privacy_see_sold],
	},
	{
		id: "where",
		title: m.privacy_where_title,
		intro: m.privacy_where_intro,
		items: [m.privacy_where_server, m.privacy_where_provider, m.privacy_where_none],
		after: [m.privacy_where_read],
		links: [
			{ href: "https://policies.google.com/privacy", label: m.privacy_link_google },
			{
				href: "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement",
				label: m.privacy_link_github,
			},
		],
	},
	{
		id: "device",
		title: m.privacy_device_title,
		intro: m.privacy_device_intro,
		items: [
			m.privacy_device_cookie,
			m.privacy_device_settings,
			m.privacy_device_language,
			m.privacy_device_invite,
			m.privacy_device_files,
		],
		after: [m.privacy_device_outro],
	},
	{
		id: "keep",
		title: m.privacy_keep_title,
		items: [
			m.privacy_keep_account,
			m.privacy_keep_session,
			m.privacy_keep_room,
			m.privacy_keep_invite,
			m.privacy_keep_logs,
			m.privacy_keep_backups,
		],
	},
	{
		id: "delete",
		title: m.privacy_delete_title,
		intro: m.privacy_delete_intro,
		items: [m.privacy_delete_data, m.privacy_delete_opponents, m.privacy_delete_undo],
		after: [m.privacy_delete_not_reach, m.privacy_delete_in_match],
	},
	{
		id: "rights",
		title: m.privacy_rights_title,
		intro: m.privacy_rights_intro,
		items: [m.privacy_rights_copy, m.privacy_rights_fix, m.privacy_rights_locked],
		after: [m.privacy_rights_how, m.privacy_rights_revoke],
		mail: true,
	},
]

/** What the game keeps about a player, in plain words. Public: it needs no session. */
export const PrivacyPage = () => (
	<article className="privacy">
		<h1>{m.title_privacy()}</h1>
		<p className="privacy-updated">{m.privacy_updated({ date: dateLabel(LAST_UPDATED) })}</p>
		<p>{m.privacy_intro()}</p>
		{SECTIONS.map((section) => (
			<section key={section.id} aria-labelledby={`privacy-${section.id}`}>
				<h2 id={`privacy-${section.id}`}>{section.title()}</h2>
				{section.intro && <p>{section.intro()}</p>}
				{section.items && (
					<ul>
						{section.items.map((item, index) => (
							<li key={index}>{item()}</li>
						))}
					</ul>
				)}
				{section.after?.map((paragraph, index) => (
					<p key={index}>{paragraph()}</p>
				))}
				{section.links && (
					<ul>
						{section.links.map(({ href, label }) => (
							<li key={href}>
								<a href={href} target="_blank" rel="noreferrer">
									{label()}
								</a>
							</li>
						))}
					</ul>
				)}
				{section.mail && (
					<p>
						{m.privacy_rights_mail()} <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
					</p>
				)}
			</section>
		))}
	</article>
)
