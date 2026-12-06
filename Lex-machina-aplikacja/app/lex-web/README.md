# Lex Machina Local Web UI

Browser UI for the local Lex runtime.

## Start

Terminal 1:

```bash
cd app/lex-runtime
npm install
npm start
```

Terminal 2:

```bash
cd app/lex-web
npm install
npm run dev
```

Open:

`http://127.0.0.1:5173`

The browser receives no provider credentials and no Lex `SKILL.md` prompt bodies.
Provider model discovery is performed by the local runtime at `127.0.0.1:4317`.

Optional development override:

```bash
VITE_LEX_API_BASE=http://127.0.0.1:4317 npm run dev
```

Do not place API keys in `VITE_*` variables. Vite variables are browser-visible.

## Interface structure

- `src/ui/theme/tokens.css` sets spacing, radii, control sizes, typography and page width. The colour palettes live beside it in `theme.css`.
- `src/ui/primitives` provides the interaction controls. Buttons and pop-up choices use Base UI. Specialized inputs and disclosures keep native browser semantics.
- `src/ui/layout` owns page frames, headings, panels and data tables. Pass content, actions and accessible labels as props. Keep column-specific widths and document formatting in the feature.
- `src/features` groups screens, components and tests by task, including cases, chat, documents and billing. `src/app` composes navigation, services and the workspace shell.

Run `npm test` to check the components, theme and feature behavior. After changing translated strings or moving screens, run `node scripts/i18n-status.mjs` to refresh the translation inventory.
