# GPU Job Broker — Angular client

Standalone-component Angular app (signals, zoneless) showing the queue, nodes, cost report and trace replay.
It polls the broker API every 2 seconds.

- `npm start` — dev server on http://localhost:4200, proxying `/api` to the broker on :3000 (`proxy.conf.json`).
- `npm run build` — production build into `dist/client/browser`, which the broker serves at http://localhost:3000.

Layout: `src/app/core` (API client, models, polling store) and `src/app/components` (one file per panel).
