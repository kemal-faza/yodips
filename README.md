# YoDips

YoDips is a single dashboard and REST API for your academic data at Universitas Diponegoro (Undip). You sign in through SSO (single sign-on), Undip's shared login. Your data then sits on two separate services:

- **Kulon**: Undip's Moodle-based course site, with assignments, quizzes, and materials.
- **SIAP**: Undip's academic information system, with your profile, study plan, grades, schedule, and attendance.

YoDips takes your signed-in session once and combines this data: Kulon assignments, class schedules, QR attendance scanning, your IRS (Isian Rencana Studi, the semester study plan), and your grades. Grades come as the KHS (Kartu Hasil Studi, the semester grade report) and the GPA (called IPK in SIAP).

The repository has four main parts:

| Part | Stack | What it does |
| --- | --- | --- |
| [`backend/`](backend) | NestJS + TypeScript | Core API: sign-in, Kulon/SIAP aggregation, encrypted sessions, push notifications |
| [`web/`](web) | Vue 3 + Vite + Tailwind + shadcn-vue | Web dashboard: GPA, academic charts, tasks, schedule, profile, notifications, device linking |
| [`mobile/`](mobile) | Kotlin Multiplatform + Compose Multiplatform | Android app and phone web app |
| [`extension/`](extension) | Chrome/Edge Manifest V3 (MV3, the Chromium extension format), TypeScript | The main way to sign in from a browser |

The Android app offers GPA and academic charts, courses, tasks, schedule, IRS, KHS, profile, notifications, and QR attendance scanning. The same code in `mobile/` builds two targets: the Android app and a WebAssembly PWA (progressive web app, which runs in the browser) that the web deployment serves at `/app/`.

## Contents

- [Use it without building](#use-it-without-building)
  - [Supported browsers](#supported-browsers)
- [How to sign in](#how-to-sign-in)
  - [On the web](#on-the-web)
  - [On Android](#on-android)
- [Developing locally](#developing-locally)
  - [Environment](#environment)
  - [Architecture notes](#architecture-notes)
- [API overview](#api-overview)
- [Deployment](#deployment)
- [Releasing](#releasing)
- [Security notes](#security-notes)
- [Contributing](#contributing)
- [License](#license)

## Use it without building

You do not need to build anything to use YoDips:

- **Web**: [sso.crunchy.my.id](https://sso.crunchy.my.id)
- **Browser extension**: [YoDips on the Chrome Web Store](https://chromewebstore.google.com/detail/eamfeldmafelalbkflomdjlfgfmifgic)
- **Android**: download the APK from [GitHub Releases](https://github.com/kemal-faza/yodips/releases). The install guide is in [`INSTALL.md`](INSTALL.md)

### Supported browsers

The extension targets Chromium (MV3). You can install it from the link above on Chrome, Edge, Brave, Opera, Vivaldi, and other Chromium browsers. On Edge, first turn on **Allow extensions from other stores** in `edge://extensions`. An official Edge Add-ons listing is planned. Firefox is not supported yet because its extension platform works differently.

## How to sign in

The same rule applies on every device: your password stays between you and Undip. You sign in yourself, on your own device, and YoDips only reuses the session that already exists. It never asks for or stores your credentials.

### On the web

1. Install the [YoDips extension](https://chromewebstore.google.com/detail/eamfeldmafelalbkflomdjlfgfmifgic).
2. Open [sso.crunchy.my.id](https://sso.crunchy.my.id), tick the consent checkbox (Terms of Service and Privacy Policy), and click **Login via Extension**.
3. Sign in with your Undip account in the tab that opens. This is the regular SSO page, including MFA when prompted.
4. Kulon and SIAP connect automatically, the tab closes, and your dashboard appears.

If a Kulon or SIAP session expires later, the app first tries to restore it through the extension without any clicks. If Undip asks you to sign in again, you have to do that yourself.

On a phone browser, the site redirects to the PWA at `/app/`. Sign in there by scanning a QR code or typing an 8-character code from a device that is already signed in (web dashboard, Perangkat page).

### On Android

1. Install the app from [Releases](https://github.com/kemal-faza/yodips/releases).
2. Open it and sign in once on the SSO screen inside the app.
3. Kulon and SIAP connect automatically and your dashboard appears.

After you sign in, push notifications arrive through Firebase Cloud Messaging (FCM). They cover new assignments, assignments due within 24 hours, and schedule changes.

## Developing locally

Each subproject stands alone. There is no root task runner.

```bash
# backend (NestJS) — http://localhost:3000
cd backend && npm install && npm run start:dev

# web (Vue 3) — http://localhost:5173
cd web && npm install && npm run dev

# extension (MV3 TS) — rebuilds into dist/ on change; load extension/ unpacked at chrome://extensions
cd extension && npm install && npm run dev
```

For the extension, run `npm run build` to produce the complete `dist/`. `npm run dev` only rebuilds on change and does not produce the popup page. Load the `extension/` folder, not `dist/`, because it holds `manifest.json`, which points into `dist/`. The extension talks to the production backend by default. For local work, set **Server API** in the extension popup to `http://localhost:3000`.

Mobile (Kotlin): open `mobile/` in Android Studio, or `cd mobile && ./gradlew :app:testDebugUnitTest && ./gradlew assembleDebug`.

Every subproject has its own test suite. CI runs on pull requests and on pushes to `main`, but skips pushes to `main` that only touch docs. It runs the backend, web, extension, and tools test suites. For mobile, CI only compiles the WebAssembly target and builds the release APK. The mobile unit tests run in the release workflow.

Run the tests that cover what you changed. [`CONTRIBUTING.md`](CONTRIBUTING.md) documents the commands and the testing pitfalls to know before you write a spec.

### Environment

Copy the templates and fill in your secrets:

```bash
cp backend/.env.example backend/.env
cp web/.env.example web/.env
```

The backend issues a JWT, a signed token that clients send with their requests. These are the most important backend variables:

| Variable | Meaning |
| --- | --- |
| `NODE_ENV` | Defaults to `production` (fail-closed). Set `development` or `test` locally to enable legacy auth/dev routes and the memory session store |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | Token signing secret (`openssl rand -hex 32`) and lifetime. Never commit it; placeholder/weak values are rejected in production |
| `CORS_ORIGIN` | Allowed frontend origins, comma-separated |
| `SESSION_BACKEND` | `memory` for dev/test, `redis` for production |
| `REDIS_URL` / `SESSION_ENC_KEY` / `SESSION_TTL_MS` | Redis session settings |
| `CACHE_TTL_MS` | Fallback upstream cache TTL (default 5 minutes) |
| `NOTIFICATIONS_ENABLED` / `FIREBASE_SERVICE_ACCOUNT_JSON` | FCM push notifications (production) |
| `MS_*`, `CDP_URL`, `SSO_LOGIN_URL` / `SSO_DASHBOARD_URL`, `CHROME_PROFILE_DIR` | Legacy OIDC (OpenID Connect) and session capture settings |

- When `SESSION_BACKEND=redis`, `REDIS_URL` and `SESSION_ENC_KEY` are required. `SESSION_TTL_MS` is optional and defaults to 7 days. Sessions and upstream data-cache envelopes are AES-256-GCM encrypted. Production requires `SESSION_BACKEND=redis`. For `rediss://`, the default remains compatible with Heroku Key-Value Store self-signed certificates (`rejectUnauthorized: false`); enable certificate verification explicitly with `REDIS_TLS_CA` (PEM string or path to a CA PEM file) or `REDIS_TLS_VERIFY=true` for a Redis endpoint with a publicly trusted CA.
- `CACHE_TTL_MS` is only the fallback. Each upstream resource has its own fixed TTL in `backend/src/cache/cache-policy.ts`, and changing this variable does not change those.
- The legacy OIDC/Capture settings are required only in development and test, and are omitted from the production runtime. `CHROME_PATH` is an optional browser override.

On the web side, `VITE_API_BASE_URL` points at the backend. `VITE_EXTENSION_ID` sets, at build time, the extension ID that the web app uses to detect the extension.

### Architecture notes

- SIAP data comes from the JSON API of SIAP's official app, plus page scraping where needed.
- Per-user sessions sit behind a small `SessionStore` interface: in-memory for dev, encrypted Redis for production. Restarting the backend while on `memory` logs everyone out.
- Upstream scrape results are cached per user (in Redis in production) so pages do not repeat expensive scrapes.
- Kulon/SIAP HTML and JSON parsers live in pure modules (`kulon-parse.ts`, `siap-parse.ts`) with no fetch dependencies, which makes them easy to test.
- The extension separates its state machine (pure TS in `extension/src/core/`) from the thin `chrome.*` adapter in `background.ts`.

## API overview

All routes in this section live under `/api`. These endpoints work without a valid JWT:

- `POST /auth/session/handoff`
- `POST /auth/refresh` (needs the `Bearer` header, but the token may be expired)
- `POST /auth/logout` (needs the `Bearer` header, but the token may be expired)
- `POST /auth/pair/consume` (redeems a device-linking code)

Everything else requires an `Authorization: Bearer <JWT>` header, except the dev/test routes described below the table. The table lists the main routes, not all of them.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/session/handoff` | Accept captured cookies, issue a JWT (rate-limited) |
| `POST` | `/auth/refresh` | Rotate the JWT |
| `GET` | `/auth/me` | Identity + validity of the SSO/Kulon/SIAP sessions |
| `GET` | `/kulon/courses` | Kulon courses with lecturer names merged in from SIAP |
| `GET` | `/kulon/assignments/all` | Every assignment and quiz, completed ones included |
| `GET` | `/kulon/assignments/:id/detail` | One assignment's details (requires `cmid`) |
| `GET` | `/kulon/courses/:id/content` | A course's materials |
| `GET` | `/siap/profile` · `/irs` · `/khs` | Profile, IRS, KHS with GPA |
| `GET` | `/siap/jadwal` · `/absen` · `/kehadiran/:id` | Class meetings, attendance summary, per-meeting history |
| `POST` | `/siap/kehadiran` | Proxy a scanned attendance QR to SIAP |
| `GET` | `/siap/lecturers` · `/notifications` | Lecturers per course code; SIAP notifications |
| `POST` | `/siap/notifications/:id/unread` | Forward SIAP's own `unread` action |
| `POST` | `/notifications/device` | Register a device's FCM token |

- `/auth/session/handoff` has no JWT guard by design.
- `/kulon/assignments/:id/detail` needs the query parameter `cmid`, the Kulon course module ID. Without it, the backend returns 404.
- GPA comes from SIAP's official KHS list data.
- `/siap/notifications/:id/unread` forwards to SIAP's own endpoint of that name. The web dashboard uses it to mark a notification as read.

`POST /auth/sso/capture` and `GET /auth/microsoft/*` are for dev/test only and are not registered in production. On the web, the extension is the real login path. There is no password-based login endpoint, and the backend never receives a password.

## Deployment

Production runs the backend on Heroku and the web app on Vercel. A push to `main` that passes CI deploys both automatically through `.github/workflows/deploy-backend.yml` and `deploy-web.yml`. Production requires `SESSION_BACKEND=redis` with `REDIS_URL` + `SESSION_ENC_KEY`. You must also register the custom domain on Heroku, or requests fail at Cloudflare with a 520. Runbooks are in `tools/deploy/`.

## Releasing

- **Extension**: `cd extension && npm run release <patch|minor|major>` bumps the version, builds, tests, and produces the zip for upload to the Chrome Web Store (and Edge Add-ons). Keep icons 16/32/48/128 in the zip. The store rejects submissions without them.
- **Mobile**: `node mobile/scripts/bump.mjs <X.Y.Z>` bumps `versionCode`/`versionName`.
- **Automatic**: pushing a `v*` tag runs `.github/workflows/release.yml`, which publishes a GitHub Release containing the signed APK, the extension zip, `mapping.txt`, and `SHA256SUMS.txt`. `mapping.txt` is the R8 mapping, used to decode obfuscated Android stack traces.

## Security notes

- Your password never reaches the backend.
- The backend always derives identity from the verified Kulon session, never from anything a client claims.
- JWTs carry server-side session references, not raw cookies.
- Sessions are encrypted at rest when Redis backs them.
- At runtime, the backend uses a CORS allowlist, helmet, and a global `ValidationPipe`.
- The dev/test Microsoft route checks the OIDC `state` value for CSRF protection.
- CI runs gitleaks and `npm audit`.

Found a vulnerability? Report it privately, as described in [`SECURITY.md`](SECURITY.md). Do not open a public issue for anything exploitable.

## Contributing

Bug reports, feature requests, and pull requests are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) has the setup steps, the per-subproject test commands, common pitfalls, and the conventions a PR is expected to follow. Everyone participating is asked to follow the [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © Kemal Faza

YoDips is an independent student project and is not affiliated with or endorsed by Universitas Diponegoro.
