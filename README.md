# usevireo.dev

The source of [usevireo.dev](https://www.usevireo.dev): the homepage with the live playground, the docs, the changelog and the full playground for custom fields.

It is a static site with no build step. Open `index.html` in a browser, or serve the folder with any static file server.

| File | What |
|---|---|
| `index.html` | Homepage, including the "Try It Here" playground |
| `playground.html` | Full playground with custom fields |
| `changelog.html` | Dated changelog, every code release linked to its commit |
| `docs.html` | API design preview |
| `pg-core.js` | The decision engine, copied from [vireo-playground](https://github.com/Usevireo/vireo-playground) |
| `auth.js`, `auth-config.js` | Sign in through Supabase Auth. The key in `auth-config.js` is the public anon key |
| `vercel.json` | Clean URLs on Vercel |

The engine itself is developed and tested in [Usevireo/vireo-playground](https://github.com/Usevireo/vireo-playground) (MIT). `pg-core.js` here is a copy of `src/vireo-decide.js` from that repository.

## $VIREO

The Vireo community token on Robinhood Chain. Contract: `0x1db2985a29fcd16a6c70f1c9f169440bd299bddf`. Always check it against [usevireo.dev](https://www.usevireo.dev/#token) before interacting with it. Nothing here is financial advice.

Public build record: [Vireo on HEY Research Lab](https://heyresearch.xyz/project/vireo).
