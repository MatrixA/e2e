import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('refills the composer after a clear, keeping input usable', async ({ app, screen }) => {
  await app.open();
  const composer = screen.getByRole('textbox');
  await composer.fill('E2E first draft');
  await expect(composer).toHaveValue('E2E first draft');
  await composer.clear();
  await expect(composer).toHaveValue('');
  await composer.fill('E2E second draft');
  await expect(composer).toHaveValue('E2E second draft');
  await composer.clear();
  await expect(composer).toHaveValue('');
});
