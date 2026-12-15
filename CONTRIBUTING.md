# Contributing to procglass

Contributions, bug reports, and ideas are welcome!

## Local Development

Requirements: Linux with `/proc` and `/sys`, plus **Node.js 24+**.

```bash
npm install
npm run dev
```

- Frontend (`src/`): Vite dev server on `http://localhost:5173` (proxies `/api` to Hono on `127.0.0.1:3001`).
- Backend (`server/`): Hono on Node with native TypeScript execution (`node --watch`).

## Before Opening a Pull Request

1. Keep every metric grounded in **real Linux kernel / system data** — never fabricate fallback values.
2. Run both strict type checking and a production build:
   ```bash
   npm run typecheck
   npm run build
   ```
3. Avoid adding dependencies that require native C++ compilation or npm install scripts.
4. Keep the UI dark-first, responsive on mobile, using `tabular-nums` on numbers, and honoring `prefers-reduced-motion`.
