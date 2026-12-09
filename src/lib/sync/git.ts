// Sync settings and sessions to a user-provided git repository over HTTPS.
// Uses the provider's HTTP API (no git binary needed in the browser).
//
// Layout in the repo:
//   <directory>/settings.json     — app settings, with the `sync` section stripped
//   <directory>/sessions/<id>.json — one file per session
//
// Servers (API keys) and knowledge are intentionally not synced.
// On pull, remote settings overwrite local settings; sessions merge
// last-write-wins per session by `updatedAt`.

import { toast } from 'svelte-sonner';
import { get } from 'svelte/store';

import { sessionsStore, settingsStore, sortStore } from '#lib/localStorage.js';
import { m } from '#lib/paraglide/messages.js';
import type { Session } from '#lib/sessions.js';
import {
	DEFAULT_SETTINGS,
	DEFAULT_VOICE_SETTINGS,
	type Settings,
	type SyncSettings
} from '#lib/settings.js';

interface RemoteFile {
	path: string;
	sha?: string;
}

export interface ParsedRepo {
	host: string;
	owner: string;
	repo: string;
}

export function parseRepoUrl(repoUrl: string): ParsedRepo | undefined {
	const trimmed = repoUrl.trim().replace(/\.git$/, '');
	if (!trimmed) return undefined;

	let host: string | undefined;
	let path: string | undefined;

	if (/^https?:\/\//i.test(trimmed)) {
		try {
			const url = new URL(trimmed);
			host = url.host;
			path = url.pathname.replace(/^\/+/, '');
		} catch {
			return undefined;
		}
	} else if (trimmed.includes(':') && !trimmed.includes('/')) {
		return undefined;
	} else if (trimmed.startsWith('git@')) {
		const [userHost, repoPath] = trimmed.split(':');
		host = userHost.replace(/^git@/, '');
		path = repoPath;
	} else if (trimmed.split('/').length >= 3) {
		// host/owner/repo without scheme
		const [hostPart, ...rest] = trimmed.split('/');
		host = hostPart;
		path = rest.join('/');
	} else {
		// owner/repo, assume GitHub
		host = 'github.com';
		path = trimmed;
	}

	const segments = (path ?? '').split('/').filter(Boolean);
	if (!host || segments.length < 2) return undefined;
	return { host, owner: segments[0], repo: segments[1] };
}

function apiBaseUrl(sync: SyncSettings, parsed: ParsedRepo): string {
	if (sync.provider === 'github') return 'https://api.github.com';
	if (sync.provider === 'gitlab') return `https://${parsed.host}/api/v4`;
	return sync.apiBaseUrl?.trim() || `https://${parsed.host}/api/v1`;
}

function authHeaders(sync: SyncSettings): HeadersInit {
	if (!sync.token) return {};
	if (sync.provider === 'gitlab') return { 'PRIVATE-TOKEN': sync.token };
	if (sync.provider === 'github') return { Authorization: `Bearer ${sync.token}` };
	return { Authorization: `token ${sync.token}` };
}

export function isSyncConfigured(sync: SyncSettings | undefined): boolean {
	if (!sync) return false;
	return Boolean(sync.enabled && sync.repoUrl.trim() && parseRepoUrl(sync.repoUrl));
}

async function api(
	sync: SyncSettings,
	parsed: ParsedRepo,
	path: string,
	init?: RequestInit
): Promise<Response> {
	const url = `${apiBaseUrl(sync, parsed)}${path}`;
	const response = await fetch(url, {
		...init,
		headers: { ...authHeaders(sync), ...(init?.headers ?? {}) }
	});
	return response;
}

async function apiJson<T>(sync: SyncSettings, parsed: ParsedRepo, path: string): Promise<T> {
	const response = await api(sync, parsed, path);
	if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
	return (await response.json()) as T;
}

async function apiPost<T>(
	sync: SyncSettings,
	parsed: ParsedRepo,
	path: string,
	body: unknown,
	method: 'POST' | 'PATCH' = 'POST'
): Promise<T> {
	const response = await api(sync, parsed, path, {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
	return (await response.json()) as T;
}

function toBase64(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

function fromBase64(base64: string): string {
	const binary = atob(base64.replace(/\s/g, ''));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return new TextDecoder().decode(bytes);
}

function contentForGit(settings: Settings): string {
	const rest = { ...settings } as Partial<Settings>;
	delete rest.sync;
	return JSON.stringify(rest, null, '\t');
}

function mergeRemoteSettings(remote: Partial<Settings>): Settings {
	return {
		...DEFAULT_SETTINGS,
		...remote,
		voice: { ...DEFAULT_VOICE_SETTINGS, ...(remote.voice ?? {}) }
	};
}

async function listDirectory(
	sync: SyncSettings,
	parsed: ParsedRepo,
	path: string
): Promise<RemoteFile[]> {
	if (sync.provider === 'gitlab') {
		const project = encodeURIComponent(`${parsed.owner}/${parsed.repo}`);
		const url = `/projects/${project}/repository/tree?path=${encodeURIComponent(
			path
		)}&ref=${encodeURIComponent(sync.branch)}&per_page=100`;
		const entries = await apiJson<{ type: string; path: string }[]>(sync, parsed, url);
		return entries.filter((e) => e.type === 'blob').map((e) => ({ path: e.path }));
	}

	const repoPath = `/repos/${parsed.owner}/${parsed.repo}/contents/${path}?ref=${encodeURIComponent(
		sync.branch
	)}`;
	const entries = await apiJson<{ type: string; path: string; sha: string }[]>(
		sync,
		parsed,
		repoPath
	);
	return entries.filter((e) => e.type === 'file').map((e) => ({ path: e.path, sha: e.sha }));
}

async function fetchFile(
	sync: SyncSettings,
	parsed: ParsedRepo,
	path: string
): Promise<string | undefined> {
	if (sync.provider === 'gitlab') {
		const project = encodeURIComponent(`${parsed.owner}/${parsed.repo}`);
		const response = await api(
			sync,
			parsed,
			`/projects/${project}/repository/files/${encodeURIComponent(path)}?ref=${encodeURIComponent(
				sync.branch
			)}`
		);
		if (response.status === 404) return undefined;
		if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
		return fromBase64(((await response.json()) as { content: string }).content);
	}

	const response = await api(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}/contents/${path}?ref=${encodeURIComponent(sync.branch)}`
	);
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
	const data = (await response.json()) as { content?: string; encoding?: string };
	if (!data.content) return undefined;
	return fromBase64(data.content);
}

async function commitViaContentsApi(
	sync: SyncSettings,
	parsed: ParsedRepo,
	file: { path: string; content: string; sha?: string },
	message: string
): Promise<void> {
	const encodedPath = file.path.split('/').map(encodeURIComponent).join('/');
	const content = toBase64(file.content);

	if (sync.provider === 'gitlab') {
		const project = encodeURIComponent(`${parsed.owner}/${parsed.repo}`);
		const body = JSON.stringify({ branch: sync.branch, content, commit_message: message });
		const endpoint = `/projects/${project}/repository/files/${encodeURIComponent(file.path)}`;
		const response = await api(sync, parsed, endpoint, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body
		});
		if (response.ok) return;
		if (response.status === 400 || response.status === 404) {
			const created = await api(sync, parsed, endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body
			});
			if (!created.ok) throw new Error(`HTTP ${created.status}: ${await created.text()}`);
			return;
		}
		throw new Error(`HTTP ${response.status}: ${await response.text()}`);
	}

	// GitHub, Forgejo and Gitea share the contents API shape
	const endpoint = `/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}`;
	const body = JSON.stringify({
		branch: sync.branch,
		content,
		message,
		...(file.sha ? { sha: file.sha } : {})
	});
	const response = await api(sync, parsed, endpoint, {
		method: file.sha ? 'PUT' : 'POST',
		headers: { 'Content-Type': 'application/json' },
		body
	});
	if (response.ok) return;
	if (!file.sha) {
		// Some backends create via PUT as well
		const updated = await api(sync, parsed, endpoint, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body
		});
		if (!updated.ok) throw new Error(`HTTP ${updated.status}: ${await updated.text()}`);
		return;
	}
	throw new Error(`HTTP ${response.status}: ${await response.text()}`);
}

async function deleteFile(
	sync: SyncSettings,
	parsed: ParsedRepo,
	file: RemoteFile,
	message: string
): Promise<void> {
	if (sync.provider === 'gitlab') {
		const project = encodeURIComponent(`${parsed.owner}/${parsed.repo}`);
		const response = await api(
			sync,
			parsed,
			`/projects/${project}/repository/files/${encodeURIComponent(file.path)}`,
			{
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ branch: sync.branch, commit_message: message })
			}
		);
		if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
		return;
	}

	const response = await api(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}/contents/${file.path.split('/').map(encodeURIComponent).join('/')}`,
		{
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ branch: sync.branch, message, sha: file.sha })
		}
	);
	if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
}

/**
 * GitHub's contents API rejects files larger than 1 MB, which sessions with
 * base64 images easily exceed. Use the git data API to commit blobs in a
 * single commit instead.
 */
async function pushFilesGitHub(
	sync: SyncSettings,
	parsed: ParsedRepo,
	files: { path: string; content: string }[],
	message: string
): Promise<void> {
	let baseCommitSha: string | undefined;
	try {
		const ref = await apiJson<{ object: { sha: string } }>(
			sync,
			parsed,
			`/repos/${parsed.owner}/${parsed.repo}/git/ref/heads/${sync.branch}`
		);
		baseCommitSha = ref.object.sha;
	} catch (error) {
		if (!String(error).includes('404')) throw error;
	}

	if (!baseCommitSha) {
		if (!files.length) {
			throw new Error(`Branch ${sync.branch} does not exist and there is nothing to push`);
		}
		// Branch doesn't exist yet (empty repo); contents API creates it
		await commitViaContentsApi(sync, parsed, { ...files[0], sha: undefined }, message);
		await pushFilesGitHub(sync, parsed, files.slice(1), message);
		return;
	}

	const commit = await apiJson<{ tree: { sha: string } }>(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}/git/commits/${baseCommitSha}`
	);

	const tree = [];
	for (const file of files) {
		const blob = await apiPost<{ sha: string }>(
			sync,
			parsed,
			`/repos/${parsed.owner}/${parsed.repo}/git/blobs`,
			{ content: toBase64(file.content), encoding: 'base64' }
		);
		tree.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
	}

	const newTree = await apiPost<{ sha: string }>(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}/git/trees`,
		{ base_tree: commit.tree.sha, tree }
	);

	const newCommit = await apiPost<{ sha: string }>(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}/git/commits`,
		{ message, tree: newTree.sha, parents: [baseCommitSha] }
	);

	const patched = await api(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}/git/refs/heads/${sync.branch}`,
		{
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ sha: newCommit.sha })
		}
	);
	if (!patched.ok) throw new Error(`HTTP ${patched.status}: ${await patched.text()}`);
}

async function pushFiles(
	sync: SyncSettings,
	parsed: ParsedRepo,
	files: { path: string; content: string }[],
	deletions: RemoteFile[],
	message: string
): Promise<void> {
	if (!files.length && !deletions.length) return;

	if (sync.provider === 'github' && files.length) {
		await pushFilesGitHub(sync, parsed, files, message);
	} else {
		const shas = new Map<string, string | undefined>();
		for (const dir of new Set([sync.directory, `${sync.directory}/sessions`])) {
			try {
				for (const entry of await listDirectory(sync, parsed, dir)) {
					shas.set(entry.path, entry.sha);
				}
			} catch {
				// Directory may not exist yet
			}
		}
		for (const file of files) {
			await commitViaContentsApi(sync, parsed, { ...file, sha: shas.get(file.path) }, message);
		}
	}

	for (const deletion of deletions) {
		await deleteFile(sync, parsed, deletion, message);
	}
}

export async function testConnection(
	sync: SyncSettings
): Promise<{ repo: string; branch?: string }> {
	const parsed = parseRepoUrl(sync.repoUrl);
	if (!parsed) throw new Error(m.gitSyncInvalidRepoUrl());

	if (sync.provider === 'gitlab') {
		const project = await apiJson<{ path_with_namespace: string; default_branch?: string }>(
			sync,
			parsed,
			`/projects/${encodeURIComponent(`${parsed.owner}/${parsed.repo}`)}`
		);
		return { repo: project.path_with_namespace, branch: project.default_branch };
	}

	const repo = await apiJson<{ full_name: string; default_branch?: string }>(
		sync,
		parsed,
		`/repos/${parsed.owner}/${parsed.repo}`
	);
	return { repo: repo.full_name, branch: repo.default_branch };
}

async function pullFromGit(sync: SyncSettings, parsed: ParsedRepo): Promise<number> {
	let changes = 0;

	const remoteSettings = await fetchFile(sync, parsed, `${sync.directory}/settings.json`);
	if (remoteSettings !== undefined) {
		const parsedRemote = JSON.parse(remoteSettings) as Partial<Settings>;
		settingsStore.update((current) => {
			changes++;
			return { ...mergeRemoteSettings(parsedRemote), sync: current.sync };
		});
	}

	let remoteSessions: { path: string; sha?: string }[] = [];
	try {
		remoteSessions = await listDirectory(sync, parsed, `${sync.directory}/sessions`);
	} catch {
		// No sessions directory on the remote yet
	}

	const localSessions = get(sessionsStore);
	const localById = new Map(localSessions.map((session) => [session.id, session]));
	const merged = [...localSessions];

	for (const entry of remoteSessions) {
		const id = entry.path
			.split('/')
			.pop()
			?.replace(/\.json$/, '');
		if (!id) continue;
		const content = await fetchFile(sync, parsed, entry.path);
		if (content === undefined) continue;
		let remoteSession: Session;
		try {
			remoteSession = JSON.parse(content) as Session;
		} catch {
			continue;
		}
		if (!remoteSession?.id) continue;

		const local = localById.get(id);
		if (!local) {
			merged.push(remoteSession);
			changes++;
		} else if (
			remoteSession.updatedAt &&
			(!local.updatedAt || remoteSession.updatedAt > local.updatedAt)
		) {
			merged.splice(merged.indexOf(local), 1, remoteSession);
			changes++;
		}
	}

	if (changes) sessionsStore.set(sortStore(merged));
	return changes;
}

async function pushToGit(sync: SyncSettings, parsed: ParsedRepo): Promise<number> {
	const settings = get(settingsStore);
	const sessions = get(sessionsStore);
	const pushedSessions = sync.pushedSessions ?? {};
	const files: { path: string; content: string }[] = [];

	const serializedSettings = contentForGit(settings);
	if (sync.lastPushedSettings !== serializedSettings) {
		files.push({ path: `${sync.directory}/settings.json`, content: serializedSettings });
	}

	for (const session of sessions) {
		if (pushedSessions[session.id] === session.updatedAt) continue;
		files.push({
			path: `${sync.directory}/sessions/${session.id}.json`,
			content: JSON.stringify(session, null, '\t')
		});
	}

	// Sessions deleted locally are removed from the remote
	let deletions: RemoteFile[] = [];
	try {
		const remoteFiles = await listDirectory(sync, parsed, `${sync.directory}/sessions`);
		const localIds = new Set(sessions.map((session) => session.id));
		deletions = remoteFiles.filter((file) => {
			const id = file.path
				.split('/')
				.pop()
				?.replace(/\.json$/, '');
			return id && !localIds.has(id);
		});
	} catch {
		// No sessions directory on the remote yet
	}

	const pushedCount = files.length + deletions.length;
	if (!pushedCount) return 0;

	await pushFiles(sync, parsed, files, deletions, m.gitSyncCommitMessage());

	settingsStore.update((current) => ({
		...current,
		sync: {
			...current.sync,
			pushedSessions: {
				...(current.sync.pushedSessions ?? {}),
				...Object.fromEntries(
					sessions.flatMap((session) =>
						session.updatedAt ? ([[session.id, session.updatedAt]] as const) : []
					)
				)
			},
			lastPushedSettings: serializedSettings
		}
	}));

	return pushedCount;
}

let isSyncing = false;

async function runSync(mode: 'auto' | 'manual'): Promise<void> {
	const sync = get(settingsStore).sync;
	if (isSyncing || !isSyncConfigured(sync)) return;

	isSyncing = true;
	try {
		const parsed = parseRepoUrl(sync.repoUrl)!;
		const pulled = await pullFromGit(sync, parsed);
		const pushed = await pushToGit(sync, parsed);
		settingsStore.update((current) => ({
			...current,
			sync: { ...current.sync, lastSyncedAt: new Date().toISOString() }
		}));
		if (mode === 'manual') {
			if (pulled || pushed) {
				toast.success(m.gitSyncResult({ pulled: String(pulled), pushed: String(pushed) }), {
					id: 'git-sync'
				});
			} else {
				toast.info(m.gitSyncNoChanges(), { id: 'git-sync' });
			}
		}
	} catch (error) {
		console.error('Git sync failed', error);
		if (mode === 'manual') {
			toast.error(m.gitSyncFailed(), {
				id: 'git-sync',
				description: error instanceof Error ? error.message : String(error)
			});
		}
	} finally {
		isSyncing = false;
	}
}

export function syncNow(): Promise<void> {
	return runSync('manual');
}

export async function pullNow(): Promise<void> {
	const sync = get(settingsStore).sync;
	if (isSyncing || !isSyncConfigured(sync)) return;

	isSyncing = true;
	try {
		const parsed = parseRepoUrl(sync.repoUrl)!;
		const pulled = await pullFromGit(sync, parsed);
		toast.success(m.gitSyncPulled({ count: String(pulled) }), { id: 'git-sync' });
	} catch (error) {
		toast.error(m.gitSyncFailed(), {
			id: 'git-sync',
			description: error instanceof Error ? error.message : String(error)
		});
	} finally {
		isSyncing = false;
	}
}

export async function pushNow(): Promise<void> {
	const sync = get(settingsStore).sync;
	if (isSyncing || !isSyncConfigured(sync)) return;

	isSyncing = true;
	try {
		const parsed = parseRepoUrl(sync.repoUrl)!;
		const pushed = await pushToGit(sync, parsed);
		if (pushed) {
			settingsStore.update((current) => ({
				...current,
				sync: { ...current.sync, lastSyncedAt: new Date().toISOString() }
			}));
			toast.success(m.gitSyncPushed({ count: String(pushed) }), { id: 'git-sync' });
		} else {
			toast.info(m.gitSyncNoChanges(), { id: 'git-sync' });
		}
	} catch (error) {
		toast.error(m.gitSyncFailed(), {
			id: 'git-sync',
			description: error instanceof Error ? error.message : String(error)
		});
	} finally {
		isSyncing = false;
	}
}

let autoSyncTimer: ReturnType<typeof setTimeout> | undefined;
let initialized = false;

/** Subscribes to store changes and schedules debounced auto syncs. Idempotent. */
export function initGitSync(): void {
	if (initialized || typeof window === 'undefined') return;
	initialized = true;

	const schedule = () => {
		const sync = get(settingsStore).sync;
		if (!isSyncConfigured(sync) || !sync.autoSync) return;
		clearTimeout(autoSyncTimer);
		autoSyncTimer = setTimeout(() => runSync('auto'), sync.autoSyncDelaySeconds * 1000);
	};

	sessionsStore.subscribe(schedule);
	settingsStore.subscribe(schedule);
}
