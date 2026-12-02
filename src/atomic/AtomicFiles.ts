import { dataUrl } from '@/framework/core/services/FilesService';
import type { FileRecord } from '@/framework/core/services/FilesService';

import type AtomicRows from './AtomicStore';

export default class AtomicFiles {

    private files = new Map<string, FileRecord>();

    constructor(private rows: AtomicRows) {}

    public async get(url: string): Promise<FileRecord | null> {
        const local = this.files.get(url);

        if (local) {
            return local;
        }

        const row = await this.rows.read('photo', url);

        if (!row || typeof row.data !== 'string') {
            return null;
        }

        const [header, encoded] = row.data.split(',', 2);
        const mimeType = header?.match(/^data:(image\/(?:png|jpeg|webp));base64$/)?.[1];

        if (!mimeType || !encoded) {
            return null;
        }

        const bytes = Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0));

        return { url, mimeType, blob: new Blob([bytes], { type: mimeType }) };
    }

    public async has(url: string): Promise<boolean> {
        return this.files.has(url) || this.rows.entries('photo').some(row => row.key === url);
    }

    public async getUrls(): Promise<string[]> {
        return [...this.files.keys(), ...this.rows.entries('photo').map(row => row.key)];
    }

    public async store(url: string, mimeType: string, blob: Blob): Promise<void> {
        if (url.startsWith('tmp://')) {
            this.files.set(url, { url, mimeType, blob });

            return;
        }

        await this.rows.write('photo', url, await dataUrl(blob), 'Umai recipe photo');
    }

    public async rename(url: string, newUrl: string): Promise<void> {
        const file = await this.get(url);

        if (file) {
            await this.store(newUrl, file.mimeType, file.blob);
            await this.delete(url);
        }
    }

    public async delete(url: string): Promise<void> {
        this.files.delete(url);
        await this.rows.delete('photo', url);
    }

    public async deleteAll(): Promise<void> {
        await Promise.all((await this.getUrls()).map(url => this.delete(url)));
    }

}
