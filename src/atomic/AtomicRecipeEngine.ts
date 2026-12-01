import { objectDeepClone } from '@noeldemartin/utils';
import { InMemoryEngine } from 'soukai';
import type { EngineDocument, EngineUpdates } from 'soukai';

import Recipe from '@/models/Recipe';
import { DESCRIPTION, LEGACY_PREFIX, NAME } from './AtomicStore';
import type AtomicRows from './AtomicStore';

interface RecipeDocument {
    collection: string;
    document: EngineDocument;
}

interface LegacyRecipe {
    description?: string;
    recipeYield?: number | string;
    recipeIngredient?: string[];
    recipeInstructions?: string[];
}

export default class AtomicRecipeEngine extends InMemoryEngine {

    private writing = Promise.resolve();

    constructor(private rows: AtomicRows) {
        super();
    }

    public async load(): Promise<void> {
        for (const { key, data } of this.rows.entries('recipe')) {
            const recipe = data as Partial<RecipeDocument> | null;

            if (typeof recipe?.collection === 'string' && recipe.document && Array.isArray(recipe.document['@graph'])) {
                await super.create(recipe.collection, recipe.document, key);
            }
        }

        for (const row of this.rows.legacy) {
            try {
                const { description, recipeYield, recipeIngredient, recipeInstructions } = JSON.parse(
                    String(row.get(DESCRIPTION)).slice(LEGACY_PREFIX.length),
                ) as LegacyRecipe;
                const key = `${Recipe.collection}legacy-${encodeURIComponent(row.subject)}`;
                const recipe = new Recipe({
                    name: String(row.get(NAME) ?? 'Recipe'),
                    description,
                    servings: typeof recipeYield === 'number' ? String(recipeYield) : recipeYield,
                    ingredients: recipeIngredient,
                });
                recipe.mintUrl(key, false);
                recipeInstructions?.forEach((text: string, index: number) => {
                    recipe.relatedInstructions.attach({ text, position: index + 1 });
                });
                const memory = new InMemoryEngine;
                recipe.setEngine(memory);
                await recipe.save();
                await super.create(Recipe.collection, await memory.readOne(Recipe.collection, key), key);
                this.rows.rememberLegacy(key, row);
            } catch (error) {
                // eslint-disable-next-line no-console
                console.warn('Could not read an earlier Umai recipe', row.subject, error);
            }
        }
    }

    public async getCollections(): Promise<string[]> {
        return Object.keys(this.database);
    }

    public create(collection: string, document: EngineDocument, id?: string): Promise<string> {
        return this.enqueue(async () => {
            const memory = new InMemoryEngine;
            const key = await memory.create(collection, document, id);

            if (this.database[collection]?.[key]) {
                return super.create(collection, document, key);
            }

            await this.persist(collection, key, document);

            return super.create(collection, document, key);
        });
    }

    public update(collection: string, id: string, updates: EngineUpdates): Promise<void> {
        return this.enqueue(async () => {
            const row = await this.rows.read('recipe', id);
            const original = row
                ? (row.data as RecipeDocument).document
                : await super.readOne(collection, id);
            const memory = new InMemoryEngine;
            await memory.create(collection, objectDeepClone(original), id);
            await memory.update(collection, id, updates);
            const document = await memory.readOne(collection, id);

            await this.persist(collection, id, document);
            await super.update(collection, id, { $overwrite: document });
        });
    }

    public delete(collection: string, id: string): Promise<void> {
        return this.enqueue(async () => {
            await this.rows.delete('recipe', id);
            await super.delete(collection, id);
        });
    }

    private enqueue<T>(write: () => Promise<T>): Promise<T> {
        const result = this.writing.then(write);
        this.writing = result.then(() => undefined, () => undefined);

        return result;
    }

    private persist(collection: string, key: string, document: EngineDocument): Promise<void> {
        const resources = Array.isArray(document['@graph']) ? document['@graph'] : [document];
        const title = resources.flatMap(resource => {
            if (!resource || typeof resource !== 'object' || Array.isArray(resource) || resource instanceof Date) {
                return [];
            }

            return Object.entries(resource).filter(([field, value]) => (
                (field === 'name' || /[:/]name$/.test(field)) && typeof value === 'string'
            )).map(([, value]) => String(value));
        })[0] ?? 'Recipe';

        return this.rows.write('recipe', key, { collection, document }, title);
    }

}
