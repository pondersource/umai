# Notes on Umai

What is specific to this app. The rules that all our forks share are in
[AGENTS.md](AGENTS.md).

- **Upstream:** [NoelDeMartin/umai](https://github.com/NoelDeMartin/umai), with
  its own
  [contribution guide](https://github.com/NoelDeMartin/umai/blob/main/CONTRIBUTING.md)
- **Live site:** <https://umai.pondersource.com>, published on every push to
  `main` (`.github/workflows/solid-acceptance.yml`)
- **Translations:** see
  [docs/contribute-translations.md](docs/contribute-translations.md)

## Checks

Run `npm ci` with the Node.js version that `.github/workflows/ci.yml` uses.

- `npm run lint`
- `npm test`
- `npm run build`
- `npm --prefix acceptance test` for syncing and the Atomic version;
  `.github/workflows/solid-acceptance.yml` shows the setup
- `npm --prefix acceptance run test:stub` runs only the browser tests that
  replace rs.js with [acceptance/rs-stub](acceptance/rs-stub/README.md). They
  need no storage server

## Changes from other devices

`src/services/ConflictsService.ts` follows the change events of rs.js and
synchronizes when a recipe changed elsewhere. Synchronizing merges what both
devices did, using the history that Umai keeps in each recipe. A notice offers
to put back what this device lost, for example when both changed the name.

A Solid Pod with the original documents (see `nativeSolid` in
`public/storage/start.js`) has no change events, so there the same happens with
the next synchronization.
