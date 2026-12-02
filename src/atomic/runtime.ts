import type { AtomicStore } from './AtomicStore';

declare const __UMAI_ATOMIC_BUILD__: boolean;

export const inAtomic = typeof __UMAI_ATOMIC_BUILD__ !== 'undefined' && __UMAI_ATOMIC_BUILD__;
export let atomicStore: AtomicStore;

export function setAtomicStore(store: AtomicStore): void {
    atomicStore = store;
}

export async function fetchAtomicDocument(url: string): Promise<{ text: string; url: string }> {
    if (!atomicStore.ui?.fetchPublicDocument) {
        throw new Error('This Atomic host cannot fetch recipe websites. Paste the recipe page’s HTML to import it.');
    }

    const result = await atomicStore.ui.fetchPublicDocument(url);

    if (!result) {
        throw new Error('Website import was cancelled.');
    }

    return result;
}
