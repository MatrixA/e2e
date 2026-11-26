import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('fills and clears the composer without sending', async ({ app, screen }) => {
  await app.open();
  const composer = screen.getByRole('textbox');
  await expect(composer).toBeVisible();
  await composer.fill('E2E attach + CDP smoke');
  await expect(composer).toHaveValue('E2E attach + CDP smoke');
  await composer.clear();
  await expect(composer).toHaveValue('');
});
