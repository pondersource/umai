import '@total-typescript/ts-reset';
import type { App as VueApp } from 'vue';

import { bootstrapApplication } from '@/framework';
import { inAtomic } from '@/atomic/runtime';
import Router from '@/framework/core/facades/Router';

import './assets/styles/main.css';
import App from './App.vue';
import plugins from './plugins';
import routes, { registerAutoLinkingScopes, registerRouterBindings } from './routing';
import services, { registerServices } from './services';

interface BootOptions {
    selector: string | Element;
    beforeMount(app: VueApp): unknown | Promise<unknown>;
}

export default async function boot({ beforeMount, selector }: Partial<BootOptions> = {}): Promise<void> {
    await bootstrapApplication(App, {
        selector,
        plugins,
        services,
        routes,
        beforeLaunch: () => registerServices(),
        async beforeMount(app) {
            registerAutoLinkingScopes();
            registerRouterBindings();

            if (inAtomic) {
                await Router.push({ name: 'home' });
            }

            await beforeMount?.(app);
        },
    });
}
