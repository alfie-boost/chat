<script lang="ts">
	import { Square, Volume2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	import Button from '#lib/components/Button.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { speak, stopSpeaking } from '#lib/voice/speech.js';

	interface Props {
		text: string;
	}

	let { text }: Props = $props();

	let isPlaying = $state(false);
	let isLoading = $state(false);

	async function handleClick() {
		if (isPlaying) {
			stopSpeaking();
			isPlaying = false;
			return;
		}

		isLoading = true;
		try {
			await speak(text, () => (isPlaying = false));
			isPlaying = true;
		} catch (error) {
			const typedError = error instanceof Error ? error : new Error(String(error));
			toast.error(m.genericError(), { description: typedError.message });
		} finally {
			isLoading = false;
		}
	}
</script>

<Button
	title={isPlaying ? m.stopSpeaking() : m.speak()}
	variant="icon"
	onclick={handleClick}
	{isLoading}
	isActive={isPlaying}
>
	{#if isPlaying}
		<Square class="base-icon" />
	{:else}
		<Volume2 class="base-icon" />
	{/if}
</Button>
