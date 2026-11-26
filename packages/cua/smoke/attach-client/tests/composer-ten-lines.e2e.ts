import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('keeps a ten-line draft with its line breaks', async ({ app, screen }) => {
  await app.open();
  const composer = screen.getByRole('textbox');
  const draft = Array.from({ length: 10 }, (_, i) => `E2E line ${String(i + 1)}`).join('\n');
  await composer.fill(draft);
  await expect(composer).toHaveValue(draft);
  expect(draft.split('\n')).toHaveLength(10);
  await composer.clear();
  await expect(composer).toHaveValue('');
});
