<template>
  <span class="status-badge" :class="toneClass">
    <span class="status-dot" />
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  label: string;
}>();

const toneClass = computed(() => {
  const value = props.label.toUpperCase();
  if (
    [
      'ONLINE',
      'ACTIVE',
      'SUCCEEDED',
      'PROVISIONED',
      'RESOLVED',
      'VALID',
      'APPLIED',
      'UPLOADED'
    ].includes(value)
  ) {
    return 'status-good';
  }
  if (
    [
      'OFFLINE',
      'INACTIVE',
      'QUEUED',
      'IN_PROGRESS',
      'PENDING',
      'ACKNOWLEDGED',
      'VALIDATED'
    ].includes(value)
  ) {
    return 'status-muted';
  }
  if (
    [
      'WARNING',
      'ALARM',
      'RETRYING',
      'TOKEN_ISSUED',
      'DOWNLOADING',
      'INSTALLING',
      'TRIAL',
      'ROLLED_BACK'
    ].includes(value)
  ) {
    return 'status-warn';
  }
  return 'status-danger';
});
</script>
