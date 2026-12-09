<script lang="ts">
	import { formatTokens, getContextUsage, shouldAutoCompact } from '#lib/compaction.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { Session } from '#lib/sessions.js';

	interface Props {
		session: Session;
	}

	let { session }: Props = $props();

	const usage = $derived(getContextUsage(session));
	const isOverThreshold = $derived(shouldAutoCompact(session));

	const barTitle = $derived(
		`${m.contextUsage()}: ${formatTokens(usage.used)} / ${formatTokens(usage.limit)} (${Math.round(
			usage.percent
		)}%)${usage.measured ? '' : ` · ~`}`
	);
</script>

<div
	class="context-usage"
	class:context-usage--warn={isOverThreshold}
	title={barTitle}
	data-testid="context-usage"
>
	<div class="context-usage__bar">
		<div
			class="context-usage__fill"
			style:width="{Math.min(100, Math.max(2, usage.percent))}%"
		></div>
	</div>
	<span class="context-usage__label">{formatTokens(usage.used)} / {formatTokens(usage.limit)}</span>
</div>

<style lang="postcss">
	.context-usage {
		@apply mx-4 flex items-center gap-2;
	}

	.context-usage__bar {
		@apply h-1 flex-grow overflow-hidden rounded-full bg-shade-3;
	}

	.context-usage__fill {
		@apply h-full rounded-full bg-accent transition-[width] duration-300;
	}

	.context-usage--warn .context-usage__fill {
		@apply bg-warning;
	}

	.context-usage__label {
		@apply whitespace-nowrap text-xs text-muted;
	}
</style>
