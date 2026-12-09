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

export interface ContextUsage {
	used: number;
	limit: number;
	percent: number;
	measured: boolean;
}

export function getContextUsage(session: Session, settings?: Settings): ContextUsage {
	const global = settings ?? get(settingsStore);
	const limit = getContextLimit(session, global);

	// Prefer the real prompt token count of the last completed response
	const lastTokens = [...session.messages]
		.reverse()
		.find((message) => message.role === 'assistant' && message.metadata?.tokens?.promptTokens)
		?.metadata?.tokens;

	if (lastTokens?.promptTokens) {
		const used = lastTokens.promptTokens + (lastTokens.completionTokens ?? 0);
		return { used, limit, percent: (used / limit) * 100, measured: true };
	}

	const systemPrompt = session.systemPrompt?.content ?? '';
	const used =
		estimateTokens(systemPrompt) +
		session.messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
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
	await strategy.chat(
		{
			model: session.model.name,
			options: session.options,
			messages: [
				{ role: 'system', content: effective.prompt || DEFAULT_COMPACTION_PROMPT },
				{ role: 'user', content: transcript }
			]
		},
		new AbortController().signal,
		async (chunk) => {
			if (chunk.content) summary += chunk.content;
		}
	);

	if (!summary.trim()) throw new Error(m.compactionEmptySummary());

	const summaryMessage: Message = {
		role: 'system',
		content: summary.trim(),
		metadata: {
			createdAt: new Date().toISOString(),
			isCompaction: true,
			compactedMessages: compacted.length
		}
	};

	return [summaryMessage, ...session.messages.slice(session.messages.length - keepCount)];
}
