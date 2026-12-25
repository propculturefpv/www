# Prop Culture Flight Club

Website for **Prop Culture Flight Club** — a Colorado-based FPV drone community of builders, engineers, and pilots that brings all ages together through drone design, building, coding, and flight.

Live at [propculturefpv.com](https://propculturefpv.com). Built with [Astro](https://astro.build) and deployed to Cloudflare Workers.

## Stack

- **Astro 6** with the Cloudflare adapter (SSR on Cloudflare Workers)
- **Tailwind CSS 4** via `@tailwindcss/vite`
- **Alpine.js** for light client-side interactivity
- **Sharp** for build-time image optimization

## Project structure

```
.
├── astro.config.mjs      # Astro + adapter + integrations
├── wrangler.jsonc        # Cloudflare Worker config
├── public/               # Static assets served as-is
└── src/
    ├── assets/           # Images optimized at build time
    ├── components/       # .astro components (Layout, Nav, etc.)
    ├── pages/            # File-based routes
    └── styles/           # Global styles
```

## Commands

Run from the project root:

| Command              | Action                                                |
| :------------------- | :---------------------------------------------------- |
| `npm install`        | Install dependencies                                  |
| `npm run dev`        | Start the local dev server at `localhost:4321`        |
| `npm run build`      | Build the production site to `./dist/`                |
| `npm run preview`    | Build and run locally via `wrangler dev`              |
| `npm run deploy`     | Build and deploy to Cloudflare Workers                |
| `npm run cf-typegen` | Regenerate `worker-configuration.d.ts` from bindings  |

## License

Copyright (c) 2026 Nicholas Young. The code and writing are licensed under
[CC BY-NC-SA 4.0](LICENSE): share and adapt them with credit, not for
commercial use, and under the same license. The club's name, logos, photos and
videos are not included. See [NOTICE.md](NOTICE.md).
