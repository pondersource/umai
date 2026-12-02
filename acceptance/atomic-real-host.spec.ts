import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { before, createFromCatalog, waitForSynced } from './test-utils';

// Runs inside the pinned Atomic checkout via the shared workflow.
// No mocked store, frame, RPC, or server responses.
test('Umai creates and reloads a recipe on a real Atomic drive', async ({ page }) => {
  test.setTimeout(240_000);
  await before({ page });
  await createFromCatalog(page, 'App');
  const frame = page.frameLocator('iframe[title="App"]');
  await expect(frame.getByRole('button', { name: 'Add an item' })).toBeVisible({ timeout: 60_000 });
  await frame.getByRole('button', { name: 'Add an item' }).click();
  await expect(frame.getByRole('listitem')).toHaveCount(1, { timeout: 30_000 });
  await waitForSynced(page);

  const bundlePath = process.env.APP_BUNDLE;
  if (!bundlePath) throw new Error('APP_BUNDLE is required');
  const bundle = readFileSync(bundlePath, 'utf8');
  // Same source replacement mechanism as Atomic's apps.spec.ts.
  await page.evaluate(async (source) => {
    const store = window.store;
    const subject = new URL(location.href).searchParams.get('subject');
    if (!subject) throw new Error('Missing app subject');
    const app = await store.getResource(subject);
    for (const value of Object.values(app.getPropVals())) {
      if (typeof value !== 'string' || !value.includes(':')) continue;
      const child = await store.getResource(value).catch(() => undefined);
      if (!child) continue;
      const property = Object.entries(child.getPropVals()).find(
        ([, v]) => typeof v === 'string' && v.includes('export async function view'),
      )?.[0];
      if (!property) continue;
      await child.set(property, source);
      await child.save();
      return;
    }
    throw new Error('Could not find app entry point');
  }, bundle);
  await waitForSynced(page);
  await page.reload();
  await frame.getByRole('button', { name: 'Create your first recipe' }).click({ timeout: 90_000 });
  await expect(frame.locator('#remotestorage-widget')).toHaveCount(0);
  await frame.getByRole('link', { name: 'Create from scratch' }).click();
  await frame.getByLabel('Recipe name').fill('Shared CI Pancakes');
  await frame.getByRole('button', { name: 'Add ingredients' }).click();
  await frame.getByPlaceholder('e.g. 100g Tomatoes').fill('2 cups flour');
  await frame.getByRole('button', { name: 'Add instructions' }).click();
  await frame.getByPlaceholder('e.g. Rinse and repeat').fill('Mix the batter.');
  await frame.getByRole('button', { name: 'Create recipe' }).click();
  await frame.getByRole('link', { name: /Shared CI Pancakes/ }).click();
  await expect(frame.getByText('Mix the batter.')).toBeVisible();
  await waitForSynced(page);
  await page.reload();
  await frame.getByRole('link', { name: /Shared CI Pancakes/ }).click({ timeout: 90_000 });
  await expect(frame.getByText('Mix the batter.')).toBeVisible();
  await expect(frame.getByText('2 cups flour')).toBeVisible();
  await frame.getByRole('button', { name: 'Edit', exact: true }).click();
  await frame.getByLabel('Recipe name').fill('Shared CI Updated Pancakes');
  await frame.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(frame.getByRole('heading', { name: 'Shared CI Updated Pancakes' })).toBeVisible();
  await waitForSynced(page);
  await page.reload();
  await frame.getByRole('link', { name: /Shared CI Updated Pancakes/ }).click({ timeout: 90_000 });
  await expect(frame.getByText('Mix the batter.')).toBeVisible();
});
