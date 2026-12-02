import { Storage } from '@noeldemartin/utils';

import type AtomicRows from '@/atomic/AtomicStore';

let rows: AtomicRows | undefined;
const values = new Map<string, unknown>();

export function useAtomicStorage(atomicRows: AtomicRows): void {
    rows = atomicRows;
    values.clear();
    atomicRows.entries('setting').forEach(({ key, data }) => values.set(key, data));
}

export default {
    set<T>(key: string, value: T, persist = true): void {
        if (!rows) {
            Storage.set(key, value);

            return;
        }

        if (JSON.stringify(value) === JSON.stringify(values.get(key)) && values.has(key)) {
            return;
        }

        values.set(key, value);
        if (persist) {
            rows.write('setting', key, value, `Umai settings (${key})`).catch(error => {
                // eslint-disable-next-line no-console
                console.error('Could not save Umai settings in Atomic', error);
            });
        }
    },
    has(key: string): boolean {
        return rows ? values.has(key) : Storage.has(key);
    },
    require<T>(key: string): T {
        return rows ? values.get(key) as T : Storage.require<T>(key);
    },
};
