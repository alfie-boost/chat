import { get } from 'svelte/store';

import { ConnectionType, type Server } from '#lib/connections.js';
import { serversStore, settingsStore } from '#lib/localStorage.js';

export const DEFAULT_STT_MODEL = 'whisper-1';
export const DEFAULT_TTS_MODEL = 'gpt-4o-mini-tts';
export const DEFAULT_VOICE = 'alloy';

// Standard OpenAI voices for `gpt-4o-mini-tts` and `tts-1`
export const VOICES = [
	'alloy',
	'ash',
	'ballad',
	'coral',
	'echo',
	'fable',
	'nova',
	'onyx',
	'sage',
	'shimmer'
];

export function getVoiceServer(): Server | undefined {
	const voice = get(settingsStore).voice;
	const servers = get(serversStore).filter(
		(s) =>
			s.isEnabled &&
			(s.connectionType === ConnectionType.OpenAI ||
				s.connectionType === ConnectionType.OpenAICompatible)
	);
	return servers.find((s) => s.id === voice?.serverId) ?? servers[0];
}

function voiceHeaders(server: Server): HeadersInit {
	return server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {};
}

export async function transcribeAudio(blob: Blob): Promise<string> {
	const server = getVoiceServer();
	if (!server) throw new Error('No OpenAI connection available for speech-to-text');

	const { sttModel } = get(settingsStore).voice ?? {};
	const form = new FormData();
	form.append('file', new File([blob], 'recording.webm', { type: blob.type || 'audio/webm' }));
	// OpenAI's API requires `model`, but stricter OpenAI-compatible backends
	// configure the transcription model server-side and the field only confuses
	// them; only send it when explicitly set in the voice settings.
	const model = sttModel?.trim();
	if (model) form.append('model', model);

	const response = await fetch(`${server.baseUrl}/audio/transcriptions`, {
		method: 'POST',
		headers: voiceHeaders(server),
		body: form
	});

	if (!response.ok) {
		throw new Error(`Transcription failed: ${await response.text()}`);
	}

	const data = await response.json();
	return (data.text as string | undefined)?.trim() ?? '';
}

let currentAudio: HTMLAudioElement | undefined;

// In-memory cache of synthesized speech, keyed by request, so a response is
// only sent to the TTS backend once per app session.
const speechCache = new Map<string, Blob>();
const SPEECH_CACHE_LIMIT = 50;

function cachedSpeech(
	baseUrl: string,
	model: string,
	voice: string,
	text: string
): Blob | undefined {
	const key = JSON.stringify([baseUrl, model, voice, text]);
	const blob = speechCache.get(key);
	if (!blob) return undefined;

	// Refresh insertion order so the oldest entries are evicted first.
	speechCache.delete(key);
	speechCache.set(key, blob);
	return blob;
}

function rememberSpeech(baseUrl: string, model: string, voice: string, text: string, blob: Blob) {
	const key = JSON.stringify([baseUrl, model, voice, text]);
	speechCache.set(key, blob);

	if (speechCache.size > SPEECH_CACHE_LIMIT) {
		const oldest = speechCache.keys().next().value;
		if (oldest !== undefined) speechCache.delete(oldest);
	}
}

export function isSpeaking(): boolean {
	return currentAudio !== undefined;
}

export function stopSpeaking(): void {
	if (!currentAudio) return;
	currentAudio.pause();
	currentAudio.src = '';
	currentAudio = undefined;
}

export async function speak(text: string, onEnded?: () => void): Promise<void> {
	stopSpeaking();

	const server = getVoiceServer();
	if (!server) throw new Error('No OpenAI connection available for text-to-speech');

	const { ttsModel, voice } = get(settingsStore).voice ?? {};
	const model = ttsModel || DEFAULT_TTS_MODEL;

	let blob = cachedSpeech(server.baseUrl, model, voice ?? '', text);

	if (!blob) {
		const response = await fetch(`${server.baseUrl}/audio/speech`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...voiceHeaders(server) },
			// Only send the fields OpenAI-compatible TTS backends universally accept.
			// `response_format` and other extras make stricter backends (e.g. CosyVoice)
			// return 400, and the <audio> element plays whatever format is returned.
			// Omitting `voice` lets the backend apply its own configured default.
			body: JSON.stringify({
				model,
				input: text,
				...(voice ? { voice } : {})
			})
		});

		if (!response.ok) {
			throw new Error(`Speech synthesis failed: ${await response.text()}`);
		}

		blob = await response.blob();
		rememberSpeech(server.baseUrl, model, voice ?? '', text, blob);
	}

	const url = URL.createObjectURL(blob);
	const audio = new Audio(url);
	currentAudio = audio;
	audio.onended = () => {
		URL.revokeObjectURL(url);
		if (currentAudio === audio) currentAudio = undefined;
		onEnded?.();
	};
	await audio.play();
}
