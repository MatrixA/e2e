import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('keeps a three-line draft intact', async ({ app, screen }) => {
  await app.open();
  const composer = screen.getByRole('textbox');
  const draft = 'E2E 第一行\nE2E 第二行\nE2E 第三行';
  await composer.fill(draft);
  await expect(composer).toHaveValue(draft);
  expect(draft.split('\n')).toHaveLength(3);
  await composer.clear();
  await expect(composer).toHaveValue('');
});
