import { expect } from 'e2e';
import { test } from '../../../dist/index.js';

test('attaches to the running WinForms window without launching it', async ({ app, screen, desktop }) => {
  await app.open();
  expect((await desktop.window()).title).toBe('e2e smoke');

  const name = screen.getByTestId('NameField');
  await expect(name).toBeVisible();
  await name.fill('Ada');
  await expect(name).toHaveValue('Ada');

  const agree = screen.getByRole('checkbox', { name: 'I agree' });
  await expect(agree).not.toBeChecked();
  await agree.check();
  await expect(agree).toBeChecked();

  await screen.getByRole('button', { name: 'Greet' }).click();
  await expect(screen.getByText('Hello, Ada!')).toBeVisible();

  // No Alt+F4: the engine attached to this app and must leave it running.
});
