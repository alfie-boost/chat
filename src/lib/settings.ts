import { version } from '$app/env';
import { PUBLIC_ADAPTER } from '$app/env/public';
import type { ThinkLevel } from '#lib/chat/ollama.js';
import type { Locale } from '#lib/paraglide/runtime.js';

import type { HollamaMetadata } from '../routes/api/metadata/+server';

export interface Model {
	serverId: string;
	name: string;
	size?: number;
	parameterSize?: string;
	modifiedAt?: Date;
	contextLength?: number;
}

export interface VoiceSettings {
	serverId?: string;
	sttModel: string;
	ttsModel: string;
	voice: string;
	/** VoxCPM2-style voice design: natural-language description of the voice. */
	design?: string;
	liveModel: string;
	autoSubmit: boolean;
	autoPlay: boolean;
}

export type CompactionTrigger = 'percent' | 'tokens';

export interface CompactionSettings {
	contextLength?: number;
	autoCompact: boolean;
	trigger: CompactionTrigger;
	percent: number;
	maxTokens: number;
	keepRecentMessages: number;
	defaultContextLength: number;
	prompt: string;
}

export type SyncProvider = 'github' | 'gitlab' | 'forgejo' | 'custom';

export interface SyncSettings {
	enabled: boolean;
	provider: SyncProvider;
	repoUrl: string;
	branch: string;
	directory: string;
	token: string;
	apiBaseUrl?: string;
	autoSync: boolean;
	autoSyncDelaySeconds: number;
	lastSyncedAt?: string;
	lastPushedSettings?: string;
	pushedSessions?: Record<string, string>;
}

export interface Settings {
	models: Model[];
	lastUsedModels: Model[];
	lastUpdateCheck: number | null;
	autoCheckForUpdates: boolean;
	userTheme: 'light' | 'dark';
	userLanguage: Locale | null;
	sidebarExpanded: boolean;
	hollamaMetadata: HollamaMetadata;
	reasoningLevels?: Record<string, ThinkLevel>;
	voice: VoiceSettings;
	sync: SyncSettings;
	compaction: CompactionSettings;
}

export const DEFAULT_SETTINGS: Settings = {
	models: [],
	lastUsedModels: [],
	lastUpdateCheck: null,
	autoCheckForUpdates: false,
	userTheme: 'light',
	userLanguage: null,
	sidebarExpanded: true,
	voice: {
		sttModel: '',
		ttsModel: 'gpt-4o-mini-tts',
		voice: 'alloy',
		design: '',
		liveModel: 'gpt-4o-realtime-preview',
		autoSubmit: false,
		autoPlay: false
	},
	sync: {
		enabled: false,
		provider: 'forgejo',
		repoUrl: '',
		branch: 'main',
		directory: 'hollama',
		token: '',
		autoSync: false,
		autoSyncDelaySeconds: 30
	},
	compaction: {
		autoCompact: false,
		trigger: 'percent',
		percent: 80,
		maxTokens: 32000,
		keepRecentMessages: 4,
		defaultContextLength: 8192,
		prompt:
			'You compress chat history. Summarize the following conversation, preserving all facts, decisions, code snippets, file names and open questions. Be concise but complete. Reply only with the summary.'
	},
	hollamaMetadata: {
		currentVersion: version,
		isDocker: PUBLIC_ADAPTER === 'docker-node'
	}
};

// Settings saved before voice existed miss the `voice` key entirely
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = DEFAULT_SETTINGS.voice;
