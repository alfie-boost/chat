<script lang="ts">
	import { LoaderCircle, PhoneOff } from '@lucide/svelte';
	import { onMount } from 'svelte';

	import Button from '#lib/components/Button.svelte';
	import { ConnectionType } from '#lib/connections.js';
	import { serversStore, settingsStore } from '#lib/localStorage.js';
	import { m } from '#lib/paraglide/messages.js';
	import { LiveVoiceSession, type LiveVoiceStatus } from '#lib/voice/live.js';
	import { DEFAULT_VOICE, getVoiceServer } from '#lib/voice/speech.js';

	interface Props {
		instructions?: string;
		onClose: () => void;
	}

	let { instructions, onClose }: Props = $props();

	let status = $state<LiveVoiceStatus>('connecting');
	let statusError = $state('');
	let transcript = $state<{ role: 'user' | 'assistant'; text: string }[]>([]);
	let transcriptWindow: HTMLDivElement | undefined = $state();

	let liveSession = $state<LiveVoiceSession | undefined>();

	const server = $derived(
		$serversStore.find((s) => s.id === ($settingsStore.voice?.serverId ?? getVoiceServer()?.id))
	);
	const isOpenAI = $derived(server?.connectionType === ConnectionType.OpenAI && server.isEnabled);

	onMount(() => {
		if (!isOpenAI || !server) {
			status = 'error';
			statusError = m.liveModeRequiresOpenAI();
			return;
		}

		liveSession = new LiveVoiceSession({
			onStatus: (newStatus, error) => {
				status = newStatus;
				statusError = error ?? '';
			},
			onUserTranscript: (text) => {
				transcript = [...transcript, { role: 'user', text }];
				scrollToBottom();
			},
			onAssistantTranscript: (text) => {
				const last = transcript.at(-1);
				if (last?.role === 'assistant') {
					transcript = [...transcript.slice(0, -1), { role: 'assistant', text: last.text + text }];
				} else {
					transcript = [...transcript, { role: 'assistant', text }];
				}
				scrollToBottom();
			}
		});

		const { liveModel, voice } = $settingsStore.voice ?? {};
		liveSession.connect({
			baseUrl: server.baseUrl,
			apiKey: server.apiKey ?? '',
			model: liveModel || 'gpt-4o-realtime-preview',
			voice: voice || DEFAULT_VOICE,
			instructions
		});

		return () => liveSession?.disconnect();
	});

	function scrollToBottom() {
		requestAnimationFrame(() => {
			if (transcriptWindow) transcriptWindow.scrollTop = transcriptWindow.scrollHeight;
		});
	}

	function handleEnd() {
		liveSession?.disconnect();
		onClose();
	}
</script>

<div class="live-voice">
	<div class="live-voice__panel">
		<header class="live-voice__header">
			<p class="live-voice__title">{m.liveMode()}</p>
			{#if status === 'connecting'}
				<p class="live-voice__status">
					<LoaderCircle class="base-icon animate-spin" />
					{m.liveModeConnecting()}
				</p>
			{:else if status === 'listening'}
				<p class="live-voice__status">{m.liveModeListening()}</p>
			{:else if status === 'assistant-speaking'}
				<p class="live-voice__status">{m.liveModeAssistantSpeaking()}</p>
			{:else if status === 'error'}
				<p class="live-voice__status">{statusError || m.genericError()}</p>
			{/if}
		</header>

		<div class="live-voice__transcript" bind:this={transcriptWindow}>
			{#if !transcript.length && status !== 'error'}
				<p class="live-voice__empty">{m.liveModeEmptyTranscript()}</p>
			{/if}
			{#each transcript as entry, i (i)}
				<p class="live-voice__entry live-voice__entry--{entry.role}">
					<span class="live-voice__entry-role"
						>{entry.role === 'user' ? m.you() : m.assistant()}</span
					>
					{entry.text}
				</p>
			{/each}
		</div>

		<footer class="live-voice__footer">
			<Button variant="outline" onclick={handleEnd} disabled={!liveSession?.isActive}>
				<PhoneOff class="base-icon" />
				{m.liveModeEnd()}
			</Button>
		</footer>
	</div>
</div>

<style lang="postcss">
	.live-voice {
		@apply fixed inset-0 z-50 flex items-center justify-center bg-shade-3/80 p-4;
	}

	.live-voice__panel {
		@apply flex h-[80dvh] w-full max-w-[80ch] flex-col gap-y-2 rounded-md border border-shade-4 bg-shade-1 p-4;
	}

	.live-voice__header {
		@apply flex items-center justify-between gap-2;
	}

	.live-voice__title {
		@apply font-bold;
	}

	.live-voice__status {
		@apply flex items-center gap-2 text-xs text-muted;
	}

	.live-voice__transcript {
		@apply overflow-scrollbar flex-grow overflow-y-auto rounded bg-shade-2 p-3;
	}

	.live-voice__empty {
		@apply text-xs text-muted;
	}

	.live-voice__entry {
		@apply mb-2 text-sm;
	}

	.live-voice__entry-role {
		@apply mr-2 text-xs font-bold uppercase text-muted;
	}

	.live-voice__footer {
		@apply flex justify-center;
	}
</style>
