import { expect, test, type Locator, type Page } from '@playwright/test';

import { MOCK_API_TAGS_RESPONSE, mockOllamaModelsResponse } from './utils';

const SERVER_ID = 'compaction-server';
const SESSION_ID = 'compaction-session';
const MODEL_NAME = MOCK_API_TAGS_RESPONSE.models[1].name; // gemma:7b
const COMPACTION_SUMMARY = 'SUMMARY_OF_EVERYTHING_COMPACTED';

async function seedCompactionSession(page: Page) {
	await page.evaluate(
		({ serverId, sessionId, modelName }) => {
			window.localStorage.setItem(
				'hollama-servers',
				JSON.stringify([
					{
						id: serverId,
						baseUrl: 'http://localhost:11434',
						connectionType: 'ollama',
						isVerified: null,
						isEnabled: true
					}
				])
			);

			const messages = Array.from({ length: 4 }, (_, i) => [
				{
					role: 'user',
					content: `User question number ${i} with some padding text to make it longer`,
					metadata: { createdAt: new Date(Date.UTC(2026, 0, 1, 10, i, 0)).toISOString() }
				},
				{
					role: 'assistant',
					content: `Assistant answer number ${i} with some padding text to make it longer`,
					metadata: {
						createdAt: new Date(Date.UTC(2026, 0, 1, 10, i, 30)).toISOString(),
						tokens: { promptTokens: 1000 * (i + 1), completionTokens: 100 }
					}
				}
			]).flat();

			window.localStorage.setItem(
				'hollama-sessions',
				JSON.stringify([
					{
						id: sessionId,
						model: { serverId, name: modelName },
						options: {},
						systemPrompt: { role: 'system', content: '' },
						updatedAt: new Date().toISOString(),
						messages
					}
				])
			);
		},
		{ serverId: SERVER_ID, sessionId: SESSION_ID, modelName: MODEL_NAME }
	);
}

test.describe('Context compaction', () => {
	let contextUsage: Locator;

	// The compaction card header also starts with "Context compacted", so the
	// toast assertion must be scoped to the toast container
	const successToast = (page: Page) =>
		page.locator('[data-sonner-toast]').filter({ hasText: 'Context compacted' });

	test.beforeEach(async ({ page }) => {
		await mockOllamaModelsResponse(page);
		await seedCompactionSession(page);
		contextUsage = page.getByTestId('context-usage');
	});

	test('compact now shows the summary card, drops the bar and keeps canonical history', async ({
		page
	}) => {
		// The last measured response (4k prompt + 100 completion tokens) drives the bar
		await page.goto(`/sessions/${SESSION_ID}`);
		await expect(contextUsage).toBeVisible();
		await expect(contextUsage).toContainText('4.1k');

		// Mock the summarization request
		await page.route('**/api/chat', async (route) => {
			await route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					model: MODEL_NAME,
					created_at: new Date().toISOString(),
					message: { role: 'assistant', content: COMPACTION_SUMMARY },
					done: true,
					done_reason: 'stop',
					prompt_eval_count: 10,
					eval_count: 5
				})
			});
		});

		await page.getByRole('button', { name: 'Compact now' }).click();

		await expect(successToast(page)).toBeVisible();

		// The synthetic summary card appears right after the last compacted message
		const summaryCard = page.getByTestId('compaction-summary');
		await expect(summaryCard).toBeVisible();
		await expect(summaryCard).toContainText(COMPACTION_SUMMARY);
		await expect(summaryCard).toContainText('4 earlier messages summarized');

		// The compacted messages stay visible (dimmed) for reference
		await expect(page.getByText('User question number 0')).toBeVisible();
		await expect(page.getByText('Assistant answer number 0')).toBeVisible();
		await expect(page.locator('article.article--out-of-context')).toHaveCount(4);
		// ...while the recent tail is rendered at full opacity
		await expect(
			page.locator('article.article--user', { hasText: 'User question number 2' })
		).not.toHaveClass(/article--out-of-context/);

		// The usage bar switches from the measured pre-compaction count to the
		// (smaller) working-set estimate
		await expect(contextUsage).not.toContainText('4.1k');

		// Canonical history is untouched and the compaction state is persisted
		const stored = await page.evaluate(() =>
			JSON.parse(window.localStorage.getItem('hollama-sessions') || '[]')
		);
		const session = stored.find((s: { id: string }) => s.id === SESSION_ID);
		expect(session.messages).toHaveLength(8);
		expect(session.messages[0].content).toContain('User question number 0');
		expect(session.compactionState).toMatchObject({
			boundaryIndex: 4,
			compactedMessages: 4,
			summary: COMPACTION_SUMMARY
		});

		// Restoring the full history clears the compaction state and the card
		await summaryCard.getByTitle('Restore full history').click();
		await expect(page.getByTestId('compaction-summary')).not.toBeVisible();
		await expect(contextUsage).toContainText('4.1k');
	});

	test('compaction request summarizes the uncovered prefix and keeps the recent tail', async ({
		page
	}) => {
		await page.goto(`/sessions/${SESSION_ID}`);
		await expect(contextUsage).toBeVisible();

		let capturedBody = '';
		await page.route('**/api/chat', async (route) => {
			capturedBody = route.request().postData() ?? '';
			await route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					model: MODEL_NAME,
					created_at: new Date().toISOString(),
					message: { role: 'assistant', content: COMPACTION_SUMMARY },
					done: true,
					done_reason: 'stop'
				})
			});
		});

		await page.getByRole('button', { name: 'Compact now' }).click();
		await expect(successToast(page)).toBeVisible();

		const parsed = JSON.parse(capturedBody);
		const transcript = parsed.messages.at(-1).content;
		// The transcript covers the compacted prefix (messages 0-3)...
		expect(transcript).toContain('User question number 0');
		expect(transcript).toContain('Assistant answer number 1');
		// ...and excludes the kept recent tail (messages 4-7)
		expect(transcript).not.toContain('User question number 2');
		expect(transcript).not.toContain('Assistant answer number 3');
		expect(parsed.messages[0].role).toBe('system');
	});
});
