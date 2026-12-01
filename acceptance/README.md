# Solid acceptance

The recipe scenario uses real Solid login, a private Pod write, an independent shared-reader check and a clean browser context. The normal development and production checks start the application locally.

Set `ACCEPTANCE_URL=https://umai.pondersource.com` to exercise the deployed application instead. The test still starts a disposable localhost Community Solid Server and uses the pinned recipes reader from the workflow. Use Node 22 for the app build and Playwright. Install the app and `acceptance` dependencies, Playwright's Chromium, and the same shared recipes reader checked out by the workflow before running `npm --prefix acceptance test`. The older Jest suite (`npm test` from the repository root) still uses the Node version in `.nvmrc` for its legacy JSON-LD dependency.

The live publication scenario also checks the public client ID and redirect URI, root assets, direct recipe navigation and any registered service-worker scopes. The workflow runs both scenarios after deployment. No personal Pod or account is used.

## Atomic cookbook

Run `npm run build:atomic` and `npm --prefix acceptance run test:atomic` to exercise the Atomic module in an opaque sandbox with a test store. The Pages workflow stages the module and its SHA-256 integrity value under `/atomic/`. It also keeps the original module available for existing installs.
