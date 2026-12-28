import type { SolidUserProfile } from '@noeldemartin/solid-utils';

/** How the recipes data module stores a document of the Pod that it presents. */
export interface StoredDocument {
    url: string;
    resource: {
        kind: 'container' | 'rdf' | 'file';
        etag: string;
        triples?: string[];
        contentType?: string;
        base64?: string;
    };
}

export interface StorageChange {
    origin: 'window' | 'local' | 'remote' | 'conflict';
    oldValue?: StoredDocument;
    newValue?: StoredDocument;
    /** Only in conflicts. */
    lastCommonValue?: StoredDocument;
}

declare global {
    interface Window {
        ponderStorage: {
            fetch: typeof fetch;
            api: {
                /** True while a Solid Pod's original documents are open, instead of the module's own copy. */
                nativeSolidDocuments?: boolean;
                root: string;
                getPublicURL(url: string): Promise<string | undefined>;
                publish(url: string, related?: string[]): Promise<string>;
                unpublish(url: string): Promise<void>;
            };
            rs: {
                /** The data module, also when `api` has the original documents of a Solid Pod. */
                recipes: {
                    onChange(callback: (change: StorageChange) => void): () => void;
                    resources: {
                        peek(url: string, maxAge?: number | false): Promise<StoredDocument['resource'] | undefined>;
                    };
                };
            };
            open(): void;
            disconnect(): void;
            restore(): Promise<SolidUserProfile | null>;
            onUser(callback: (user: SolidUserProfile | null) => void): () => void;
        };
    }
}
