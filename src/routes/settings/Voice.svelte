<script lang="ts">
	import FieldCheckbox from '#lib/components/FieldCheckbox.svelte';
	import FieldInput from '#lib/components/FieldInput.svelte';
	import FieldSelect from '#lib/components/FieldSelect.svelte';
	import Fieldset from '#lib/components/Fieldset.svelte';
	import P from '#lib/components/P.svelte';
	import { ConnectionType } from '#lib/connections.js';
	import { serversStore, settingsStore } from '#lib/localStorage.js';
	import { m } from '#lib/paraglide/messages.js';
	import { DEFAULT_VOICE_SETTINGS } from '#lib/settings.js';
	import {
		DEFAULT_STT_MODEL,
		DEFAULT_TTS_MODEL,
		DEFAULT_VOICE,
		VOICES
	} from '#lib/voice/speech.js';

	const stored = { ...DEFAULT_VOICE_SETTINGS, ...$settingsStore.voice };

	let serverId = $state(stored.serverId);
	let sttModel = $state(stored.sttModel);
	let ttsModel = $state(stored.ttsModel);
	let voiceName = $state(stored.voice);
	let design = $state(stored.design ?? '');
	let liveModel = $state(stored.liveModel);
	let autoSubmit = $state(stored.autoSubmit);
	let autoPlay = $state(stored.autoPlay);

	$effect(() => {
		settingsStore.update((settings) => ({
			...settings,
			voice: {
				serverId,
				sttModel,
				ttsModel,
				voice: voiceName,
				design,
				liveModel,
				autoSubmit,
				autoPlay
			}
		}));
	});

	const voiceServers = $derived(
		$serversStore.filter(
			(s) =>
				s.isEnabled &&
				(s.connectionType === ConnectionType.OpenAI ||
					s.connectionType === ConnectionType.OpenAICompatible)
		)
	);
</script>

<Fieldset>
	<P><strong>{m.voice()}</strong></P>

	{#if !voiceServers.length}
		<P>{m.voiceRequiresOpenAI()}</P>
	{:else}
		<FieldSelect
			name="voice-server"
			label={m.voiceServer()}
			value={serverId ?? voiceServers[0].id}
			allowSearch={false}
			onChange={(option) => (serverId = option.value)}
			options={voiceServers.map((s) => ({
				value: s.id,
				label: s.label || s.baseUrl
			}))}
		/>

		<div class="voice-models">
			<FieldInput
				name="stt-model"
				label={m.sttModel()}
				bind:value={sttModel}
				placeholder={DEFAULT_STT_MODEL}
			/>
			<FieldInput
				name="tts-model"
				label={m.ttsModel()}
				bind:value={ttsModel}
				placeholder={DEFAULT_TTS_MODEL}
			/>
			<FieldInput
				name="tts-voice"
				label={m.ttsVoice()}
				bind:value={voiceName}
				placeholder={DEFAULT_VOICE}
				list="tts-voice-options"
			/>
			<datalist id="tts-voice-options">
				{#each VOICES as v (v)}<option value={v}></option>{/each}
			</datalist>
			<FieldInput
				name="live-model"
				label={m.liveModel()}
				bind:value={liveModel}
				placeholder="gpt-4o-realtime-preview"
			/>
		</div>

		<div class="voice-design">
			<FieldInput
				name="voice-design"
				label={m.voiceDesign()}
				bind:value={design}
				placeholder={m.voiceDesignPlaceholder()}
			/>
			<p class="voice-design__hint">{m.voiceDesignHint()}</p>
		</div>

		<div class="voice-toggles">
			<FieldCheckbox label={m.autoSubmitTranscription()} bind:checked={autoSubmit} />
			<FieldCheckbox label={m.autoPlayResponses()} bind:checked={autoPlay} />
		</div>
	{/if}
</Fieldset>

<style lang="postcss">
	.voice-models {
		@apply grid gap-x-2 gap-y-0 md:grid-cols-2;
	}

	.voice-design__hint {
		@apply mt-1 text-xs text-muted;
	}

	.voice-toggles {
		@apply flex flex-col gap-2 md:flex-row;
	}
</style>
