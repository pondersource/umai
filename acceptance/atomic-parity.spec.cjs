const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { test, expect } = require('@playwright/test');

const core = 'https://atomicdata.dev/properties/';
const table = 'https://example.test/recipes';
const oldSubject = table + '/original';
const oldRecipe = {
    [core + 'parent']: table,
    [core + 'name']: 'Original Soup',
    [core + 'description']: 'umai-recipe/v1:' + JSON.stringify({
        description: 'A family recipe',
        recipeYield: '2',
        recipeIngredient: ['2 carrots'],
        recipeInstructions: ['Chop and simmer.'],
    }),
};

function run(source) {
    const core = 'https://atomicdata.dev/properties/';
    const table = 'https://example.test/recipes';
    const rowClass = table + '/recipe';
    const rows = new Map();
    let next = 0;
    let download;

    function resource(subject) {
        const values = { ...rows.get(subject) };
        return {
            subject,
            get: property => values[property],
            set: (property, value) => { values[property] = value; },
            save: async () => { rows.set(subject, values); },
            destroy: async () => { rows.delete(subject); },
        };
    }

    const store = {
        getData: async () => ({ table, rowClass }),
        query: async ({ property, value, pageSize, page }) => [...rows]
            .filter(([, row]) => row[property] === value)
            .slice(page * pageSize, (page + 1) * pageSize)
            .map(([key]) => key),
        getResource: async subject => resource(subject),
        getMany: async subjects => subjects.map(resource),
        newResource: async ({ parent, isA, propVals }) => {
            const subject = table + '/' + ++next;
            rows.set(subject, { ...propVals, [core + 'parent']: parent, [core + 'isA']: isA });
            return resource(subject);
        },
        ui: {
            async download(blob, name) {
                download = { name, type: blob.type, json: JSON.parse(await blob.text()) };
            },
            async fetchPublicDocument(url) {
                if (url !== 'https://example.test/cocoa') throw new Error('Unexpected public document URL');
                return {
                    url,
                    text: `<html><head><title>Cocoa</title><script type="application/ld+json">${JSON.stringify({
                        '@context': 'https://schema.org/',
                        '@type': 'Recipe',
                        name: 'Cocoa',
                        recipeIngredient: ['2 tsp cocoa'],
                        recipeInstructions: [{ '@type': 'HowToStep', text: 'Whisk.' }],
                    })}</script></head></html>`,
                };
            },
        },
    };

    window.addEventListener('message', async ({ data }) => {
        if (data === 'snapshot') {
            window.parent.postMessage({ recipesSnapshot: [...rows], download }, '*');
        } else if (Array.isArray(data)) {
            for (const [key, value] of data) rows.set(key, value);
            next = rows.size;
            const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
            const { view } = await import(url);
            URL.revokeObjectURL(url);
            await view({ root: document.getElementById('root'), store });
        }
    });
}

const source = readFileSync(join(__dirname, '../atomic-dist/umai-0.2.0.js'), 'utf8');
const payload = JSON.stringify(source).replace(/</g, '\\u003c');
const runScript = `(${run})`.replace(/<\/script/gi, '<\\/script');
const document = `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-demo' blob:; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; media-src data:; connect-src 'none'">
<div id="root"></div><script type="module" nonce="demo">${runScript}(${payload})</script>`;

const errorsByPage = new WeakMap();

async function cookbook(page) {
    const errors = [];
    errorsByPage.set(page, errors);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text());
    });
    await page.setContent('<iframe id="app" width="1000" height="760" sandbox="allow-scripts allow-modals"></iframe>');
    const iframe = page.locator('#app');
    const frame = page.frameLocator('#app');

    async function open(rows) {
        await iframe.evaluate((element, { document, rows }) => new Promise(resolve => {
            element.addEventListener('load', () => {
                element.contentWindow.postMessage(rows, '*');
                resolve();
            }, { once: true });
            element.srcdoc = document;
        }), { document, rows });
    }

    async function snapshot() {
        return iframe.evaluate(element => new Promise(resolve => {
            function receive(event) {
                if (event.source === element.contentWindow && event.data?.recipesSnapshot) {
                    window.removeEventListener('message', receive);
                    resolve(event.data);
                }
            }
            window.addEventListener('message', receive);
            element.contentWindow.postMessage('snapshot', '*');
        }));
    }

    return { errors, frame, open, snapshot };
}

test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;

    const errors = errorsByPage.get(page);
    if (errors?.length) console.log(errors);

    const frame = page.frames().find(frame => frame.parentFrame());
    const body = await frame?.locator('body').innerText({ timeout: 1000 }).catch(() => undefined);
    if (body) {
        console.log(body.split('\n').filter(line => !line.startsWith('This text is here')).slice(-30).join('\n'));
    }
});

test('the hosted cookbook UI creates and persists a recipe in the Atomic sandbox', async ({ page }) => {
    const { frame, errors, open, snapshot } = await cookbook(page);
    await open([]);
    await frame.getByRole('button', { name: 'Create your first recipe' }).click();
    await frame.getByRole('link', { name: 'Create from scratch' }).click();
    await frame.getByLabel('Recipe name').fill('Pancakes');
    await frame.getByRole('button', { name: 'Add ingredients' }).click();
    await frame.getByPlaceholder('e.g. 100g Tomatoes').fill('2 cups flour');
    await frame.getByRole('button', { name: 'Add instructions' }).click();
    await frame.getByPlaceholder('e.g. Rinse and repeat').fill('Mix the batter.');
    await frame.getByRole('button', { name: 'Add an image', exact: true }).click();
    const imageDialog = frame.getByRole('dialog', { name: 'Change recipe image' });
    await expect(imageDialog.getByRole('heading', { name: 'Change recipe image' })).toBeVisible();
    const imagePath = join(__dirname, '../public/android-chrome-192x192.png');
    await imageDialog.locator('input[type=file]').setInputFiles({
        name: 'recipe.png',
        mimeType: 'image/png',
        buffer: readFileSync(imagePath),
    });
    await expect(imageDialog.locator('img[src^="data:image/"]')).toBeVisible();
    await imageDialog.getByRole('button', { name: 'Update', exact: true }).click();
    await frame.getByRole('button', { name: 'Create recipe' }).click();
    await frame.getByRole('link', { name: /Pancakes/ }).click();
    await expect(frame.getByText('Mix the batter.')).toBeVisible();
    const { recipesSnapshot: rows } = await snapshot();
    await open(rows);
    await frame.getByRole('link', { name: /Pancakes/ }).click();
    await expect(frame.getByText('Mix the batter.')).toBeVisible();
    const recipePage = frame.locator('[aria-labelledby=recipe-details-title]');
    await expect(recipePage.getByRole('img', { name: 'Image for "Pancakes" recipe' })).toBeVisible();
    await recipePage.getByRole('button', { name: 'Share', exact: true }).click();
    await frame.getByRole('button', { name: 'Download', exact: true }).click();
    await expect.poll(async () => (await snapshot()).download).toMatchObject({
        name: 'pancakes.json',
        type: 'application/json',
        json: { name: 'Pancakes', recipeIngredient: '2 cups flour' },
    });
    expect(errors).toEqual([]);
});

test('the earlier Atomic recipe opens and upgrades in its existing row', async ({ page }) => {
    const { frame, errors, open, snapshot } = await cookbook(page);
    await open([[oldSubject, oldRecipe]]);
    await frame.getByRole('link', { name: /Original Soup/ }).click();
    await expect(frame.getByText('Chop and simmer.')).toBeVisible();
    await frame.getByRole('button', { name: 'Edit', exact: true }).click();
    await frame.getByLabel('Recipe name').fill('Updated Soup');
    await frame.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(frame.getByRole('heading', { name: 'Updated Soup' })).toBeVisible();
    const { recipesSnapshot: rows } = await snapshot();
    expect(rows.find(([subject]) => subject === oldSubject)[1][core + 'name']).toBe('Updated Soup');
    await open(rows);
    await frame.getByRole('link', { name: /Updated Soup/ }).click();
    await expect(frame.getByText('Chop and simmer.')).toBeVisible();
    expect(errors).toEqual([]);
});

test('website import sends the URL to the Atomic host and opens the populated editor', async ({ page }) => {
    const { frame, errors, open } = await cookbook(page);
    await open([]);
    await frame.getByRole('button', { name: 'Create your first recipe' }).click();
    await frame.getByRole('button', { name: 'Import from the web' }).click();
    await frame.getByRole('textbox').fill('https://example.test/cocoa');
    await frame.getByRole('textbox').press('Enter');
    await frame.getByRole('button', { name: 'Import to my cookbook', exact: true }).click();
    await expect(frame.getByLabel('Recipe name')).toHaveValue('Cocoa');
    expect(errors).toEqual([]);
});
