// Context accounting and compaction for sessions.
//
// Usage is measured from the last assistant response's real token counts
// (`metadata.tokens.promptTokens`) when available, and estimated from message
// lengths otherwise. Compaction summarizes everything except the most recent
// messages into a single system message.

import { get } from 'svelte/store';

import { type ChatStrategy } from '#lib/chat/index.js';
import { OllamaStrategy } from '#lib/chat/ollama.js';
import { OpenAIStrategy } from '#lib/chat/openai.js';
import { ConnectionType, type Server } from '#lib/connections.js';
import { serversStore, settingsStore } from '#lib/localStorage.js';
import { m } from '#lib/paraglide/messages.js';
import type { Message, Session } from '#lib/sessions.js';
import { DEFAULT_SETTINGS, type CompactionSettings, type Settings } from '#lib/settings.js';

export const DEFAULT_COMPACTION_PROMPT = DEFAULT_SETTINGS.compaction.prompt;

// Rough fallback when no real token counts are available
const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
	return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function estimateMessageTokens(message: Message): number {
	return estimateTokens((message.content ?? '') + (message.reasoning ?? ''));
}

export function getEffectiveCompaction(session: Session, settings?: Settings): CompactionSettings {
	const global = settings ?? get(settingsStore);
	return { ...global.compaction, ...(session.compaction ?? {}) };
}

export function getContextLimit(session: Session, settings?: Settings): number {
	const global = settings ?? get(settingsStore);
	const override = session.compaction?.contextLength;
	if (override) return override;
	const model = global.models.find((m) => m.name === session.model?.name);
	return model?.contextLength ?? global.compaction.defaultContextLength;
}

export type ContextLimitSource = 'fixed' | 'api' | 'default';

export function getContextLimitSource(session: Session, settings?: Settings): ContextLimitSource {
	const global = settings ?? get(settingsStore);
	if (session.compaction?.contextLength) return 'fixed';
	const model = global.models.find((m) => m.name === session.model?.name);
	if (model?.contextLength) return 'api';
	return 'default';
}

// OpenAI's API spec has no context-size field, but several compatible
// backends add one to `/v1/models` entries.
const OPENAI_CONTEXT_FIELDS = [
	'context_length',
	'max_context_length',
	'max_model_len',
	'context_window',
	'context_size'
];

/**
 * Best-effort query for the model's context window. Ollama reports it in
 * `/api/show` (`model_info.<arch>.context_length`); OpenAI-compatible
 * backends like OpenRouter, LM Studio and vLLM expose it as an extra field
 * on the `/v1/models` entry. Returns `undefined` when the backend doesn't
 * report it (plain OpenAI doesn't), in which case the fallback default is used.
 */
export async function probeContextLength(
	server: Server,
	model: string
): Promise<number | undefined> {
	try {
		if (server.connectionType === ConnectionType.Ollama) {
			const response = await fetch(`${server.baseUrl}/api/show`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ model })
			});
			if (!response.ok) return undefined;
			const data = (await response.json()) as { model_info?: Record<string, unknown> };
			const entry = Object.entries(data.model_info ?? {}).find(([key]) =>
				key.endsWith('.context_length')
			);
			const value = entry?.[1];
			return typeof value === 'number' && value > 0 ? value : undefined;
		}

		if (
			server.connectionType === ConnectionType.OpenAI ||
			server.connectionType === ConnectionType.OpenAICompatible
		) {
			const response = await fetch(`${server.baseUrl}/models`, {
				headers: server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {}
			});
			if (!response.ok) return undefined;
			const data = (await response.json()) as { data?: Record<string, unknown>[] };
			const entry = (data.data ?? []).find((candidate) => candidate.id === model);
			if (!entry) return undefined;
			for (const field of OPENAI_CONTEXT_FIELDS) {
				const value = entry[field];
				if (typeof value === 'number' && value > 0) return value;
			}
			return undefined;
		}
	} catch {
		return undefined;
	}
	return undefined;
}

export interface ContextUsage {
	used: number;
	limit: number;
	percent: number;
	measured: boolean;
}

export function getContextUsage(session: Session, settings?: Settings): ContextUsage {
	const global = settings ?? get(settingsStore);
	const limit = getContextLimit(session, global);

	// Prefer the real prompt token count of the last completed response, but
	// only if it was measured after the most recent compaction: earlier counts
	// reflect the pre-compaction prompt and would keep the bar stuck at the
	// old, larger value.
	const messages = session.messages;
	let lastCompactionIndex = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].metadata?.isCompaction) {
			lastCompactionIndex = i;
			break;
		}
	}

	let measuredTokens: { promptTokens?: number; completionTokens?: number } | undefined;
	for (let i = messages.length - 1; i > lastCompactionIndex; i--) {
		const tokens = messages[i].metadata?.tokens;
		if (messages[i].role === 'assistant' && tokens?.promptTokens) {
			measuredTokens = tokens;
			break;
		}
	}

	if (measuredTokens?.promptTokens) {
		const used = measuredTokens.promptTokens + (measuredTokens.completionTokens ?? 0);
		return { used, limit, percent: (used / limit) * 100, measured: true };
	}

	const systemPrompt = session.systemPrompt?.content ?? '';
	const used =
		estimateTokens(systemPrompt) +
		messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
	return { used, limit, percent: (used / limit) * 100, measured: false };
}

export function shouldAutoCompact(session: Session, settings?: Settings): boolean {
	const effective = getEffectiveCompaction(session, settings);
	if (!effective.autoCompact) return false;

	const usage = getContextUsage(session, settings);
	if (effective.trigger === 'tokens') return usage.used >= effective.maxTokens;
	return usage.percent >= effective.percent;
}

export function formatTokens(tokens: number): string {
	if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
	return String(tokens);
}

function getStrategy(server: Server): ChatStrategy | undefined {
	switch (server.connectionType) {
		case ConnectionType.Ollama:
			return new OllamaStrategy(server);
		case ConnectionType.OpenAI:
		case ConnectionType.OpenAICompatible:
			return new OpenAIStrategy(server);
	}
}

/**
 * Compacts a session's messages: everything except the most recent
 * `keepRecentMessages` messages is summarized into one system message.
 * Returns the new message array, or `undefined` when there is nothing to
 * compact. The caller is responsible for assigning the result to
 * `session.messages` and saving.
 */
export async function compactMessages(
	session: Session,
	settings?: Settings
): Promise<Message[] | undefined> {
	const effective = getEffectiveCompaction(session, settings);
	const keepCount = Math.max(0, effective.keepRecentMessages);
	const compacted = session.messages.slice(0, Math.max(0, session.messages.length - keepCount));

	if (compacted.length < 2) return undefined;

	if (!session.model) return undefined;
	const server = get(serversStore).find((s) => s.id === session.model!.serverId);
	if (!server) throw new Error(m.modelNotFound());

	const strategy = getStrategy(server);
	if (!strategy) throw new Error('Invalid connection type');

	const transcript = compacted.map((message) => `${message.role}: ${message.content}`).join('\n\n');

	let summary = '';
	let summaryReasoning = '';
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 120_000);
	try {
		await strategy.chat(
			{
				model: session.model.name,
				options: session.options,
				messages: [
					{ role: 'system', content: effective.prompt || DEFAULT_COMPACTION_PROMPT },
					{ role: 'user', content: transcript }
				]
			},
			controller.signal,
			async (chunk) => {
				if (chunk.content) summary += chunk.content;
				if (chunk.reasoning) summaryReasoning += chunk.reasoning;
			}
		);
	} finally {
		clearTimeout(timeout);
	}

	const summaryText = summary.trim() || summaryReasoning.trim();
	if (!summaryText) throw new Error(m.compactionEmptySummary());

	const summaryMessage: Message = {
		role: 'system',
		content: summaryText,
		metadata: {
			createdAt: new Date().toISOString(),
			isCompaction: true,
			compactedMessages: compacted.length
		}
	};

	return [summaryMessage, ...session.messages.slice(session.messages.length - keepCount)];
}
