import { bootSolidModels } from 'soukai-solid';
import { IndexedDBEngine, bootModelsFromViteGlob, setEngine } from 'soukai';

import { inAtomic } from '@/atomic/runtime';

if (!inAtomic) {
    setEngine(new IndexedDBEngine);
}

bootSolidModels();
bootModelsFromViteGlob(import.meta.glob('@/models/*.ts', { eager: true }));
