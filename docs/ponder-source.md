# Ponder Source distribution

The production build targets https://umai.pondersource.com. GitHub Pages must be configured to deploy through Actions, and DNS must resolve the hostname to Ponder Source's Pages service. The app is not considered deployed until that URL and its Solid login have been verified.

CI runs the same Playwright recipe acceptance scenario against the development server and a production build. It signs into a disposable Community Solid Server account, imports a recipe through the UI, observes a successful Pod write, verifies anonymous access is rejected, and reads it through the shared recipes parser after signing in from a fresh browser context. Traces are retained on failure.

The recipes parser is checked out from Ponder Source data-modules at a pinned revision. Runtime storage still uses Soukai Solid. This is interoperability coverage, not a completed runtime module migration. The shared recipes module currently lacks writes, discovery, history and image handling; those must be added without losing existing fields before replacing the runtime.

remoteStorage.js's Solid backend currently stores remoteStorage-format data on a Pod. For a Solid Pod, Umai therefore does not use that format: it reads and writes the native Schema.org RDF documents through the module's authenticated fetch.

Solid Memo is maintained by a separate worker. New module names/scopes need Michiel's sign-off.

## Recipes in a Solid Pod

Umai opens the recipes that the Pod's type index registers and edits those documents, so other Solid apps see the changes. In an empty Pod it creates a cookbook and registers it. Sharing a recipe changes who can read the document itself.

Earlier versions imported a copy into `recipes/_rs/` and edited that. A Pod that already holds such a copy with a cookbook in it keeps using it, and its originals stay as they were. Umai cannot move a copy back yet.

`acceptance/native.spec.cjs` and `acceptance/recipe.spec.cjs` test both cases against a local Community Solid Server.
