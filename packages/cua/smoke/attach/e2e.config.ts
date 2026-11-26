/**
 * A live attach smoke: the WinForms window from `smoke/form.ps1` is already
 * running (start it with `smoke/start-form.ps1`), and this target drives it
 * without launching or closing it.
 */
import type { E2EConfig } from 'e2e';
import { cua } from '../../dist/index.js';

export default {
  targets: [
    {
      name: 'winforms-attach',
      engine: cua({ window: 'e2e smoke', attach: true }),
      app: { bundleId: 'powershell.exe' },
    },
  ],
  workers: 1,
} satisfies E2EConfig;
