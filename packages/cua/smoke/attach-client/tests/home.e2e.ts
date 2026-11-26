import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('attaches to the running client and shows the chat home', async ({ app, screen, desktop }) => {
  await app.open();
  const window = await desktop.window();
  expect(window.title).toContain('同花顺AI');
  expect(window.bounds?.width ?? 0).toBeGreaterThan(800);
  expect(window.bounds?.height ?? 0).toBeGreaterThan(600);
  await expect(screen.getByRole('textbox')).toBeVisible();
  expect((await desktop.windows()).length).toBeGreaterThanOrEqual(1);
});
