// Context accounting and compaction for sessions.
//
// Compaction is non-destructive (Cline-style): the session's canonical
// `messages` array is never modified. Instead a compaction state records a
// summary and the boundary index it covers; `getWorkingMessages` derives the
// messages actually sent to the model (synthetic summary + messages after the
// boundary). Usage is measured from the last assistant response's real token
// counts (`metadata.tokens.promptTokens`) when available, and estimated from
// message lengths otherwise.

import { get } from 'svelte/store';

import { type ChatStrategy } from '#lib/chat/index.js';
import { OllamaStrategy } from '#lib/chat/ollama.js';
import { OpenAIStrategy } from '#lib/chat/openai.js';
import { ConnectionType, type Server } from '#lib/connections.js';
import { serversStore, settingsStore } from '#lib/localStorage.js';
import { m } from '#lib/paraglide/messages.js';
import type { CompactionState, Message, Session } from '#lib/sessions.js';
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

/**
 * Returns the session's compaction state when it is still valid for the
 * current canonical messages, or `undefined` when it should be ignored
 * (missing summary, or a boundary that no longer points inside the history,
 * e.g. after messages were edited or deleted away).
 */
export function normalizeCompactionState(session: Session): CompactionState | undefined {
	const state = session.compactionState;
	if (!state) return undefined;
	if (!state.summary?.trim()) return undefined;
	if (!Number.isInteger(state.boundaryIndex)) return undefined;
	if (state.boundaryIndex < 2 || state.boundaryIndex > session.messages.length) return undefined;
	return state;
}

/**
 * The messages that actually get sent to the model: a synthetic compaction
 * summary message followed by the canonical messages after the compaction
 * boundary. The canonical history itself is never touched.
 */
export function getWorkingMessages(session: Session): Message[] {
	const state = normalizeCompactionState(session);
	if (!state) return [...session.messages];

	const summaryMessage: Message = {
		role: 'system',
		content: state.summary,
		metadata: {
			createdAt: state.createdAt,
			isCompaction: true,
			compactedMessages: state.compactedMessages
		}
	};
	return [summaryMessage, ...session.messages.slice(state.boundaryIndex)];
}

export function getContextUsage(session: Session, settings?: Settings): ContextUsage {
	const global = settings ?? get(settingsStore);
	const limit = getContextLimit(session, global);
	const state = normalizeCompactionState(session);
	const messages = getWorkingMessages(session);

	// Prefer the real prompt token count of the last completed response, but
	// only if it was measured after the most recent compaction: earlier counts
	// reflect the pre-compaction prompt and would keep the bar stuck at the
	// old, larger value. The synthetic summary at index 0 has no tokens.
	let measuredTokens: { promptTokens?: number; completionTokens?: number } | undefined;
	const startIndex = state ? 1 : 0; // Skip the synthetic summary message
	for (let i = messages.length - 1; i >= startIndex; i--) {
		const message = messages[i];
		if (message.role !== 'assistant') continue;
		const tokens = message.metadata?.tokens;
		if (!tokens?.promptTokens) continue;
		if (state && message.metadata?.createdAt && message.metadata.createdAt < state.createdAt) {
			// Older than the compaction: any earlier response is too, so stop.
			break;
		}
		measuredTokens = tokens;
		break;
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
 * Compacts the session without touching its canonical history: everything
 * between the current compaction boundary and the most recent
 * `keepRecentMessages` messages is summarized, and the returned state points
 * a new boundary after that range. The prior summary (if any) is included in
 * the transcript so no information is lost across repeated compactions.
 * Returns the new `CompactionState`, or `undefined` when there is nothing to
 * compact. The caller is responsible for assigning it to
 * `session.compactionState` and saving.
 */
export async function compactMessages(
	session: Session,
	settings?: Settings
): Promise<CompactionState | undefined> {
	const effective = getEffectiveCompaction(session, settings);
	const keepCount = Math.max(0, effective.keepRecentMessages);
	const state = normalizeCompactionState(session);
	const boundary = state?.boundaryIndex ?? 0;
	const messages = session.messages;

	const uncoveredTail = messages.slice(boundary);
	const compactedTailCount = uncoveredTail.length - keepCount;
	if (compactedTailCount < 2) return undefined;
	const newBoundaryIndex = boundary + compactedTailCount;

	if (!session.model) return undefined;
	const server = get(serversStore).find((s) => s.id === session.model!.serverId);
	if (!server) throw new Error(m.modelNotFound());

	const strategy = getStrategy(server);
	if (!strategy) throw new Error('Invalid connection type');

	const priorSummary = state?.summary ? `${state.summary}\n\n` : '';
	const transcript =
		priorSummary +
		messages
			.slice(boundary, newBoundaryIndex)
			.map((message) => `${message.role}: ${message.content}`)
			.join('\n\n');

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

	return {
		summary: summaryText,
		boundaryIndex: newBoundaryIndex,
		compactedMessages: newBoundaryIndex,
		createdAt: new Date().toISOString()
	};
}
