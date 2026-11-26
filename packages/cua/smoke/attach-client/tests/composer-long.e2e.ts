import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('keeps a 1200-character draft untruncated', async ({ app, screen }) => {
  await app.open();
  const composer = screen.getByRole('textbox');
  const draft = 'E2E-0123456789'.repeat(100);
  await composer.fill(draft);
  await expect(composer).toHaveValue(draft);
  await composer.clear();
  await expect(composer).toHaveValue('');
});
