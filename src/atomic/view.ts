import { setEngine } from 'soukai';

import { useAtomicFileStore } from '@/framework/core/services/FilesService';
import { useAtomicStorage } from '@/framework/storage';

import AtomicFiles from './AtomicFiles';
import AtomicRecipeEngine from './AtomicRecipeEngine';
import AtomicRows from './AtomicStore';
import { setAtomicStore } from './runtime';
import type { AtomicStore } from './AtomicStore';

export async function view({ root, store }: { root: HTMLElement; store: AtomicStore }): Promise<void> {
    const style = document.createElement('style');
    style.textContent = '__UMAI_ATOMIC_STYLES__';
    document.head.append(style);

    const rows = await AtomicRows.open(store);
    const engine = new AtomicRecipeEngine(rows);

    setAtomicStore(store);
    useAtomicStorage(rows);
    useAtomicFileStore(new AtomicFiles(rows));
    setEngine(engine);

    const { default: boot } = await import('@/boot');
    await engine.load();
    await boot({ selector: root });
}
