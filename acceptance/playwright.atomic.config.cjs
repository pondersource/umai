const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testMatch: '**/atomic-parity.spec.cjs',
    use: {
        locale: 'en-US',
        actionTimeout: 8000,
        reducedMotion: 'reduce',
        trace: 'retain-on-failure',
        launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    },
});
