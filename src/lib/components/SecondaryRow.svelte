<script lang="ts">
	import { ExternalLink } from 'lucide-svelte';
	import { releaseUrl } from '#lib/discogs-links.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { MatchStatus } from '#lib/match.js';
	import type { ReleaseSummary } from '#lib/types.js';
	import ReleaseRow from './ReleaseRow.svelte';

	let {
		release,
		badge,
		onselect,
		testid,
		coverMark = false
	}: { release: ReleaseSummary; badge?: MatchStatus; onselect: () => void; testid?: string; coverMark?: boolean } = $props();
</script>

<!-- The row is a button; the Discogs link is its sibling, never nested inside it. -->
<li data-testid={testid} data-release-id={release.id} class="flex items-stretch">
	<button
		type="button"
		onclick={onselect}
		class="block w-full min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
	>
		<ReleaseRow {release} {badge} {coverMark} discogsLink={false} />
	</button>
	<a
		href={releaseUrl(release.id)}
		target="_blank"
		rel="noopener"
		aria-label={m.view_on_discogs()}
		title={m.view_on_discogs()}
		class="inline-flex min-h-11 w-11 shrink-0 items-center justify-center border-b border-line text-muted hover:text-ink"
	>
		<ExternalLink size={18} aria-hidden="true" />
	</a>
</li>
