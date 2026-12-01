<template>
    <form v-on="atomicEvents" @submit.prevent="submit()">
        <slot />
    </form>
</template>

<script setup lang="ts">
import { provide } from 'vue';

import { inAtomic } from '@/atomic/runtime';
import { requiredObjectProp } from '@/framework/utils/vue';
import type Form from '@/framework/forms/Form';

const { form } = defineProps({
    form: requiredObjectProp<Form>(),
});
const emit = defineEmits(['submit']);

const submitSelector = 'button[type=submit], input[type=submit], input[type=image]';
const entryInputTypes = ['email', 'number', 'password', 'search', 'tel', 'text', 'url'];
const atomicEvents = inAtomic ? { click: onAtomicClick, keydown: onAtomicKeydown } : {};

provide('form', form);

// The Atomic sandbox blocks native form submission before the submit event fires.
function onAtomicClick(event: MouseEvent): void {
    const nativeForm = event.currentTarget;
    const submitter = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement | HTMLInputElement>(submitSelector)
        : null;

    if (event.defaultPrevented || !submitter || !(nativeForm instanceof HTMLFormElement) ||
        submitter.form !== nativeForm || submitter.matches(':disabled')) {
        return;
    }

    event.preventDefault();
    if (nativeForm.reportValidity()) {
        submit();
    }
}

function onAtomicKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.key !== 'Enter' ||
        !(event.target instanceof HTMLInputElement) || !entryInputTypes.includes(event.target.type)) {
        return;
    }

    const submitter = event.target.form?.querySelector<HTMLButtonElement | HTMLInputElement>(submitSelector);

    if (submitter) {
        event.preventDefault();
        submitter.click();
    }
}

async function submit() {
    if (!form.submit()) return;

    emit('submit', form.data());
}
</script>
