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
}

export interface VoiceSettings {
	serverId?: string;
	sttModel: string;
	ttsModel: string;
	voice: string;
	liveModel: string;
	autoSubmit: boolean;
	autoPlay: boolean;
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
		sttModel: 'whisper-1',
		ttsModel: 'gpt-4o-mini-tts',
		voice: 'alloy',
		liveModel: 'gpt-4o-realtime-preview',
		autoSubmit: false,
		autoPlay: false
	},
	hollamaMetadata: {
		currentVersion: version,
		isDocker: PUBLIC_ADAPTER === 'docker-node'
	}
};

// Settings saved before voice existed miss the `voice` key entirely
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = DEFAULT_SETTINGS.voice;
