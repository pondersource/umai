<template>
    <div
        class="flex rounded-md shadow overflow-hidden pointer-events-auto"
        :class="{
            'flex-col sm:flex-row': actions.length > 1,
            'bg-white text-gray-900': isInfo,
            'bg-red-200 text-red-800': isError,
        }"
    >
        <div class="p-4">
            <slot />
        </div>
        <div v-if="actions.length > 0" class="flex shrink-0 divide-x divide-white/30">
            <button
                v-for="(action, index) of actions"
                :key="index"
                type="button"
                class="flex-grow p-4 text-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-white"
                :class="{
                    'bg-primary-600 hover:bg-primary-700': isInfo,
                    'bg-red-500 hover:bg-red-600': isError,
                }"
                @click="action.handler(), $emit('hide')"
            >
                {{ action.text }}
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import { arrayProp, enumProp } from '@/framework/utils/vue';
import { SnackbarStyle } from '@/framework/core/services/UIService';
import type { SnackbarAction } from '@/framework/core/services/UIService';

const { style } = defineProps({
    actions: arrayProp<SnackbarAction>(),
    style: enumProp(SnackbarStyle),
});

defineEmits(['hide']);

const isError = $computed(() => style === SnackbarStyle.Error);
const isInfo = $computed(() => style === SnackbarStyle.Info);
</script>
