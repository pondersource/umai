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
// On a narrower window the storage widget covers buttons of the app, see the last test.
test.use({ rsScript: '**/storage/rs.js', serviceWorkers: 'block', viewport: { width: 1920, height: 1080 } });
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

    // The storage widget cannot be closed and covers "Add ingredients" here, and "Delete" once connected.
    test.fixme('a recipe can be typed in on a laptop screen', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.goto('/');
        await page.getByRole('button', { name: 'Create your first recipe', exact: true }).click();
        await createRecipe(page, 'Paella', 'Rice');
    });
});
