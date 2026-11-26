import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('keeps mixed Chinese, emoji and symbols exact', async ({ app, screen }) => {
  await app.open();
  const composer = screen.getByRole('textbox');
  const draft = '中文 😀 𝄞 <>&" aBc';
  await composer.fill(draft);
  await expect(composer).toHaveValue(draft);
  await composer.clear();
  await expect(composer).toHaveValue('');
});
