<script lang="ts">
	import EmptyMessage from '#lib/components/EmptyMessage.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		saveSession,
		type CompactionState,
		type Editor,
		type Message,
		type Session
	} from '#lib/sessions.js';

	import Article from './Article.svelte';

	interface Props {
		session: Session;
		editor: Editor;
		handleRetry: (index: number) => void;
	}

	let { session = $bindable(), editor = $bindable(), handleRetry }: Props = $props();

	interface DisplayEntry {
		key: string;
		message: Message;
		retryIndex?: number;
		isOutOfContext?: boolean;
	}

	function toSummaryMessage(state: CompactionState): Message {
		return {
			role: 'system',
			content: state.summary,
			metadata: {
				createdAt: state.createdAt,
				isCompaction: true,
				compactedMessages: state.compactedMessages
			}
		};
	}

	// The compaction summary is rendered in place, right after the last message
	// it covers. The canonical history stays fully visible; messages before the
	// boundary are only dimmed, while the model is sent the summary + tail.
	const displayEntries = $derived.by(() => {
		const state = session.compactionState;
		const boundary = state && state.summary ? state.boundaryIndex : 0;
		const entries: DisplayEntry[] = [];
		session.messages.forEach((message, i) => {
			if (i === boundary && boundary > 0) {
				entries.push({ key: 'compaction', message: toSummaryMessage(state!) });
			}
			entries.push({
				key: String(i),
				message,
				retryIndex: ['assistant', 'system'].includes(message.role) ? i : undefined,
				isOutOfContext: i < boundary
			});
		});
		if (boundary > 0 && boundary >= session.messages.length) {
			entries.push({ key: 'compaction', message: toSummaryMessage(state!) });
		}
		return entries;
	});

	function handleEditMessage(message: Message) {
		editor.messageIndexToEdit = session.messages.findIndex((m) => m === message);
		editor.isCodeEditor = true;
		editor.prompt = message.content;
		editor.attachments = (message.images || []).map((img, idx) => ({
			type: 'image',
			id: `${idx}-${img.filename}`,
			name: img.filename,
			dataUrl: `data:image/png;base64,${img.data}`
		}));
		editor.promptTextarea?.focus();
	}

	function handleDeleteAttachment(message: Message) {
		session.messages = session.messages.filter((m) => m !== message);
		saveSession(session);
	}

	function handleRestoreFullHistory() {
		session.compactionState = undefined;
		saveSession(session);
	}
</script>

{#if editor.isNewSession}
	<EmptyMessage>{m.writePromptToStart()}</EmptyMessage>
{/if}

{#each displayEntries as entry (session.id + entry.key)}
	{#key entry.message.role}
		<Article
			message={entry.message}
			retryIndex={entry.retryIndex}
			isOutOfContext={entry.isOutOfContext}
			{handleRetry}
			handleRestore={entry.key === 'compaction' ? handleRestoreFullHistory : undefined}
			handleEditMessage={() => handleEditMessage(entry.message)}
			handleDeleteAttachment={() => handleDeleteAttachment(entry.message)}
		/>
	{/key}
{/each}

{#if editor.isCompletionInProgress}
	<Article
		message={{
			role: 'assistant',
			content: editor.completion || '...',
			reasoning: editor.reasoning
		}}
		isStreamingArticle={true}
		currentRawReasoning={editor.reasoning}
		currentRawCompletion={editor.completion}
	/>
{/if}
