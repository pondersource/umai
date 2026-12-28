import { after, arrayWithoutIndex, objectWithout, shortId, tap } from '@noeldemartin/utils';

import Auth from '@/framework/core/facades/Auth';
import Cache from '@/framework/core/facades/Cache';
import Cloud from '@/framework/core/facades/Cloud';
import Errors from '@/framework/core/facades/Errors';
import Events from '@/framework/core/facades/Events';
import Router from '@/framework/core/facades/Router';
import Service from '@/framework/core/Service';
import UI from '@/framework/core/facades/UI';
import { restoreLocalChange } from '@/framework/cloud/local_changes';
import { translate } from '@/framework/utils/translate';
import type { LocalChange } from '@/framework/cloud/local_changes';

import Cookbook from '@/services/facades/Cookbook';
import Recipe from '@/models/Recipe';
import { escapeMarkdown } from '@/utils/markdown';
import type { StorageChange, StoredDocument } from '@/remote-storage';

declare module '@/framework/core/services/EventsService' {

    export interface EventsPayload {
        'remote-file-changed': string;
    }

}

/** Something this device lost to a version from another device, and that can be put back. */
interface Conflict {
    recipeUrl: string;
    name: string;
    type: 'changed' | 'deleted' | 'restored';
    useMine(): Promise<unknown>;
}

const DEBOUNCE_DELAY = 200;
const CACHE_DELAY = 50;
const CACHE_ATTEMPTS = 60;
const TOMBSTONE = '<https://vocab.noeldemartin.com/crdt/Tombstone>';
const CREATED_AT = '<https://vocab.noeldemartin.com/crdt/createdAt>';

function isAlive(document?: StoredDocument): document is StoredDocument {
    return !!document && !document.resource.triples?.some(triple => triple.includes(TOMBSTONE));
}

function getCreationDates(document: StoredDocument): string {
    return (document.resource.triples ?? []).filter(triple => triple.includes(CREATED_AT)).sort().join();
}

/**
 * Follows what other devices change in the storage.
 *
 * Synchronizing already merges the changes that different devices made to a recipe. When something that was done on
 * this device could not be kept, this service says so and offers to put it back.
 */
export default class ConflictsService extends Service {

    private changes: Map<string, StorageChange> = new Map();
    private changesTimeout: number | null = null;
    private applyingChanges: Promise<unknown> = Promise.resolve();
    private conflicts: Conflict[] = [];
    private snackbarId: string | null = null;

    protected async boot(): Promise<void> {
        await super.boot();

        Events.on('local-changes-lost', ({ model, changes }) => {
            model instanceof Recipe && this.onLocalChangesLost(model, changes);
        });
        Events.on('model-deleted-remotely', ({ model, dirty }) => {
            model instanceof Recipe && this.onRecipeDeleted(model, dirty);
        });
        Events.on('logout', () => {
            this.changes.clear();
            this.setConflicts([]);
        });

        window.ponderStorage.rs.recipes.onChange(change => this.onStorageChange(change));
    }

    private onStorageChange(change: StorageChange): void {
        const url = (change.newValue ?? change.oldValue)?.url;

        if (!url || url.endsWith('/') || (change.origin !== 'remote' && change.origin !== 'conflict')) {
            return;
        }

        const previousChange = this.changes.get(url);

        this.changes.set(
            url,
            previousChange && change.origin === 'remote' ? { ...previousChange, newValue: change.newValue } : change,
        );
        this.changesTimeout && window.clearTimeout(this.changesTimeout);
        this.changesTimeout = window.setTimeout(() => {
            this.applyingChanges = this.applyingChanges
                .then(() => this.applyChanges())
                .catch(error => Errors.report(error));
        }, DEBOUNCE_DELAY);
    }

    private async applyChanges(): Promise<void> {
        await Cloud.booted;
        await Cookbook.booted;
        await Cookbook.cookbook;

        const { remoteCookbookUrl } = Cookbook;

        if (!remoteCookbookUrl || !Auth.isLoggedIn()) {
            this.changes.clear();

            return;
        }

        const changes = [...this.changes.entries()].filter(([url]) => url.startsWith(remoteCookbookUrl));
        const recipeChanges = changes.filter(
            ([_, { oldValue, newValue }]) => (newValue ?? oldValue)?.resource.kind === 'rdf',
        );

        await Promise.all(changes.map(([url, change]) => this.waitUntilReplaced(url, change)));

        for (const [url, change] of changes) {
            await this.applyChange(url, change);
        }

        // Without automatic synchronization, new recipes wait. A lost edit doesn't, because it was synchronized before.
        if (recipeChanges.some(([_, { origin }]) => origin === 'conflict' || Cloud.autoSync !== false)) {
            await Cloud.sync();
        }

        for (const [url, change] of recipeChanges) {
            const recipe = this.findRecipe(url);

            if (change.origin === 'conflict' && !isAlive(change.oldValue) && isAlive(change.newValue) && recipe) {
                this.addConflict({
                    recipeUrl: recipe.url,
                    name: recipe.name,
                    type: 'restored',
                    useMine: () => Cookbook.deleteRecipe(recipe),
                });
            }
        }

        // The storage can change again in the meantime.
        changes.forEach(([url, change]) => this.changes.get(url) === change && this.changes.delete(url));
    }

    private async applyChange(url: string, change: StorageChange): Promise<void> {
        const { origin, oldValue, newValue, lastCommonValue } = change;

        if ((newValue ?? oldValue)?.resource.kind === 'file') {
            await this.applyFileChange(url, change);

            return;
        }

        const recipe = this.findRecipe(url);

        if (!recipe) {
            return;
        }

        if (!newValue) {
            this.onRecipeDeleted(recipe, recipe.url in Cloud.localModelUpdates);

            await recipe.delete();

            return;
        }

        if (
            origin === 'conflict' &&
            !lastCommonValue &&
            isAlive(oldValue) &&
            isAlive(newValue) &&
            getCreationDates(oldValue) !== getCreationDates(newValue)
        ) {
            // Two devices created different recipes with the same name, and those can't be merged.
            const copy = this.copyRecipe(recipe);

            await copy.save();
            await recipe.delete();

            UI.showSnackbar(translate('recipes.conflict_bothCreated', { name: escapeMarkdown(copy.name) }));
        }
    }

    private async applyFileChange(url: string, { origin, oldValue }: StorageChange): Promise<void> {
        await Cache.delete(url);
        await Events.emit('remote-file-changed', url);

        const recipe = Cookbook.recipes.find(recipe => recipe.imageUrls.includes(url));

        if (origin !== 'conflict' || !oldValue || !recipe) {
            return;
        }

        const { base64, contentType } = oldValue.resource;

        this.addConflict({
            recipeUrl: recipe.url,
            name: recipe.name,
            type: 'changed',
            useMine: async () => {
                await Auth.fetch(url, {
                    method: 'PUT',
                    headers: { 'Content-Type': contentType ?? 'image/png' },
                    body: Uint8Array.from(atob(base64 ?? ''), character => character.charCodeAt(0)),
                });
                await Cache.delete(url);
                await Events.emit('remote-file-changed', url);
            },
        });
    }

    /** The connection announces changes from other devices shortly before they can be read. */
    private async waitUntilReplaced(url: string, { newValue }: StorageChange): Promise<void> {
        for (let attempt = 0; attempt < CACHE_ATTEMPTS; attempt++) {
            const resource = await window.ponderStorage.rs.recipes.resources.peek(url, false).catch(() => null);

            if (resource !== null && resource?.etag === newValue?.resource.etag) {
                return;
            }

            await after({ milliseconds: CACHE_DELAY });
        }
    }

    private onLocalChangesLost(recipe: Recipe, changes: LocalChange[]): void {
        this.addConflict({
            recipeUrl: recipe.url,
            name: recipe.name,
            type: 'changed',
            useMine: () => this.restoreChanges(recipe.url, changes),
        });
    }

    private onRecipeDeleted(recipe: Recipe, dirty: boolean): void {
        const change = this.changes.get(recipe.getDocumentUrl() as string);
        const lostChanges = dirty || (change?.origin === 'conflict' && isAlive(change.oldValue));

        if (recipe.isSoftDeleted()) {
            return;
        }

        if (Router.currentRouteIs(/^recipes\.(show|history)$/) &&
            Router.currentRoute.value.params.recipe === recipe.slug) {
            Router.push({ name: 'home' });
        }

        if (!lostChanges) {
            this.setConflicts(this.conflicts.filter(({ recipeUrl }) => recipeUrl !== recipe.url));

            return;
        }

        const copy = this.copyRecipe(recipe);

        this.addConflict({
            recipeUrl: recipe.url,
            name: recipe.name,
            type: 'deleted',
            useMine: async () => {
                await copy.save();
                await Cloud.syncIfOnline(copy);
            },
        });
    }

    private async restoreChanges(recipeUrl: string, changes: LocalChange[]): Promise<void> {
        const recipe = Cookbook.recipes.find(recipe => recipe.url === recipeUrl);

        if (!recipe) {
            return;
        }

        for (const change of changes) {
            const model = recipe.getRelatedModels().find(model => model.url === change.model.url);

            model && restoreLocalChange(model, change);
        }

        await recipe.save();
        await Cloud.syncIfOnline(recipe);
    }

    /** The address of a deleted recipe can't be used again, so a copy gets a new one. */
    private copyRecipe(recipe: Recipe): Recipe {
        const attributes = objectWithout(
            recipe.getAttributes(),
            ['url', 'instructionStepUrls', 'listUrls', 'createdAt', 'updatedAt'],
        );

        return tap(new Recipe(attributes), copy => {
            recipe.sortedInstructions.forEach(
                ({ text }, index) => copy.relatedInstructions.attach({ text, position: index + 1 }),
            );

            copy.mintUrl(`${recipe.getDocumentUrl()}-${shortId()}`, false);
        });
    }

    private findRecipe(documentUrl: string): Recipe | null {
        return Cookbook.recipes.find(recipe => recipe.getDocumentUrl() === documentUrl) ?? null;
    }

    private addConflict(conflict: Conflict): void {
        const isSame = ({ recipeUrl, type }: Conflict) => recipeUrl === conflict.recipeUrl && type === conflict.type;
        const index = this.conflicts.findIndex(isSame);
        const previous = this.conflicts[index];

        if (!previous) {
            this.setConflicts([...this.conflicts, conflict]);

            return;
        }

        this.setConflicts([
            ...arrayWithoutIndex(this.conflicts, index),
            {
                ...conflict,
                useMine: async () => {
                    await previous.useMine();
                    await conflict.useMine();
                },
            },
        ]);
    }

    private setConflicts(conflicts: Conflict[]): void {
        this.conflicts = conflicts;

        if (conflicts.length === 0) {
            this.snackbarId && UI.hideSnackbar(this.snackbarId);
            this.snackbarId = null;

            return;
        }

        const message = this.getMessage(conflicts);
        const actions = [
            {
                text: conflicts.length === 1
                    ? translate('recipes.conflict_useMine')
                    : translate('recipes.conflict_useAllMine'),
                handler: () => this.useMine(conflicts),
            },
            {
                text: translate('recipes.conflict_dismiss'),
                handler: () => this.setConflicts([]),
            },
        ];

        if (this.snackbarId) {
            UI.updateSnackbar(this.snackbarId, { message, actions });

            return;
        }

        this.snackbarId = UI.showSnackbar(message, { persistent: true, actions });
    }

    private getMessage(conflicts: Conflict[]): string {
        const [conflict] = conflicts;

        if (conflicts.length !== 1 || !conflict) {
            return translate('recipes.conflict_many', { count: conflicts.length });
        }

        return translate(`recipes.conflict_${conflict.type}`, { name: escapeMarkdown(conflict.name) });
    }

    private async useMine(conflicts: Conflict[]): Promise<void> {
        this.setConflicts([]);

        for (const conflict of conflicts) {
            try {
                await conflict.useMine();
            } catch (error) {
                Errors.report(error);
            }
        }
    }

}
