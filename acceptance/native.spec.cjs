const { test, expect } = require('@playwright/test');
const { connect, podRequest, server } = require('./solid-login.cjs');

const turtle = { 'Content-Type': 'text/turtle' };
const update = { 'Content-Type': 'application/sparql-update' };

async function writePod(page, url, method, headers, body) {
    const { status } = await podRequest(page, url, { method, headers, body });

    expect(status, method + ' ' + url).toBeLessThan(300);
}

async function dismissInstall(page) {
    const later = page.getByRole('button', { name: 'not now', exact: true });

    if (await later.isVisible()) await later.click();
}

function syncNow(page) {
    return page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$cloud.sync());
}

test('edits recipes from another app in their original documents', async ({ page, browser, request, baseURL }) => {
    const pod = server + 'bob/';
    const ramen = pod + 'food/ramen.ttl';

    // Arrange: another app registered a folder with a recipe Umai did not write.
    await connect(page, 'bob');
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    await writePod(page, ramen, 'PUT', turtle, `
        @prefix schema: <https://schema.org/> .
        <#it> a schema:Recipe ;
            schema:name "Ramen" ;
            schema:recipeIngredient "Broth", "Noodles" ;
            <https://other.example/rating> "5 stars"@en .
        <#note> <https://other.example/text> "Written by another app" .
    `);
    await writePod(page, pod + 'settings/myTypes.ttl', 'PUT', turtle, `
        @prefix solid: <http://www.w3.org/ns/solid/terms#> .
        <> a solid:TypeIndex, solid:UnlistedDocument .
        <#food> a solid:TypeRegistration ;
            solid:forClass <https://schema.org/Recipe> ;
            solid:instanceContainer <${pod}food/> .
    `);
    await writePod(page, pod + 'profile/card', 'PATCH', update, `INSERT DATA {
        <${pod}profile/card#me> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${pod}settings/myTypes.ttl> .
    }`);

    const context = await browser.newContext({ baseURL });

    try {
        // Act: open the Pod in Umai and rename the recipe.
        const app = await context.newPage();
        await connect(app, 'bob');
        await app.getByText('Ramen', { exact: true }).first().click();
        await expect(app.getByText('Noodles').first()).toBeVisible();
        await dismissInstall(app);
        await app.getByRole('link', { name: 'Edit', exact: true }).or(app.getByRole('button', { name: 'Edit', exact: true })).click();
        await app.getByLabel('Recipe name').fill('Shoyu ramen');
        await app.getByRole('button', { name: 'Save', exact: true }).click();

        // Assert: the original changed and kept what Umai does not know.
        await expect.poll(async () => (await podRequest(app, ramen)).body, { timeout: 20_000 }).toContain('Shoyu ramen');
        const edited = (await podRequest(app, ramen)).body;
        expect(edited).toContain('"5 stars"@en');
        expect(edited).toContain('Written by another app');
        const { parseRecipes } = await import('../shared-data-modules/recipes/index.js');
        expect(parseRecipes(edited, ramen)).toEqual([expect.objectContaining({
            recipe: expect.objectContaining({ title: 'Shoyu ramen', ingredients: expect.arrayContaining(['Broth', 'Noodles']) }),
        })]);

        // Assert: there is no second copy, and the other app's index is untouched.
        expect((await podRequest(app, pod + 'recipes/_rs/')).status).toBe(404);
        expect((await podRequest(app, pod + 'settings/privateTypeIndex')).status).toBe(404);

        // Act: another app changes the same document.
        await writePod(app, ramen, 'PATCH', update,
            `INSERT DATA { <${ramen}#it> <https://schema.org/recipeIngredient> "Nori" . }`);
        await syncNow(app);

        // Assert.
        await expect(app.getByText('Nori', { exact: true }).first()).toBeVisible();

        // Act: share it, which changes who can read the original.
        expect([401, 403]).toContain((await request.get(ramen)).status());
        await app.getByRole('button', { name: 'Share', exact: true }).click();
        await expect(app.getByRole('button', { name: 'Create public link', exact: true })).toHaveCount(0);
        await app.locator('[id^=headlessui-listbox-button]').filter({ hasText: 'Private' }).click();
        await app.getByRole('option').filter({ hasText: 'Unlisted' }).click();
        await expect.poll(async () => (await request.get(ramen)).status(), { timeout: 20_000 }).toBe(200);
        await app.keyboard.press('Escape');

        // Assert: signing out leaves the Pod alone.
        await app.goto('/');
        await expect(app.getByText('Shoyu ramen', { exact: true }).first()).toBeVisible();
        if (!await app.locator('.rs-box-connected .rs-disconnect').isVisible()) await app.locator('.rs-widget-icon').click();
        await app.locator('.rs-box-connected .rs-disconnect').click();
        await expect(app.getByText('Shoyu ramen', { exact: true })).toHaveCount(0);
        expect((await request.get(ramen)).status()).toBe(200);
    } finally {
        await context.close();
    }
});

test('creates a cookbook in an empty Pod as ordinary documents', async ({ page, request }) => {
    const pod = server + 'carol/';

    await connect(page, 'carol');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByText(/^(New recipe|Create your first recipe)$/).first().click();
    await page.getByRole('button', { name: 'Upload JsonLD file', exact: true }).setInputFiles({
        name: 'recipe.jsonld',
        mimeType: 'application/ld+json',
        buffer: Buffer.from(JSON.stringify({
            '@context': { '@vocab': 'https://schema.org/' },
            '@type': 'Recipe',
            name: 'Pancakes',
            recipeIngredient: ['2 eggs'],
        })),
    });

    const recipe = pod + 'cookbook/pancakes';
    await expect.poll(async () => (await podRequest(page, recipe)).body, { timeout: 20_000 }).toContain('Pancakes');
    expect([401, 403]).toContain((await request.get(recipe)).status());

    const index = await podRequest(page, pod + 'settings/privateTypeIndex');
    expect(index.body).toContain('https://schema.org/Recipe');
    // The server may write these addresses in full or relative to the document.
    expect(index.body).toMatch(/instanceContainer>? <[^>]*\/cookbook\/>/);
    expect((await podRequest(page, pod + 'profile/card')).body).toMatch(/privateTypeIndex>? <[^>]*\/settings\/privateTypeIndex>/);
    expect((await podRequest(page, pod + 'recipes/_rs/')).status).toBe(404);
});
