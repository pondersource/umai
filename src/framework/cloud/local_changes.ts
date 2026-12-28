import { arrayFrom } from '@noeldemartin/utils';
import { Metadata, Operation, PropertyOperation, RemovePropertyOperation, SolidACLAuthorization } from 'soukai-solid';
import type { SetPropertyOperation, SolidModel } from 'soukai-solid';

/** What a person did to a field on this device, and the storage doesn't have yet. */
export interface LocalChange {
    model: SolidModel;
    field: string;
    /** The new value, for fields with only one. */
    value?: unknown;
    /** The items that were added to or removed from a list. */
    added?: unknown[];
    removed?: unknown[];
}

const contains = (items: unknown[], value: unknown) => items.some(item => isSame(item, value));

function isSame(a: unknown, b: unknown): boolean {
    return (a ?? null) === (b ?? null) || JSON.stringify(a) === JSON.stringify(b);
}

function getTrackedModels(model: SolidModel): SolidModel[] {
    return model.getRelatedModels().filter(
        related =>
            !(related instanceof Metadata) &&
            !(related instanceof Operation) &&
            !(related instanceof SolidACLAuthorization),
    );
}

function getListItems(operations: PropertyOperation[]): unknown[] {
    return operations.flatMap(operation => arrayFrom((operation as SetPropertyOperation).value as unknown));
}

/** Call this before synchronizing the models, because that shares their operations. */
export function getLocalChanges(localModel: SolidModel, remoteModel: SolidModel): LocalChange[] {
    const remoteOperationUrls = new Set(
        getTrackedModels(remoteModel).flatMap(model => (model.operations ?? []).map(operation => operation.url)),
    );

    return getTrackedModels(localModel).flatMap(model => {
        const operations = (model.operations ?? []).filter(
            (operation): operation is PropertyOperation =>
                operation instanceof PropertyOperation &&
                !remoteOperationUrls.has(operation.url) &&
                // These hold the original values, which are only written down with the first change.
                operation.date?.getTime() !== model.metadata?.createdAt?.getTime(),
        );

        return Object.keys(model.static('fields')).flatMap((field): LocalChange[] => {
            const property = model.static().getFieldRdfProperty(field);
            const fieldOperations = operations.filter(operation => operation.property === property);

            if (fieldOperations.length === 0)
                return [];

            const value = model.getAttribute<unknown>(field);

            if (!Array.isArray(value))
                return [{ model, field, value }];

            const isRemoval = (operation: PropertyOperation) => operation instanceof RemovePropertyOperation;
            const added = getListItems(fieldOperations.filter(operation => !isRemoval(operation)));
            const removed = getListItems(fieldOperations.filter(isRemoval));

            return [{
                model,
                field,
                added: value.filter(item => contains(added, item)),
                removed: removed.filter(item => !contains(value, item)),
            }];
        });
    });
}

/** Whether a change is gone after synchronizing, because another device changed the same thing later. */
export function isLost({ model, field, value, added, removed }: LocalChange): boolean {
    const currentValue = model.getAttribute<unknown>(field);

    if (!Array.isArray(currentValue))
        return !isSame(currentValue, value);

    return !!added?.some(item => !contains(currentValue, item))
        || !!removed?.some(item => contains(currentValue, item));
}

export function restoreLocalChange(model: SolidModel, { field, value, added, removed }: LocalChange): void {
    const currentValue = model.getAttribute<unknown>(field);

    model.setAttribute(
        field,
        Array.isArray(currentValue)
            ? [
                ...currentValue.filter(item => !contains(removed ?? [], item)),
                ...(added ?? []).filter(item => !contains(currentValue, item)),
            ]
            : value,
    );
}
