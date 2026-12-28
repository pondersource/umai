const { expect } = require('@playwright/test');

const server = 'http://localhost:4000/';

/** Sign in to one of the accounts in pod-server.cjs through the storage widget. */
async function connect(page, account) {
    if (process.env.ACCEPTANCE_URL) {
        // Allow this public test origin to reach the disposable localhost Pod.
        await page.context().grantPermissions(['local-network-access'], { origin: process.env.ACCEPTANCE_URL });
    }
    await page.goto('/');
    await page.locator('.rs-choose-solid').click();
    await page.locator('[name=rs-provider-address]').fill('http://localhost:4000');
    await page.locator('.rs-solid-connect').click();
    await page.locator('#email').fill(account + '@example.com');
    await page.locator('#password').fill('storage-test-password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.getByRole('button', { name: /authorize|consent/i }).click();
    await expect(page).toHaveURL(url => url.origin === new URL(process.env.ACCEPTANCE_URL || 'http://localhost:5001').origin);
}

/** Call the Pod with the account's own session, outside the app, as another app would. */
function podRequest(page, url, options) {
    return page.evaluate(async ([url, options]) => {
        const response = await window.ponderStorage.rs.solid.getSession().fetch(url, { cache: 'no-store', ...options });

        return { status: response.status, body: await response.text() };
    }, [url, options]);
}

module.exports = { connect, podRequest, server };
