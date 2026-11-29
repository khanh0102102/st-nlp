# Frontend Foundation

Frontend stack: React 19, TypeScript strict mode, Vite and React Router. Authentication
is delegated to the existing FastAPI cookie-session endpoints. The SPA does not create
or persist its own access token. A CSRF expiry response is handled by refreshing the
Backend token through the existing session and retrying that unsafe request once.

## Docker-only development

Start the frontend development container:

```sh
docker compose --profile development up --build -d frontend-dev
```

Open `http://localhost:5173`. The development server can start without the API
container; API calls use the Vite proxy and will become available when the API service
is running. The default proxy target is `http://api:8000` on the Compose network.

Start the backend and database in another terminal when API integration is required:

```sh
docker compose up -d db api
```

For a different API address, configure `VITE_DEV_PROXY_TARGET`. For an API hosted
on another origin, configure `VITE_API_BASE_URL` and ensure the Backend CORS allow-list
includes the exact frontend origin.

## Dependencies and checks

For deterministic installs, generate and commit `frontend/package-lock.json` from
the Node 26 container. The current feature branch does not yet track that generated
file; CI generates it in the runner and uploads it as the `frontend-package-lock`
artifact. Until the lockfile is committed, Docker builds fall back to `npm install`
on a fresh clone and use `npm ci` when the lockfile is present. When changing
Frontend dependencies, update the lockfile inside the Node 26 container:

```sh
docker compose --profile tools run --rm --no-deps frontend-lockfile
```

Run frontend type-checking, lint and unit tests in the Node 26 container:

```sh
docker compose --profile test run --rm --no-deps frontend-test
```

Build the production SPA image:

```sh
docker compose build web
```

The production Nginx container serves the SPA and proxies `/api/` and `/health/`
to the Backend. No Node.js or npm installation is required on the host.

## Current route foundation

- `/`: shared foundation landing page and API readiness indicator.
- `/login`: shared Google OIDC sign-in entry point.
- `/citizen/*`: protected by an authenticated `CITIZEN` session.
- `/admin/*`: protected by an authenticated `RECEIVER` or `ADMIN` session.
- `/forbidden`: role mismatch.
- Unknown paths: not found.

Citizen business pages and Admin business modules are intentionally not included in
this foundation milestone.
