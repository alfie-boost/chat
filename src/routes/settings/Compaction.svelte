<script lang="ts">
	import FieldCheckbox from '#lib/components/FieldCheckbox.svelte';
	import FieldInput from '#lib/components/FieldInput.svelte';
	import FieldSelect from '#lib/components/FieldSelect.svelte';
	import Fieldset from '#lib/components/Fieldset.svelte';
	import FieldTextEditor from '#lib/components/FieldTextEditor.svelte';
	import P from '#lib/components/P.svelte';
	import { settingsStore } from '#lib/localStorage.js';
	import { m } from '#lib/paraglide/messages.js';
	import { DEFAULT_SETTINGS, type CompactionTrigger } from '#lib/settings.js';

	const stored = { ...DEFAULT_SETTINGS.compaction, ...$settingsStore.compaction };

	let autoCompact = $state(stored.autoCompact);
	let trigger = $state<CompactionTrigger>(stored.trigger);
	let percent = $state(stored.percent);
	let maxTokens = $state(stored.maxTokens);
	let keepRecentMessages = $state(stored.keepRecentMessages);
	let defaultContextLength = $state(stored.defaultContextLength);
	let prompt = $state(stored.prompt);

	$effect(() => {
		settingsStore.update((settings) => ({
			...settings,
			compaction: {
				autoCompact,
				trigger,
				percent,
				maxTokens,
				keepRecentMessages,
				defaultContextLength,
				prompt
			}
		}));
	});
</script>

<Fieldset>
	<P><strong>{m.compaction()}</strong></P>

	<P>{m.compactionDescription()}</P>

	<FieldCheckbox label={m.compactionAutoCompact()} bind:checked={autoCompact} />

	<div class="compaction-options">
		<FieldSelect
			name="compaction-trigger"
			label={m.compactionTrigger()}
			value={trigger}
			allowSearch={false}
			onChange={(option) => (trigger = option.value as CompactionTrigger)}
			options={[
				{ value: 'percent', label: m.compactionTriggerPercent() },
				{ value: 'tokens', label: m.compactionTriggerTokens() }
			]}
		/>

		{#if trigger === 'percent'}
			<FieldInput
				name="compaction-percent"
				label={m.compactionPercent()}
				type="number"
				min={1}
				max={100}
				bind:value={percent}
			/>
		{:else}
			<FieldInput
				name="compaction-max-tokens"
				label={m.compactionMaxTokens()}
				type="number"
				min={1}
				step={1}
				bind:value={maxTokens}
			/>
		{/if}

		<FieldInput
			name="compaction-keep-recent"
			label={m.compactionKeepRecent()}
			type="number"
			min={0}
			step={1}
			bind:value={keepRecentMessages}
		/>
		<FieldInput
			name="compaction-default-context"
			label={m.compactionDefaultContextLength()}
			type="number"
			min={512}
			step={1}
			bind:value={defaultContextLength}
		/>
	</div>

	<FieldTextEditor label={m.compactionPrompt()} bind:value={prompt} />
</Fieldset>

<style lang="postcss">
	.compaction-options {
		@apply grid gap-x-2 gap-y-0 md:grid-cols-2;
	}
</style>
