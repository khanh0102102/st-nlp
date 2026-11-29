# Authentication & Session Security Baseline

**Trạng thái:** Implemented in branch feature/citizen-auth-profile; pending CI and review. Live Google OIDC remains UNVERIFIED until real provider credentials and a browser flow are tested.

## Authentication authority

- Backend session validation and role checks are authoritative. Frontend guards are only presentation.
- Staff access requires an existing ACTIVE account with ADMIN or RECEIVER role and a valid Argon2id password.
- Staff provisioning remains an internal CLI/operator workflow. It is not exposed as a public registration endpoint.
- Google OIDC only creates a new account with the CITIZEN role. Google email is never used as the stable account key and is never used for automatic account linking.
- Google account lookup uses the provider pair `auth_provider=GOOGLE` and `provider_subject=sub`; the unique database index protects this pair.

## Google OIDC validation

Authlib 1.9.10 is configured with Google's discovery metadata, `openid email profile` scope and PKCE S256. The authorization redirect creates and stores an unpredictable state and nonce. The callback delegates state/code/ID-token signature, issuer, audience, expiry and nonce processing to Authlib, then performs explicit application checks for:

- issuer is `https://accounts.google.com` or `accounts.google.com`;
- audience contains the configured client ID and `azp` matches when required;
- a stable, non-empty ASCII subject of at most 255 characters exists;
- email is present and `email_verified is true`;
- nonce equals the value held in the signed OAuth session for that state;
- ID token `iat` and `exp` are valid.

Invalid, missing or mismatched state/nonce and invalid claims reject the callback and create a failure audit event. The browser callback returns a 303 redirect to the SPA login route with a fixed allow-listed auth_error code; raw provider error descriptions and authentication artifacts are never copied into the redirect URL. Provider initialization failure uses the same safe route. Successful callback returns a 303 redirect to /citizen and sets the HttpOnly session cookie.

Real Google login remains **UNVERIFIED** until valid client credentials, redirect URI and a live browser/provider flow are configured and tested. Mocked CI tests are not evidence of a live Google sign-in.

## Session lifecycle policy

This baseline intentionally implements **one active session per account** because no session table or per-session server-side store is approved.

- Session cookie is signed and time-limited (8 hours), and contains user ID, session version and a random nonce.
- Every protected request reloads the user from PostgreSQL and checks ACTIVE status and that the signed session version matches the current user row.
- Successful staff/Google login increments the version before issuing a new cookie, invalidating all earlier cookies for that account.
- Logout increments the version and clears the browser cookies, invalidating all existing sessions for that account.
- A database trigger increments the version whenever `role_codes` or `account_status` changes. Role changes therefore require re-authentication; disabled/suspended accounts are rejected immediately.
- CSRF tokens are signed, expire after one hour, and are bound to both user ID and session version.

The migration adds only three columns to `users`: `session_version`, `failed_login_attempts` and `login_locked_until`. It does not add session, permission or audit tables. Current cookies without a version are intentionally rejected after deployment, requiring users to sign in again.

## Brute-force protection

- Known staff accounts accumulate failed login attempts in PostgreSQL. Five consecutive failures trigger a 15-minute account lock. A successful login resets the counter and lock.
- Staff login is also limited to 20 attempts per source IP per 15 minutes in the current process.
- Google OAuth start/callback is limited to 30 attempts per source IP per 15 minutes in the current process.
- The process-local IP limiter reads `X-Real-IP` only because the current Docker topology keeps the API container private and `docker/nginx.conf` overwrites that header with Nginx's `$remote_addr`. It does not trust client `X-Forwarded-For`. If the API is later exposed directly or placed behind a different proxy, the trusted-proxy boundary must be reconfigured before relying on this value.
- The process-local IP limiter resets on restart and is not shared across multiple workers/instances. For horizontally scaled production deployments, configure a trusted edge rate limit or shared Redis-backed limiter.

## CSRF, Origin and cookie policy

- Cookie-authenticated POST/PUT/PATCH/DELETE requests require an Origin exactly matching the configured CORS allow-list, and a valid signed CSRF cookie/header pair.
- Staff login requires an allowed Origin. Google callback relies on the OIDC state/nonce binding.
- Session cookie: HttpOnly, Secure outside local development, SameSite=Lax, Path=/, 8-hour expiry.
- CSRF cookie: readable by the browser client for double-submit, Secure outside local development, SameSite=Strict, Path=/, one-hour expiry.
- OAuth transient state cookie: signed by Starlette SessionMiddleware, HttpOnly and SameSite=Lax, 10-minute expiry, Secure outside local development (the isolated CI test harness is exempt).

## Audit and operations

Staff/Google login success/failure and logout remain covered by the ADR-0004 JSONL audit sink. Audit details contain reason codes, provider and coarse outcome only; they do not contain passwords, ID/access tokens, authorization codes, OAuth state/nonce, email addresses or raw request bodies.

Rate-limit failures and disabled-account failures are also audited. Staff account creation remains internal via the existing provisioning CLI.

## Test scope and remaining verification

CI tests cover mocked Google OIDC success/failure, state and nonce rejection, unverified email, issuer/audience/time claims, stable subject mapping, no self-assigned staff role, session expiry/rotation/revocation, logout, account disable, role change, CSRF/Origin, cookie flags, rate limiting and account lockout.

A successful mocked callback validates application logic only. Live Google credentials and production multi-instance rate limiting remain operator verification items.
