import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('attaches to the running Lumi client and fills its composer over CDP', async ({ app, screen, desktop }) => {
  await app.open();
  const window = await desktop.window();
  expect(window.title).toContain('同花顺AI');
  expect(window.bounds?.width ?? 0).toBeGreaterThan(200);

  const composer = screen.getByRole('textbox');
  await expect(composer).toBeVisible();
  await composer.fill('E2E attach + CDP smoke');
  await expect(composer).toHaveValue('E2E attach + CDP smoke');
  await composer.clear();
  await expect(composer).toHaveValue('');
});
