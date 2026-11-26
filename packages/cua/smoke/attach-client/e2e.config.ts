import type { E2EConfig } from 'e2e';
import { cua } from '../../dist/index.js';

/** Attaches to the Lumi client the bridge installed and logged in, page over CDP. */
export default {
  targets: [
    {
      name: 'lumi-client',
      engine: cua({ window: '同花顺AI', attach: true, cdp: { port: 9222 } }),
      app: { bundleId: 'lumi.exe' },
    },
  ],
  workers: 1,
} satisfies E2EConfig;
