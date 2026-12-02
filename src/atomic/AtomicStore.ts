export const NAME = 'https://atomicdata.dev/properties/name';
export const DESCRIPTION = 'https://atomicdata.dev/properties/description';
const PARENT = 'https://atomicdata.dev/properties/parent';
const PREFIX = 'umai/v2:';
export const LEGACY_PREFIX = 'umai-recipe/v1:';
const PAGE_SIZE = 100;

interface Resource {
    subject: string;
    get(property: string): unknown;
    set(property: string, value: string): void;
    save(): Promise<void>;
    destroy(): Promise<void>;
}

export interface AtomicStore {
    getData(): Promise<{ table: string; rowClass: string }>;
    query(args: { property: string; value: string; page: number; pageSize: number }): Promise<string[]>;
    getMany(subjects: string[]): Promise<Array<Resource | { subject: string; error: unknown }>>;
    getResource(subject: string): Promise<Resource>;
    newResource(args: { parent: string; isA: string[]; propVals: Record<string, string> }): Promise<Resource>;
    ui?: {
        download?(blob: Blob, name: string): Promise<void>;
        fetchPublicDocument?(url: string): Promise<{ text: string; url: string } | null>;
    };
}

interface Row {
    kind: 'recipe' | 'photo' | 'setting';
    key: string;
    data: unknown;
}

export default class AtomicRows {

    private subjects = new Map<string, string>();
    private records = new Map<string, Row>();
    private seen = new Set<string>();
    private pending = Promise.resolve();
    public readonly legacy: Resource[] = [];

    private constructor(private store: AtomicStore, private table: string, private rowClass: string) {}

    public static async open(store: AtomicStore): Promise<AtomicRows> {
        const { table, rowClass } = await store.getData();
        const rows = new AtomicRows(store, table, rowClass);
        await rows.load();

        return rows;
    }

    public entries(kind: Row['kind']): Row[] {
        return Array.from(this.records.values()).filter(row => row.kind === kind);
    }

    public rememberLegacy(key: string, row: Resource): void {
        this.subjects.set(`recipe:${key}`, row.subject);
    }

    public async read(kind: Row['kind'], key: string): Promise<Row | undefined> {
        const subject = this.subjects.get(`${kind}:${key}`);

        return subject ? this.decode(await this.store.getResource(subject)) : undefined;
    }

    public write(kind: Row['kind'], key: string, data: unknown, title: string): Promise<void> {
        return this.enqueue(async () => {
            const index = `${kind}:${key}`;
            const row = { kind, key, data };
            const description = PREFIX + JSON.stringify(row);
            const subject = this.subjects.get(index);

            if (subject) {
                const resource = await this.store.getResource(subject);
                resource.set(NAME, title);
                resource.set(DESCRIPTION, description);
                await resource.save();
            } else {
                const resource = await this.store.newResource({
                    parent: this.table,
                    isA: kind === 'recipe' ? [this.rowClass] : [],
                    propVals: { [NAME]: title, [DESCRIPTION]: description },
                });
                this.subjects.set(index, resource.subject);
            }

            this.records.set(index, row);
        });
    }

    public delete(kind: Row['kind'], key: string): Promise<void> {
        return this.enqueue(async () => {
            const index = `${kind}:${key}`;
            const subject = this.subjects.get(index);

            if (!subject) {
                return;
            }

            const resource = await this.store.getResource(subject);
            await resource.destroy();
            this.subjects.delete(index);
            this.records.delete(index);
        });
    }

    private enqueue(write: () => Promise<void>): Promise<void> {
        const result = this.pending.then(write);
        this.pending = result.catch(() => undefined);

        return result;
    }

    private async load(): Promise<void> {
        for (let page = 0; ; page++) {
            const subjects = await this.store.query({ property: PARENT, value: this.table, page, pageSize: PAGE_SIZE });
            const freshSubjects = subjects.filter(subject => !this.seen.has(subject));
            freshSubjects.forEach(subject => this.seen.add(subject));

            for (const resource of await this.store.getMany(freshSubjects)) {
                if ('error' in resource) {
                    continue;
                }

                const row = this.decode(resource);

                if (row) {
                    const index = `${row.kind}:${row.key}`;
                    this.subjects.set(index, resource.subject);
                    this.records.set(index, row);
                } else if (String(resource.get(DESCRIPTION)).startsWith(LEGACY_PREFIX)) {
                    this.legacy.push(resource);
                }
            }

            if (subjects.length < PAGE_SIZE || freshSubjects.length === 0) {
                return;
            }
        }
    }

    private decode(resource: Resource): Row | undefined {
        const description = resource.get(DESCRIPTION);

        if (typeof description !== 'string' || !description.startsWith(PREFIX)) {
            return;
        }

        try {
            const row = JSON.parse(description.slice(PREFIX.length)) as Row;

            if (['recipe', 'photo', 'setting'].includes(row.kind) && typeof row.key === 'string') {
                return row;
            }
        } catch {
            // A table row can be edited directly in Atomic.
        }
    }

}
