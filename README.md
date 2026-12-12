# clearvault-hackathon

Built on the React + TypeScript + Vite template.

## Run

```bash
npm install
npm run dev:all   # Vite on http://localhost:5173 + clearvault-backend on :8787 (Ctrl+C stops both)
```

On first run `dev:all` creates `clearvault-backend/.env` from `.env.example` with `MOCK_MODE=true` (simulated ACRCloud results, no keys needed) and installs the backend's dependencies. For real ACRCloud scans, set `MOCK_MODE=false` and the `ACR_*` keys in that `.env` (git-ignored). `npm run dev` still starts Vite alone.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
