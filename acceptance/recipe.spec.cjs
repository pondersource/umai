const { test, expect } = require('@playwright/test');
const { connect, server } = require('./solid-login.cjs');

const pod = server + 'alice/';
const title = 'Playwright acceptance recipe';

// Umai used to import a copy of a Pod's recipes. This is how it connected then.
async function useOlderConnection(page) {
    await page.route('**/storage/start.js', async route => {
        const response = await route.fetch();
        const source = await response.text();
        expect(source).toContain("nativeSolid:'unless-copied'");
        await route.fulfill({ response, body: source.replace("nativeSolid:'unless-copied',", '') });
    });
}

test('someone who already has a copy in their Pod keeps using it', async ({ browser, request, baseURL }) => {
    // Without its service worker, the app asks for start.js where the test can replace it.
    const older = await browser.newContext({ baseURL, serviceWorkers: 'block' });
    const page = await older.newPage();
    await useOlderConnection(page);
    await connect(page, 'alice');
    const registered = page.waitForResponse(response => {
        if (!response.ok() || response.request().method() !== 'PUT' ||
            !response.url().startsWith(pod + 'recipes/_rs/resources/')) return false;
        const record = response.request().postDataJSON();
        return record.url.endsWith('/settings/privateTypeIndex') &&
            record.resource.triples.some(triple => triple.includes('TypeRegistration'));
    });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await page.getByText(/^(New recipe|Create your first recipe)$/).first().click();
    const write = page.waitForResponse(response =>
        response.url().startsWith(pod + 'recipes/_rs/resources/') &&
        ['PUT', 'PATCH', 'POST'].includes(response.request().method()) &&
        response.ok() &&
        (response.request().postData() || '').includes(title),
    );
    await page.getByRole('button', { name: 'Upload JsonLD file', exact: true }).setInputFiles({
        name: 'recipe.jsonld',
        mimeType: 'application/ld+json',
        buffer: Buffer.from(JSON.stringify({
            '@context': { '@vocab': 'https://schema.org/' },
            '@type': 'Recipe',
            name: title,
            recipeIngredient: ['1 cup flour'],
            recipeInstructions: [{ '@type': 'HowToStep', text: 'Mix the flour.', position: 1 }],
        })),
    });
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    const saved = await write;
    await registered;
    const recipeUrl = new URL(saved.headers().location || saved.url(), saved.url()).href;
    expect(recipeUrl).not.toBe(pod + 'recipes/_rs/resources/');
    expect([401, 403, 404]).toContain((await request.get(recipeUrl)).status());

    if (await page.getByRole('button',{name:'not now',exact:true}).isVisible()) await page.getByRole('button',{name:'not now',exact:true}).click();
    await page.getByRole('button',{name:'Share',exact:true}).click();
    await page.getByRole('button',{name:'Create public link',exact:true}).click();
    await expect(page.getByRole('button',{name:'Remove public copy',exact:true})).toBeVisible();
    const documentUrl=JSON.parse(saved.request().postData()).url;
    const publicUrl=await page.evaluate(url=>window.ponderStorage.api.getPublicURL(url),documentUrl);
    expect(publicUrl).toMatch(/^http:/);
    const published=await request.get(publicUrl);
    expect(published.status()).toBe(200);
    expect(await published.text()).toContain(title);
    await page.getByRole('button',{name:'Remove public copy',exact:true}).click();
    await expect(page.getByRole('button',{name:'Create public link',exact:true})).toBeVisible();
    expect([401,403,404]).toContain((await request.get(publicUrl)).status());
    expect(await page.evaluate(async url=>(await window.ponderStorage.rs.solid.getSession().fetch(url)).status,publicUrl)).toBe(404);
    expect(await page.evaluate(async url=>(await window.ponderStorage.api.fetch(url)).status,documentUrl)).toBe(200);
    await older.close();

    // While the Pod cannot say whether there is a copy, Umai waits instead of opening the originals.
    const waiting = await browser.newContext({ baseURL });
    const waitingPage = await waiting.newPage();
    const records = pod + 'recipes/_rs/resources/**';
    await waitingPage.route(records, route => route.fulfill({
        status: 503,
        headers: { 'Access-Control-Allow-Origin': new URL(baseURL).origin, 'Access-Control-Allow-Credentials': 'true' },
    }));
    const refused = waitingPage.waitForResponse(response => response.status() === 503);
    await connect(waitingPage, 'alice');
    await refused;
    await waitingPage.waitForTimeout(3000);
    expect(await waitingPage.evaluate(() => window.ponderStorage.api.nativeSolidDocuments)).toBeUndefined();
    await expect(waitingPage.getByText('Create your cookbook')).toHaveCount(0);
    await waitingPage.unroute(records);
    await waitingPage.evaluate(() => window.ponderStorage.rs.startSync());
    await expect(waitingPage.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await waiting.close();

    const fresh = await browser.newContext({ baseURL });
    try {
        const freshPage = await fresh.newPage();
        const read = freshPage.waitForResponse(response =>
            response.url() === recipeUrl && response.request().method() === 'GET' && response.ok(),
        );
        // This browser runs the current version, without the older connection.
        await connect(freshPage, 'alice');
        const stored = await read;
        const { parseRecipes } = await import('../shared-data-modules/recipes/index.js');
        expect(parseRecipes((await stored.json()).resource.triples.join('\n'), stored.url())).toEqual(expect.arrayContaining([
            expect.objectContaining({
                recipe: expect.objectContaining({
                    title,
                    ingredients: ['1 cup flour'],
                    instructions: ['Mix the flour.'],
                }),
            }),
        ]));
        await freshPage.getByText(title, { exact: true }).first().click();
        await expect(freshPage.getByText('1 cup flour', { exact: false }).first()).toBeVisible();
        expect(await freshPage.evaluate(() => window.ponderStorage.api.nativeSolidDocuments)).toBeUndefined();
        const recipeRoute = freshPage.url();
        await freshPage.reload();
        // rs.js restores its persisted session without another consent prompt.
        await expect(freshPage).toHaveURL(recipeRoute);
        await expect(freshPage.getByText('1 cup flour', { exact: false }).first()).toBeVisible();
        if (!await freshPage.locator('.rs-box-connected .rs-disconnect').isVisible()) await freshPage.locator('.rs-widget-icon').click();
        await freshPage.locator('.rs-box-connected .rs-disconnect').click();
        await expect(freshPage.getByText(title, {exact:true})).toHaveCount(0);
    } finally {
        await fresh.close();
    }
});
