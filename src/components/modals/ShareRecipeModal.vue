<template>
    <AppModal>
        <template #title>
            <div class="flex justify-between">
                {{ $t('recipes.share') }}
                <RecipeAccessControl v-if="requiresPermissions && !moduleStorage" :recipe="recipe" />
            </div>
        </template>

        <template #default="{ close }">
            <RecipeShareOptions v-model="shareOption" />
            <div v-if="requiresPermissions && moduleStorage" class="mt-4 flex flex-col gap-2">
                <p>Share a public copy of this recipe. Your cookbook stays private.</p>
                <CoreButton :disabled="sharing" @click="publishRecipe">
                    {{ sharing ? 'Saving public copy…' : publicUrl ? 'Update public copy' : 'Create public link' }}
                </CoreButton>
                <CoreButton v-if="publicUrl" :disabled="sharing" @click="removePublicCopy">
                    Remove public copy
                </CoreButton>
                <p v-if="sharingError" role="alert">
                    {{ sharingError }}
                </p>
            </div>
            <CoreClipboard v-if="clipboardContent" class="mt-4 max-w-prose" :text="clipboardContent" />
            <p v-if="warning" class="text-red-500 flex self-start mt-2 max-w-prose">
                <i-zondicons-exclamation-outline class="w-4 h-4 mt-1 mr-2 flex-shrink-0" />
                {{ warning }}
            </p>
            <CoreMarkdown v-else-if="shareOption === 'print'" class="mt-4" :text="$t('recipes.print_info')" />
            <div class="flex flex-col justify-between items-end mt-4 gap-y-2 md:flex-row md:gap-x-2 md:gap-y-0">
                <label v-if="shareOption === 'jsonld'" class="cursor-pointer flex items-center self-start mb-4 md:mb-0">
                    <CoreToggle v-model="includeHistory" />
                    <p class="ml-2">{{ $t('recipes.download_includeHistory') }}</p>
                </label>
                <span v-else />
                <CoreButton
                    v-if="shareOption === 'jsonld'"
                    @click="downloadRecipe(close)"
                >
                    <i-pepicons-cloud-down class="w-6 h-6" aria-hidden="true" />
                    <span class="ml-2">{{ $t('recipes.download') }}</span>
                </CoreButton>
                <CoreButton
                    v-if="shareOption === 'print' && $browser.supportsPrinting"
                    @click="close().then(() => print())"
                >
                    <i-pepicons-file class="w-6 h-6" aria-hidden="true" />
                    <span class="ml-2">{{ $t('recipes.print') }}</span>
                </CoreButton>
                <CoreButton
                    v-else-if="shareOption !== 'print' && clipboardContent && $browser.supportsSharing"
                    @click="close(), share()"
                >
                    <i-pepicons-share-android class="w-6 h-6" aria-hidden="true" />
                    <span class="ml-2">{{ $t('recipes.share') }}</span>
                </CoreButton>
            </div>
        </template>
    </AppModal>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { after, objectWithoutEmpty, stringExcerpt, urlRoot } from '@noeldemartin/utils';

import Browser from '@/framework/core/facades/Browser';
import Errors from '@/framework/core/facades/Errors';
import Router from '@/framework/core/facades/Router';
import UI from '@/framework/core/facades/UI';
import { requiredObjectProp } from '@/framework/utils/vue';
import { translate } from '@/framework/utils/translate';

import Cookbook from '@/services/facades/Cookbook';
import { RecipeShareOption } from '@/components/recipe/RecipeShareOptions';
import type Recipe from '@/models/Recipe';

const { recipe } = defineProps({
    recipe: requiredObjectProp<Recipe>(),
});

const moduleStorage = window.ponderStorage;
let publicUrl = $ref<string | undefined>();
let sharing = $ref(false);
let sharingError = $ref('');
onMounted(async () => {
    if (moduleStorage && Cookbook.isRemote) {
        publicUrl = await moduleStorage.api.getPublicURL(recipe.requireDocumentUrl());
    }
});
async function publishRecipe() {
    sharing = true;
    sharingError = '';
    try {
        const related = recipe.imageUrl?.startsWith(moduleStorage.api.root) ? [recipe.imageUrl] : [];
        publicUrl = await moduleStorage.api.publish(recipe.requireDocumentUrl(), related);
    } catch (error) {
        sharingError = error instanceof Error ? error.message : 'The public copy could not be saved.';
    } finally {
        sharing = false;
    }
}
async function removePublicCopy() {
    sharing = true;
    sharingError = '';
    try {
        await moduleStorage.api.unpublish(recipe.requireDocumentUrl());
        publicUrl = undefined;
    } catch (error) {
        sharingError = error instanceof Error ? error.message : 'The public copy could not be removed.';
    } finally {
        sharing = false;
    }
}
const includeHistory = $ref(false);
const shareOption = $ref<RecipeShareOption>(Cookbook.isRemote ? RecipeShareOption.Umai : RecipeShareOption.JsonLD);
const clipboardContents: Record<RecipeShareOption, string | null> = $computed(() => ({
    [RecipeShareOption.Umai]:
        moduleStorage && !publicUrl ? null : urlRoot(location.href) +
        Router.resolve({ name: 'viewer', query: { url: publicUrl ?? recipe.getDocumentUrl() } }).href,
    [RecipeShareOption.Solid]: moduleStorage ? publicUrl ?? null : recipe.url,
    [RecipeShareOption.JsonLD]: JSON.stringify(recipe.toExternalJsonLD({ includeHistory }), null, 2),
    [RecipeShareOption.Print]: null,
}));
const clipboardContent = $computed(() => clipboardContents[shareOption as RecipeShareOption & PropertyKey]);
const requiresPermissions = $computed(() => {
    if (!Cookbook.isRemote) {
        return false;
    }

    return shareOption === RecipeShareOption.Umai || shareOption === RecipeShareOption.Solid;
});
const warning = $computed(() => {
    if (shareOption === RecipeShareOption.Print && !Browser.supportsPrinting) {
        return translate('recipes.print_unsupportedBrowser');
    }

    if (moduleStorage || !requiresPermissions || recipe.isPrivate === false) {
        return;
    }

    return recipe.isPrivate
        ? translate('recipes.accessControl.warning_private')
        : translate('recipes.accessControl.warning_unknown');
});

async function downloadRecipe(close: () => Promise<void>): Promise<void> {
    try {
        await recipe.download({ includeHistory });
        await close();
    } catch (error) {
        UI.showSnackbar(error instanceof Error ? error.message : String(error));
    }
}

function share() {
    const removeHandler = Errors.handleErrors(error => error instanceof Error && error.name === 'AbortError');

    navigator.share(objectWithoutEmpty({
        title: recipe.name,
        text: recipe.description ? stringExcerpt(recipe.description) : null,
        url: clipboardContent,
    }));

    after({ seconds: 60 }).then(() => removeHandler());
}

function print() {
    window.print();
}
</script>
