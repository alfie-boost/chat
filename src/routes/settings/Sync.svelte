<script lang="ts">
	import Button from '#lib/components/Button.svelte';
	import FieldCheckbox from '#lib/components/FieldCheckbox.svelte';
	import FieldInput from '#lib/components/FieldInput.svelte';
	import FieldSelect from '#lib/components/FieldSelect.svelte';
	import Fieldset from '#lib/components/Fieldset.svelte';
	import P from '#lib/components/P.svelte';
	import { settingsStore } from '#lib/localStorage.js';
	import { m } from '#lib/paraglide/messages.js';
	import { DEFAULT_SETTINGS, type SyncProvider } from '#lib/settings.js';
	import { parseRepoUrl, pullNow, pushNow, syncNow, testConnection } from '#lib/sync/git.js';

	const stored = { ...DEFAULT_SETTINGS.sync, ...$settingsStore.sync };

	let enabled = $state(stored.enabled);
	let provider = $state<SyncProvider>(stored.provider);
	let repoUrl = $state(stored.repoUrl);
	let branch = $state(stored.branch);
	let directory = $state(stored.directory);
	let token = $state(stored.token);
	let apiBaseUrl = $state(stored.apiBaseUrl ?? '');
	let autoSync = $state(stored.autoSync);
	let autoSyncDelaySeconds = $state(stored.autoSyncDelaySeconds);

	let isTestingConnection = $state(false);
	let connectionResult = $state('');
	let isWorking = $state(false);

	$effect(() => {
		settingsStore.update((settings) => ({
			...settings,
			sync: {
				...settings.sync,
				enabled,
				provider,
				repoUrl,
				branch,
				directory,
				token,
				apiBaseUrl: apiBaseUrl || undefined,
				autoSync,
				autoSyncDelaySeconds
			}
		}));
	});

	const lastSyncedAt = $derived($settingsStore.sync?.lastSyncedAt);
	const isConfigured = $derived(enabled && Boolean(repoUrl.trim() && parseRepoUrl(repoUrl)));

	function formatLastSynced() {
		if (!lastSyncedAt) return m.gitSyncNeverSynced();
		return m.gitSyncLastSynced({ time: new Date(lastSyncedAt).toLocaleString() });
	}

	async function handleTestConnection() {
		isTestingConnection = true;
		connectionResult = '';
		try {
			const result = await testConnection($settingsStore.sync);
			connectionResult = m.gitSyncConnectionOk({ repo: result.repo });
		} catch (error) {
			connectionResult = `${m.gitSyncConnectionFailed()}: ${
				error instanceof Error ? error.message : String(error)
			}`;
		} finally {
			isTestingConnection = false;
		}
	}

	async function handleSync() {
		isWorking = true;
		try {
			await syncNow();
		} finally {
			isWorking = false;
		}
	}
</script>

<Fieldset>
	<P><strong>{m.gitSync()}</strong></P>

	<P>{m.gitSyncDescription()}</P>

	<FieldCheckbox label={m.gitSyncEnabled()} bind:checked={enabled} />

	<div class="sync-options">
		<FieldSelect
			name="sync-provider"
			label={m.gitSyncProvider()}
			value={provider}
			allowSearch={false}
			onChange={(option) => (provider = option.value as SyncProvider)}
			options={[
				{ value: 'forgejo', label: 'Forgejo / Gitea' },
				{ value: 'github', label: 'GitHub' },
				{ value: 'gitlab', label: 'GitLab' },
				{ value: 'custom', label: 'Custom (contents API)' }
			]}
		/>

		<FieldInput
			name="sync-repo-url"
			label={m.gitSyncRepoUrl()}
			bind:value={repoUrl}
			placeholder="https://git.example.com/owner/repo"
		/>

		<FieldInput
			name="sync-branch"
			label={m.gitSyncBranch()}
			bind:value={branch}
			placeholder="main"
		/>
		<FieldInput
			name="sync-directory"
			label={m.gitSyncDirectory()}
			bind:value={directory}
			placeholder="hollama"
		/>
		<FieldInput name="sync-token" label={m.gitSyncToken()} type="password" bind:value={token} />

		{#if provider === 'custom'}
			<FieldInput
				name="sync-api-base-url"
				label={m.gitSyncApiBaseUrl()}
				bind:value={apiBaseUrl}
				placeholder="https://git.example.com/api/v1"
			/>
		{/if}
	</div>

	<div class="sync-toggles">
		<FieldCheckbox label={m.gitSyncAutoSync()} bind:checked={autoSync} />
		<FieldInput
			name="sync-auto-delay"
			label={m.gitSyncAutoSyncDelay()}
			type="number"
			min={5}
			bind:value={autoSyncDelaySeconds}
		/>
	</div>

	<div class="sync-actions">
		<Button
			variant="outline"
			onclick={handleTestConnection}
			disabled={!isConfigured || isTestingConnection}
		>
			{m.gitSyncTestConnection()}
		</Button>
		<Button variant="outline" onclick={handleSync} disabled={!isConfigured || isWorking}>
			{m.gitSyncSyncNow()}
		</Button>
		<Button variant="outline" onclick={() => pullNow()} disabled={!isConfigured || isWorking}>
			{m.gitSyncPullNow()}
		</Button>
		<Button variant="outline" onclick={() => pushNow()} disabled={!isConfigured || isWorking}>
			{m.gitSyncPushNow()}
		</Button>
		<span class="sync-status">{connectionResult || formatLastSynced()}</span>
	</div>
</Fieldset>

<style lang="postcss">
	.sync-options {
		@apply grid gap-x-2 gap-y-0 md:grid-cols-2;
	}

	.sync-toggles {
		@apply flex flex-col gap-2 md:flex-row;
	}

	.sync-actions {
		@apply flex flex-wrap items-center gap-2;
	}

	.sync-status {
		@apply text-xs text-muted;
	}
</style>
