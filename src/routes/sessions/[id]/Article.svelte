<script lang="ts">
	import {
		Archive,
		Brain,
		ChevronDown,
		ChevronUp,
		History,
		Pencil,
		RefreshCw,
		Trash2
	} from '@lucide/svelte';
	import { quadInOut } from 'svelte/easing';
	import { slide } from 'svelte/transition';

	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import ButtonCopy from '#lib/components/ButtonCopy.svelte';
	import { generateNewUrl } from '#lib/components/ButtonNew.js';
	import ButtonSpeak from '#lib/components/ButtonSpeak.svelte';
	import Markdown from '#lib/components/Markdown.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { type Message } from '#lib/sessions.js';
	import { Sitemap } from '#lib/sitemap.js';
	import { formatDuration, formatTimestampToNow } from '#lib/utils.js';

	import AttachmentImage from './AttachmentImage.svelte';

	let {
		message,
		retryIndex = undefined,
		isOutOfContext = false,
		handleRetry = undefined,
		handleRestore = undefined,
		handleEditMessage = undefined,
		handleDeleteAttachment = undefined,
		isStreamingArticle = false,
		currentRawReasoning,
		currentRawCompletion
	}: {
		message: Message;
		retryIndex?: number;
		isOutOfContext?: boolean;
		handleRetry?: (index: number) => void;
		handleRestore?: () => void;
		handleEditMessage?: (message: Message) => void;
		handleDeleteAttachment?: (message: Message) => void;
		isStreamingArticle?: boolean;
		currentRawReasoning?: string;
		currentRawCompletion?: string;
	} = $props();

	const isKnowledgeAttachment = $derived(message.knowledge?.name !== undefined);
	const isUserRole = $derived(message.role === 'user' && !isKnowledgeAttachment);
	const isAssistantRole = $derived(message.role === 'assistant' && !isKnowledgeAttachment);

	const metadataSubtitles = $derived.by(() => {
		const subtitles: string[] = [];
		const metadata = message.metadata;
		if (!metadata) return subtitles;

		if (metadata.createdAt) subtitles.push(formatTimestampToNow(metadata.createdAt));
		if (metadata.duration) subtitles.push(formatDuration(metadata.duration));

		const { promptTokens, completionTokens } = metadata.tokens ?? {};
		if (promptTokens || completionTokens) {
			subtitles.push(`↑${promptTokens ?? '–'} ↓${completionTokens ?? '–'}`);
		}
		return subtitles;
	});
	let isReasoningVisible = $state(false);
	let userHasInteractedWithToggle = $state(false);
	let isCompactionSummaryVisible = $state(false);

	function toggleReasoningVisibility() {
		isReasoningVisible = !isReasoningVisible;
		userHasInteractedWithToggle = true;
	}

	$effect(() => {
		if (isStreamingArticle && !userHasInteractedWithToggle) {
			const hasReasoning = currentRawReasoning && currentRawReasoning.trim() !== '';
			const hasCompletion = currentRawCompletion && currentRawCompletion.trim() !== '';

			if (hasReasoning && !hasCompletion) {
				isReasoningVisible = true;
			} else if (hasCompletion) {
				isReasoningVisible = false;
			}
		}
	});

	// Reset user interaction state if this component instance is reused for a non-streaming to streaming transition
	// or if the message fundamentally changes, indicating a new context.
	$effect(() => {
		if (!isStreamingArticle) {
			userHasInteractedWithToggle = false;
			// Also ensure reasoning is collapsed for non-streaming articles by default unless it already has content
			if (!message.reasoning || message.reasoning.trim() === '') {
				isReasoningVisible = false;
			}
		}
	});
</script>

{#if isKnowledgeAttachment}
	<article class="attachment">
		<div class="attachment__content">
			<div class="attachment__icon">
				<Brain class="base-icon" />
			</div>
			<div class="attachment__name">
				<Button variant="link" href={generateNewUrl(Sitemap.KNOWLEDGE, message.knowledge?.id)}>
					{message.knowledge?.name}
				</Button>
			</div>
		</div>
		<div class="attachment__interactive">
			<Button
				variant="icon"
				onclick={() => handleDeleteAttachment && handleDeleteAttachment(message)}
			>
				<Trash2 class="base-icon" />
			</Button>
		</div>
	</article>
{:else if message.metadata?.isCompaction}
	<article class="compaction" data-testid="compaction-summary">
		<div class="compaction__header">
			<button
				class="compaction__toggle"
				onclick={() => (isCompactionSummaryVisible = !isCompactionSummaryVisible)}
			>
				<Archive class="base-icon" />
				<span>{m.compactionSummaryMarker({ count: message.metadata?.compactedMessages ?? 0 })}</span
				>
				{#if isCompactionSummaryVisible}
					<ChevronUp class="base-icon" />
				{:else}
					<ChevronDown class="base-icon" />
				{/if}
			</button>
			{#if handleRestore}
				<Button
					title={m.compactionRestore()}
					variant="icon"
					onclick={() => handleRestore && handleRestore()}
				>
					<History class="base-icon" />
				</Button>
			{/if}
		</div>
		{#if isCompactionSummaryVisible && message.content}
			<div class="compaction__content" transition:slide={{ easing: quadInOut, duration: 200 }}>
				<Markdown markdown={message.content} />
			</div>
		{/if}
	</article>
{:else}
	<article class="article article--{message.role}" class:article--out-of-context={isOutOfContext}>
		<nav class="article__nav">
			<div data-testid="session-role" class="article__role">
				<Badge>
					{#if isUserRole}
						{m.you()}
					{:else if message.role === 'assistant'}
						{m.assistant()}
					{:else}
						{m.system()}
					{/if}
				</Badge>
			</div>
			<div class="article__interactive">
				{#if retryIndex}
					<Button
						title={m.retry()}
						variant="icon"
						id="retry-index-{retryIndex}"
						onclick={() => handleRetry && handleRetry(retryIndex)}
					>
						<RefreshCw class="base-icon" />
					</Button>
				{/if}
				{#if isUserRole}
					<Button
						title={m.edit()}
						variant="icon"
						onclick={() => handleEditMessage && handleEditMessage(message)}
					>
						<Pencil class="base-icon" />
					</Button>
				{/if}
				{#if isAssistantRole && message.content}
					<ButtonSpeak text={message.content} />
				{/if}
				<ButtonCopy content={message.content} />
			</div>
		</nav>

		{#if message.reasoning}
			<div class="reasoning" transition:slide={{ easing: quadInOut, duration: 200 }}>
				<button class="reasoning__button" onclick={toggleReasoningVisibility}>
					{m.reasoning()}
					{#if isReasoningVisible}
						<ChevronUp class="base-icon" />
					{:else}
						<ChevronDown class="base-icon" />
					{/if}
				</button>
				{#if isReasoningVisible}
					<article
						class="article article--reasoning"
						transition:slide={{ easing: quadInOut, duration: 200 }}
					>
						<Markdown markdown={message.reasoning} />
					</article>
				{/if}
			</div>
		{/if}
		{#if message.content}
			<Markdown markdown={message.content} />
		{/if}
		{#if message.images && message.images.length}
			<div class="article__images">
				{#each message.images as img, i (i)}
					<AttachmentImage dataUrl={`data:image/png;base64,${img.data}`} name={img.filename} />
				{/each}
			</div>
		{/if}
		{#if metadataSubtitles.length}
			<p class="article__metadata" data-testid="message-metadata">
				{metadataSubtitles.join(' • ')}
			</p>
		{/if}
	</article>
{/if}

<style lang="postcss">
	.compaction {
		@apply mx-auto mb-2 w-full max-w-[80ch] rounded-md border border-dashed border-shade-5 bg-shade-2 p-3;
		@apply md:mb-4 lg:p-4;
		@apply last:mb-0;
	}

	.compaction__header {
		@apply flex w-full items-center justify-between gap-2;
	}

	.compaction__toggle {
		@apply flex w-full cursor-pointer items-center gap-2 text-left text-xs font-bold text-muted;
		@apply hover:text-active;
	}

	.compaction__content {
		@apply mt-2 rounded bg-shade-1 p-3 text-sm;
	}

	.article {
		@apply mx-auto mb-2 flex w-full max-w-[80ch] flex-col gap-y-2 rounded-md border border-shade-3 p-3;
		@apply md:mb-4 md:gap-y-4 md:p-4;
		@apply lg:mb-6 lg:p-6;
		@apply last:mb-0;
	}

	.article--assistant {
		@apply border-transparent bg-shade-0;
	}

	/* Messages covered by a compaction summary: kept visible for reference but
	no longer part of what gets sent to the model */
	.article--out-of-context {
		@apply opacity-40 transition-opacity duration-300;
	}

	.article--reasoning {
		@apply max-w-full border-b-0 border-l-0 border-r-0;
	}

	.article__interactive,
	.attachment__interactive {
		@apply -mr-2 opacity-100;
		@apply md:-mr-3;

		@media (hover: hover) {
			/* The interactive elements should be visible by default on mobile
			and hidden by default on desktop. */
			@apply opacity-0;
		}
	}

	.article:hover .article__interactive,
	.attachment:hover .attachment__interactive {
		@apply opacity-100;
	}

	.article__nav {
		@apply flex items-center justify-between text-muted;
		@apply -mt-1; /* Visually reduce the spacing between the top of the article and the nav */
	}

	.article__role {
		@apply text-center text-xs font-bold uppercase leading-7;
	}

	.attachment {
		@apply mx-auto mb-2 flex w-full max-w-[80ch] gap-2 rounded-md border border-shade-3;
		@apply flex items-center justify-between px-3 py-1;
		@apply md:px-4;
		@apply lg:px-6;
	}

	.attachment__icon {
		@apply text-muted;
	}

	.attachment__name {
		@apply text-sm;
	}

	.attachment__content {
		@apply flex items-center gap-2;
	}

	.reasoning {
		@apply rounded bg-shade-1 text-xs;
	}

	.reasoning__button {
		@apply flex w-full items-center justify-between gap-2 p-2;
	}

	.article__images {
		@apply mt-2 flex flex-wrap gap-1;
	}

	.article__metadata {
		@apply truncate whitespace-nowrap text-xs text-muted;
	}
</style>
