<script lang="ts">
	import {
		formatTokens,
		getContextLimitSource,
		getContextUsage,
		shouldAutoCompact
	} from '#lib/compaction.js';
	import Button from '#lib/components/Button.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { Session } from '#lib/sessions.js';

	interface Props {
		session: Session;
		onCompact?: () => void;
		isCompacting?: boolean;
	}

	let { session, onCompact, isCompacting = false }: Props = $props();

	const usage = $derived(getContextUsage(session));
	const isOverThreshold = $derived(shouldAutoCompact(session));
	const isNearFull = $derived(usage.percent >= 95);
	const limitSource = $derived(getContextLimitSource(session));
	const percentLabel = $derived(`${Math.round(usage.percent)}%`);
	const numbersLabel = $derived(
		`${usage.measured ? '' : '~'}${formatTokens(usage.used)} / ${formatTokens(usage.limit)}`
	);

	const usageTitle = $derived(
		usage.measured ? m.contextUsage() : `${m.contextUsage()} — ${m.contextEstimatedTooltip()}`
	);

	let contextLength = $state<number | undefined>(undefined);
	let autoCompact = $state(false);
	let autoCompactInitialized = false;
	let initializedSessionId: string | undefined;

	// Re-initialize the per-chat overrides when another session is opened
	$effect(() => {
		if (initializedSessionId === session.id) return;
		initializedSessionId = session.id;
		contextLength = session.compaction?.contextLength;
		autoCompact = session.compaction?.autoCompact ?? false;
		autoCompactInitialized = false;
	});

	$effect(() => {
		if (contextLength) {
			if (session.compaction?.contextLength !== contextLength) {
				session.compaction = { ...session.compaction, contextLength };
			}
		} else if (session.compaction?.contextLength !== undefined) {
			delete session.compaction.contextLength;
		}
	});

	$effect(() => {
		if (!autoCompactInitialized) {
			autoCompactInitialized = true;
			return;
		}
		if (session.compaction?.autoCompact !== autoCompact) {
			session.compaction = { ...session.compaction, autoCompact };
		}
	});
</script>

<div
	class="context-usage"
	class:context-usage--warn={isOverThreshold && !isNearFull}
	class:context-usage--danger={isNearFull}
	data-testid="context-usage"
>
	<div class="context-usage__meter" title={usageTitle}>
		<span class="context-usage__title">{m.contextUsage()}</span>
		<div class="context-usage__bar">
			<div
				class="context-usage__fill"
				style:width="{Math.min(100, Math.max(2, usage.percent))}%"
			></div>
		</div>
		<span class="context-usage__numbers">{numbersLabel}</span>
		<span class="context-usage__percent">{percentLabel}</span>
		<span
			class="context-usage__source"
			title={limitSource === 'default' ? m.compactionDefaultContextLength() : m.contextLength()}
		>
			{limitSource === 'fixed'
				? m.contextFixed()
				: limitSource === 'api'
					? m.contextApi()
					: m.contextDefault()}
		</span>
	</div>

	<div class="context-usage__actions">
		<input
			class="context-usage__input"
			type="number"
			min={512}
			step={1}
			title={m.contextLength()}
			placeholder={String(usage.limit)}
			bind:value={contextLength}
		/>
		<label class="context-usage__toggle" title={m.compactionAutoCompact()}>
			<input type="checkbox" bind:checked={autoCompact} />
			{m.compactionAutoCompact()}
		</label>
		{#if onCompact}
			<Button
				variant="outline"
				onclick={onCompact}
				isLoading={isCompacting}
				disabled={isCompacting}
			>
				{isCompacting ? m.compacting() : m.compactionCompactNow()}
			</Button>
		{/if}
	</div>
</div>

<style lang="postcss">
	.context-usage {
		@apply flex flex-col items-stretch gap-2 rounded-md bg-shade-2 px-3 py-2;
		@apply sm:flex-row sm:items-center sm:justify-between sm:gap-x-4;
	}

	.context-usage__meter {
		@apply flex min-w-0 flex-grow items-center gap-2;
	}

	.context-usage__title {
		@apply hidden whitespace-nowrap text-xs font-bold sm:inline;
	}

	.context-usage__bar {
		@apply h-1.5 min-w-12 flex-grow overflow-hidden rounded-full bg-shade-3;
		@apply sm:max-w-48;
	}

	.context-usage__fill {
		@apply h-full rounded-full bg-accent transition-[width] duration-300;
	}

	.context-usage--warn .context-usage__fill {
		@apply bg-warning;
	}

	.context-usage--danger .context-usage__fill {
		@apply bg-negative;
	}

	.context-usage__numbers {
		@apply whitespace-nowrap text-xs tabular-nums text-muted;
	}

	.context-usage__percent {
		@apply whitespace-nowrap text-xs font-bold tabular-nums;
	}

	.context-usage__source {
		@apply whitespace-nowrap rounded border border-shade-4 px-1.5 py-0.5 text-[10px] uppercase text-muted;
	}

	.context-usage__actions {
		@apply flex flex-wrap items-center gap-2;
	}

	.context-usage__input {
		@apply w-20 rounded-md border border-shade-4 px-2 py-1 text-xs tabular-nums;
		@apply hover:border-shade-6 focus:border-accent focus:outline-none;
		@apply sm:w-24;
	}

	.context-usage__toggle {
		@apply flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs;
	}
</style>
