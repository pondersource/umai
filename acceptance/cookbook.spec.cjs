// The app on the stand-in for rs.js, so without a storage server. recipe.spec.cjs uses the real one.
const { test: base, expect } = require('@playwright/test');
const { fixtures } = require('./rs-stub/playwright.cjs');

const test = base.extend(fixtures).extend({
    // Nothing outside the app and the stand-in is reachable.
    context: async ({ context, storage }, use) => {
        await blockOutside(context, storage);
        await use(context);
    },
    newDevice: async ({ newDevice, storage }, use) => {
        await use(async options => {
            const page = await newDevice(options);
            await blockOutside(page.context(), storage);
            return page;
        });
    },
});
test.use({ rsScript: '**/storage/rs.js', serviceWorkers: 'block' });
test.skip(!!process.env.ACCEPTANCE_URL, 'Tests the local build');

function blockOutside(context, storage) {
    return context.route(
        url => /^http/.test(url.protocol) && url.hostname !== 'localhost' && !url.href.startsWith(storage.href),
        route => route.abort(),
    );
}

/** The button in the header that tells whether the app is synced. */
const cloudStatus = (page, text) => page.getByRole('status').filter({ hasText: text });
const recipeLink = (page, name) => page.getByRole('link', { name, exact: true });

/** The RDF statements of a saved recipe, or undefined when it is not in the storage. */
function saved(storage, slug) {
    const url = 'https://recipes.storage.pondersource.invalid/cookbook/' + slug;
    return storage.paths('/recipes/_rs/resources/').map(path => storage.json(path)).find(record => record.url === url)
        ?.resource.triples?.join('\n');
}

const createCookbook = page => page.getByRole('button', { name: 'Continue', exact: true }).click();

async function createRecipe(page, name, ingredient) {
    await page.getByRole('link', { name: 'Create from scratch', exact: true }).click();
    await page.getByLabel('Recipe name').fill(name);
    await page.getByRole('button', { name: 'Add ingredients', exact: true }).click();
    await page.getByLabel('Recipe ingredient #1').fill(ingredient);
    await page.getByRole('button', { name: 'Create recipe', exact: true }).click();
    await expect(recipeLink(page, name)).toBeVisible();
}

async function connect(page, storage) {
    await page.getByRole('button', { name: 'RemoteStorage', exact: true }).click();
    await page.getByPlaceholder('user@provider.com').fill(storage.userAddress);
    await page.locator('button.rs-connect').click();
    await expect(page.locator('.rs-widget')).toHaveClass(/rs-state-connected/);
    // With the real rs.js the login leaves the app and comes back, so the app starts again.
    await page.reload();
}

async function syncNow(page) {
    await cloudStatus(page, 'online').click();
    await page.getByRole('button', { name: 'Synchronize now', exact: true }).click();
}

test('a recipe is saved, edited and removed in the storage', async ({ page, storage }) => {
    await page.goto('/');
    await createCookbook(page);
    await createRecipe(page, 'Ramen', 'Broth');
    await expect.poll(() => saved(storage, 'ramen')).toContain('<https://schema.org/name> "Ramen"');
    expect(saved(storage, 'ramen')).toContain('<https://schema.org/recipeIngredient> "Broth"');

    await recipeLink(page, 'Ramen').click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Recipe ingredient #1').fill('Miso broth');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('main').getByText('Miso broth', { exact: true })).toBeVisible();
    await expect.poll(() => saved(storage, 'ramen')).toContain('<https://schema.org/recipeIngredient> "Miso broth"');

    // While the page changes, the old and the new one can both be there.
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    await expect(edit).toHaveCount(1);
    await edit.click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Yes, delete recipe', exact: true }).click();
    await expect(page.getByText('Create your first recipe')).toBeVisible();
    await expect.poll(() => saved(storage, 'ramen')).not.toContain('Ramen');
});

test('recipes appear on another device, and changes there come back', async ({ page, storage, newDevice }) => {
    await page.goto('/');
    await createCookbook(page);
    await createRecipe(page, 'Pisto', 'Tomatoes');
    await expect.poll(() => saved(storage, 'pisto')).toContain('Tomatoes');

    const other = await newDevice();
    await other.goto('/');
    await recipeLink(other, 'Pisto').click();
    await other.getByRole('button', { name: 'Edit', exact: true }).click();
    await other.getByLabel('Recipe ingredient #1').fill('Ripe tomatoes');
    await other.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => saved(storage, 'pisto')).toContain('Ripe tomatoes');

    await syncNow(page);
    await recipeLink(page, 'Pisto').click();
    await expect(page.getByRole('main').getByText('Ripe tomatoes', { exact: true })).toBeVisible();
});

test('a recipe made offline is saved when the connection is back', async ({ page, storage }) => {
    await page.goto('/');
    await createCookbook(page);
    await expect(cloudStatus(page, 'online')).toBeVisible();
    storage.offline = true;
    await createRecipe(page, 'Train sandwich', 'Bread');
    await expect(cloudStatus(page, 'Syncing is up to date')).toBeVisible();
    await page.reload();
    await expect(recipeLink(page, 'Train sandwich')).toBeVisible();
    expect(saved(storage, 'train-sandwich')).toBeUndefined();
    storage.offline = false;
    await storage.notify();
    expect(saved(storage, 'train-sandwich')).toContain('Bread');
});

test('a public link can be opened until the public copy is removed', async ({ page, storage }) => {
    await page.goto('/');
    await createCookbook(page);
    await createRecipe(page, 'Hummus', 'Chickpeas');
    await expect.poll(() => saved(storage, 'hummus')).toContain('Chickpeas');
    expect(storage.paths('/public/')).toEqual([]);

    await recipeLink(page, 'Hummus').click();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('button', { name: 'Create public link', exact: true }).click();
    await expect.poll(() => storage.paths('/public/recipes/').map(path => String(storage.read(path))).join()).toContain('Chickpeas');
    await page.getByRole('button', { name: 'Remove public copy', exact: true }).click();
    await expect.poll(() => storage.paths('/public/')).toEqual([]);
    expect(saved(storage, 'hummus')).toContain('Chickpeas');
});

test('logging out clears the device, and the recipes return with the connection', async ({ page, storage }) => {
    await page.goto('/');
    await createCookbook(page);
    await createRecipe(page, 'Gazpacho', 'Cucumber');
    await expect.poll(() => saved(storage, 'gazpacho')).toContain('Cucumber');

    await cloudStatus(page, 'online').click();
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await page.getByRole('dialog').filter({ hasText: 'Are you sure?' }).getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(page.getByText('How would you like to begin?')).toBeVisible();
    await expect(recipeLink(page, 'Gazpacho')).toHaveCount(0);
    expect(saved(storage, 'gazpacho')).toContain('Cucumber');

    await page.getByRole('button', { name: 'Connect your storage', exact: true }).click();
    await page.getByRole('button', { name: 'Connect storage', exact: true }).click();
    await connect(page, storage);
    await expect(recipeLink(page, 'Gazpacho')).toBeVisible();
});

test.describe('without a connection', () => {
    test.use({ connected: false });

    test('a recipe made before connecting moves to the storage', async ({ page, storage }) => {
        await page.goto('/');
        await page.getByRole('button', { name: 'Create your first recipe', exact: true }).click();
        await createRecipe(page, 'Paella', 'Rice');
        expect(storage.paths()).toEqual([]);

        await cloudStatus(page, 'disconnected').click();
        await page.getByRole('dialog').getByRole('button', { name: 'Connect storage', exact: true }).click();
        await connect(page, storage);
        await createCookbook(page);
        await expect.poll(() => saved(storage, 'paella')).toContain('Rice');
        await expect(recipeLink(page, 'Paella')).toHaveCount(1);
    });

    test('the storage widget makes room for the app on a laptop screen', async ({ page, storage }) => {
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.goto('/');
        await expect(page.getByRole('button', { name: 'RemoteStorage', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Create your first recipe', exact: true }).click();
        await createRecipe(page, 'Paella', 'Rice');

        // It still opens from the app.
        await cloudStatus(page, 'disconnected').click();
        await page.getByRole('dialog').getByRole('button', { name: 'Connect storage', exact: true }).click();
        await connect(page, storage);
        await createCookbook(page);
        await expect(page.locator('.rs-widget')).toHaveClass(/rs-closed/);
        // While the recipe moves to the storage, it can show twice.
        await expect.poll(() => saved(storage, 'paella')).toContain('Rice');
        await expect(cloudStatus(page, 'online')).toBeVisible();
        await expect(recipeLink(page, 'Paella')).toHaveCount(1);
        await recipeLink(page, 'Paella').click();
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Yes, delete recipe', exact: true })).toBeVisible();
    });
});

test.describe('changes on two devices', () => {
    let other;

    const useMine = page => page.getByRole('button', { name: 'Use my version', exact: true });
    const dismiss = page => page.getByRole('button', { name: 'Dismiss', exact: true });
    const main = page => page.getByRole('main');

    /** Keeps a device from reaching the storage, without affecting the other device. */
    const goOffline = page => page.evaluate(() => { window.ponderStorage.rs.startSync = async () => undefined; });
    const goOnline = page => page.evaluate(() => {
        delete window.ponderStorage.rs.startSync;
        return window.ponderStorage.rs.startSync();
    });

    async function openForm(page) {
        const edit = page.getByRole('button', { name: 'Edit', exact: true });
        await expect(edit).toHaveCount(1);
        await edit.click();
    }

    async function edit(page, label, value) {
        await openForm(page);
        await page.getByLabel(label).fill(value);
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(1);
        await expect(main(page).getByText(value, { exact: true }).first()).toBeVisible();
        await expect(cloudStatus(page, 'online')).toBeVisible();
    }

    async function deleteRecipe(page) {
        await openForm(page);
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await page.getByRole('button', { name: 'Yes, delete recipe', exact: true }).click();
        await expect(page.getByText('Create your first recipe')).toBeVisible();
        await expect(cloudStatus(page, 'online')).toBeVisible();
    }

    test.beforeEach(async ({ page, storage, newDevice }) => {
        await page.goto('/');
        await createCookbook(page);
        await createRecipe(page, 'Pisto', 'Tomatoes');
        await expect.poll(() => saved(storage, 'pisto')).toContain('Tomatoes');
        other = await newDevice();
        await other.goto('/');
        for (const device of [page, other]) await recipeLink(device, 'Pisto').click();
    });

    test('a change shows at once, also in an open form', async ({ page, storage }) => {
        await openForm(page);
        await page.getByLabel('Recipe name').fill('Pisto manchego');
        await edit(other, 'Recipe ingredient #1', 'Ripe tomatoes');

        await expect(page.getByLabel('Recipe ingredient #1')).toHaveValue('Ripe tomatoes');
        await expect(page.getByLabel('Recipe name')).toHaveValue('Pisto manchego');
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await expect.poll(() => saved(storage, 'pisto')).toContain('<https://schema.org/name> "Pisto manchego"');
        expect(saved(storage, 'pisto')).toContain('<https://schema.org/recipeIngredient> "Ripe tomatoes"');

        await expect(main(other).getByText('Pisto manchego', { exact: true }).first()).toBeVisible();
        await expect(dismiss(page)).toHaveCount(0);
        await expect(dismiss(other)).toHaveCount(0);
    });

    test('an edit that was replaced elsewhere can be put back', async ({ page, storage }) => {
        await goOffline(page);
        await edit(page, 'Recipe name', 'Pisto de la abuela');
        await edit(other, 'Recipe name', 'Pisto *manchego*');
        await expect.poll(() => saved(storage, 'pisto')).toContain('Pisto *manchego*');
        await goOnline(page);

        await expect(page.getByText('Pisto *manchego* was also changed on another device. That version is shown now.')).toBeVisible();
        await expect(main(page).getByText('Pisto *manchego*', { exact: true }).first()).toBeVisible();
        await expect.poll(() => saved(storage, 'pisto')).toContain('<https://schema.org/name> "Pisto *manchego*"');
        await expect(dismiss(other)).toHaveCount(0);

        // On a phone, the storage widget must not cover the notice.
        await page.setViewportSize({ width: 390, height: 844 });
        await useMine(page).click();
        await expect(useMine(page)).toHaveCount(0);
        await expect(main(page).getByText('Pisto de la abuela', { exact: true }).first()).toBeVisible();
        await expect.poll(() => saved(storage, 'pisto')).toContain('<https://schema.org/name> "Pisto de la abuela"');
        await expect(main(other).getByText('Pisto de la abuela', { exact: true }).first()).toBeVisible();
        await expect(dismiss(other)).toHaveCount(0);

        await page.reload();
        await expect(main(page).getByText('Pisto de la abuela', { exact: true }).first()).toBeVisible();
    });

    test('edits of different parts of a recipe are both kept', async ({ page, storage }) => {
        await goOffline(page);
        await edit(page, 'Recipe name', 'Pisto manchego');
        await edit(other, 'Recipe ingredient #1', 'Ripe tomatoes');
        await expect.poll(() => saved(storage, 'pisto')).toContain('Ripe tomatoes');
        await goOnline(page);

        for (const device of [page, other]) {
            await expect(main(device).getByText('Pisto manchego', { exact: true }).first()).toBeVisible();
            await expect(main(device).getByText('Ripe tomatoes', { exact: true })).toBeVisible();
            await expect(main(device).getByText('Tomatoes', { exact: true })).toHaveCount(0);
            await expect(dismiss(device)).toHaveCount(0);
        }
        expect(saved(storage, 'pisto')).toContain('<https://schema.org/name> "Pisto manchego"');
        expect(saved(storage, 'pisto')).toContain('<https://schema.org/recipeIngredient> "Ripe tomatoes"');
    });

    test('a recipe that was deleted elsewhere disappears and can be put back', async ({ page, storage }) => {
        await goOffline(page);
        await edit(page, 'Recipe name', 'Pisto manchego');
        await deleteRecipe(other);
        await expect.poll(() => saved(storage, 'pisto')).not.toContain('Pisto');
        await goOnline(page);

        await expect(page.getByText('Pisto manchego was deleted on another device, so it is no longer in your cookbook.')).toBeVisible();
        await expect(page.getByText('Create your first recipe')).toBeVisible();
        expect(saved(storage, 'pisto')).not.toContain('Pisto');

        await useMine(page).click();
        for (const device of [page, other]) await recipeLink(main(device), 'Pisto manchego').click();
        await expect(main(other).getByText('Tomatoes', { exact: true })).toBeVisible();
    });

    test('a recipe that was deleted elsewhere without an edit here just disappears', async ({ page }) => {
        await deleteRecipe(other);
        await expect(page.getByText('Create your first recipe')).toBeVisible();
        await expect(dismiss(page)).toHaveCount(0);
    });

    test('a recipe that another app removed from the storage disappears', async ({ page, storage }) => {
        await storage.remove(storage.paths('/recipes/_rs/resources/').find(path => storage.json(path).url.endsWith('/cookbook/pisto')));
        await expect(page.getByText('Create your first recipe')).toBeVisible();
        await expect(cloudStatus(page, 'online')).toBeVisible();
        expect(saved(storage, 'pisto')).toBeUndefined();
    });

    test('a form of a recipe that was deleted elsewhere is saved as a new recipe', async ({ page, storage }) => {
        await openForm(page);
        await page.getByLabel('Recipe name').fill('Pisto manchego');
        await deleteRecipe(other);
        await expect.poll(() => saved(storage, 'pisto')).not.toContain('Pisto');
        await expect(cloudStatus(page, 'online')).toBeVisible();
        await page.getByRole('button', { name: 'Create recipe', exact: true }).click();
        await recipeLink(other, 'Pisto manchego').click();
        await expect(main(other).getByText('Tomatoes', { exact: true })).toBeVisible();
    });

    test('a recipe that was deleted here and changed elsewhere comes back', async ({ page, storage }) => {
        await goOffline(page);
        await deleteRecipe(page);
        await edit(other, 'Recipe name', 'Pisto manchego');
        await expect.poll(() => saved(storage, 'pisto')).toContain('Pisto manchego');
        await goOnline(page);

        await expect(page.getByText('Pisto manchego was also changed on another device, so it is back in your cookbook.')).toBeVisible();
        await expect(recipeLink(page, 'Pisto manchego')).toBeVisible();
        await useMine(page).click();
        for (const device of [page, other]) await expect(device.getByText('Create your first recipe')).toBeVisible();
        expect(saved(storage, 'pisto')).not.toContain('Pisto');
    });

    test('two new recipes with the same name are both kept', async ({ page, storage }) => {
        await page.goto('/');
        await other.goto('/');
        await expect(cloudStatus(page, 'online')).toBeVisible();
        await goOffline(page);
        for (const [device, ingredient] of [[page, 'Broth'], [other, 'Noodles']]) {
            await device.getByText('New recipe', { exact: true }).first().click();
            await createRecipe(device, 'Ramen', ingredient);
            await expect(cloudStatus(device, 'online')).toBeVisible();
        }
        await expect.poll(() => saved(storage, 'ramen')).toContain('Noodles');
        await goOnline(page);
        await expect(page.getByText('Ramen was also created on another device. Both recipes are in your cookbook.')).toBeVisible();
        for (const device of [page, other]) await expect(recipeLink(device, 'Ramen')).toHaveCount(2);
    });

    test('several replaced edits share one notice, which can be dismissed', async ({ page, storage }) => {
        await page.goto('/');
        await page.getByText('New recipe', { exact: true }).first().click();
        await createRecipe(page, 'Ramen', 'Broth');
        await other.goto('/');
        await expect(recipeLink(other, 'Ramen')).toBeVisible();
        await goOffline(page);
        for (const [device, suffix] of [[page, 'mine'], [other, 'theirs']]) {
            await recipeLink(device, 'Ramen').click();
            await edit(device, 'Recipe name', 'Ramen ' + suffix);
            await device.getByText('back to cookbook', { exact: true }).click();
            await recipeLink(device, 'Pisto').click();
            await edit(device, 'Recipe name', 'Pisto ' + suffix);
        }
        await expect.poll(() => saved(storage, 'ramen')).toContain('Ramen theirs');
        await expect.poll(() => saved(storage, 'pisto')).toContain('Pisto theirs');
        await goOnline(page);
        await expect(page.getByText('2 recipes were also changed on another device. Those versions are shown now.')).toBeVisible();
        await dismiss(page).click();
        await expect(dismiss(page)).toHaveCount(0);
        await expect(main(page).getByText('Pisto theirs', { exact: true }).first()).toBeVisible();
    });
});
