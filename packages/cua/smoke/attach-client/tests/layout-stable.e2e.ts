import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('keeps the window layout while the composer fills and clears', async ({ app, screen, desktop }) => {
  await app.open();
  const before = await desktop.window();
  const composer = screen.getByRole('textbox');
  await composer.fill('E2E layout probe '.repeat(20).slice(0, 300));
  await expect(composer).toBeVisible();
  await composer.clear();
  await expect(composer).toHaveValue('');
  const after = await desktop.window();
  expect(after.title).toBe(before.title);
  expect(after.bounds?.width).toBe(before.bounds?.width);
  expect(after.bounds?.height).toBe(before.bounds?.height);
  await expect(composer).toBeVisible();
});
