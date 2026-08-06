<template>
  <div ref="root" class="app-select" :class="{ 'is-open': isOpen, 'is-disabled': disabled }">
    <button
      ref="trigger"
      v-bind="$attrs"
      class="app-select-trigger"
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      :aria-controls="listboxId"
      :aria-expanded="isOpen"
      :aria-activedescendant="activeDescendant"
      :disabled="disabled"
      @click="toggleMenu"
      @keydown="handleKeydown"
    >
      <span class="app-select-value" :class="{ 'is-placeholder': !selectedOption }">
        {{ selectedOption?.label || placeholder }}
      </span>
      <i class="pi pi-chevron-down app-select-chevron" aria-hidden="true" />
    </button>

    <Transition name="app-select-menu">
      <div
        v-if="isOpen"
        :id="listboxId"
        ref="menu"
        class="app-select-menu"
        role="listbox"
        :aria-label="menuLabel"
        @keydown="handleKeydown"
      >
        <button
          v-for="(option, index) in options"
          :id="optionId(index)"
          :key="`${String(option.value)}-${index}`"
          class="app-select-option"
          :class="{
            'is-active': index === activeIndex,
            'is-selected': isSelected(option)
          }"
          type="button"
          role="option"
          tabindex="-1"
          :aria-selected="isSelected(option)"
          :data-option-index="index"
          :disabled="option.disabled"
          @mouseenter="activeIndex = index"
          @click="selectOption(option)"
        >
          <span>{{ option.label }}</span>
          <i v-if="isSelected(option)" class="pi pi-check" aria-hidden="true" />
        </button>

        <p v-if="options.length === 0" class="app-select-empty">Brak dostępnych opcji</p>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import {
  Fragment,
  computed,
  isVNode,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useSlots,
  type VNode,
  type VNodeChild
} from 'vue';

defineOptions({ inheritAttrs: false });

type SelectValue = string | number;

interface SelectOption {
  value: SelectValue;
  label: string;
  disabled: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue?: SelectValue | null;
    disabled?: boolean;
    placeholder?: string;
    menuLabel?: string;
  }>(),
  {
    modelValue: '',
    disabled: false,
    placeholder: 'Wybierz opcję',
    menuLabel: 'Dostępne opcje'
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: SelectValue];
  change: [value: SelectValue];
}>();

let selectSequence = 0;
const listboxId = `app-select-listbox-${++selectSequence}`;
const slots = useSlots();
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const activeIndex = ref(-1);

function childText(children: VNode['children'] | VNodeChild): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }

  if (Array.isArray(children)) {
    return children
      .map((child) => (isVNode(child) ? childText(child.children) : childText(child)))
      .join('');
  }

  if (isVNode(children)) {
    return childText(children.children);
  }

  return '';
}

function collectOptions(nodes: VNode[], result: SelectOption[]) {
  for (const node of nodes) {
    if (node.type === 'option') {
      const value = (node.props?.value ?? '') as SelectValue;
      result.push({
        value,
        label: childText(node.children).replace(/\s+/g, ' ').trim(),
        disabled: node.props?.disabled === true || node.props?.disabled === ''
      });
      continue;
    }

    if (node.type === Fragment && Array.isArray(node.children)) {
      collectOptions(node.children.filter(isVNode), result);
    }
  }
}

const options = computed(() => {
  const result: SelectOption[] = [];
  collectOptions(slots.default?.() ?? [], result);
  return result;
});

const selectedOption = computed(() =>
  options.value.find((option) => String(option.value) === String(props.modelValue))
);

const activeDescendant = computed(() =>
  isOpen.value && activeIndex.value >= 0 ? optionId(activeIndex.value) : undefined
);

function optionId(index: number) {
  return `${listboxId}-option-${index}`;
}

function isSelected(option: SelectOption) {
  return String(option.value) === String(props.modelValue);
}

function firstEnabledIndex() {
  return options.value.findIndex((option) => !option.disabled);
}

function lastEnabledIndex() {
  for (let index = options.value.length - 1; index >= 0; index -= 1) {
    if (!options.value[index]?.disabled) return index;
  }
  return -1;
}

function selectedIndex() {
  const index = options.value.findIndex((option) => isSelected(option) && !option.disabled);
  return index >= 0 ? index : firstEnabledIndex();
}

async function focusActiveOption() {
  await nextTick();
  menu.value
    ?.querySelector<HTMLButtonElement>(`[data-option-index="${activeIndex.value}"]`)
    ?.focus({ preventScroll: true });
}

async function openMenu(preferLast = false) {
  if (props.disabled || isOpen.value) return;
  isOpen.value = true;
  activeIndex.value = preferLast ? lastEnabledIndex() : selectedIndex();
  await focusActiveOption();
}

function closeMenu(restoreFocus = false) {
  if (!isOpen.value) return;
  isOpen.value = false;
  activeIndex.value = -1;
  if (restoreFocus) void nextTick(() => trigger.value?.focus());
}

function toggleMenu() {
  if (isOpen.value) closeMenu();
  else void openMenu();
}

function moveActive(direction: 1 | -1) {
  if (options.value.length === 0) return;
  let nextIndex = activeIndex.value;

  for (let step = 0; step < options.value.length; step += 1) {
    nextIndex = (nextIndex + direction + options.value.length) % options.value.length;
    if (!options.value[nextIndex]?.disabled) {
      activeIndex.value = nextIndex;
      void focusActiveOption();
      return;
    }
  }
}

function selectOption(option: SelectOption) {
  if (option.disabled) return;
  emit('update:modelValue', option.value);
  emit('change', option.value);
  closeMenu(true);
}

function selectActiveOption() {
  const option = options.value[activeIndex.value];
  if (option) selectOption(option);
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!isOpen.value) void openMenu(event.key === 'ArrowUp');
    else moveActive(event.key === 'ArrowDown' ? 1 : -1);
    return;
  }

  if (event.key === 'Home' && isOpen.value) {
    event.preventDefault();
    activeIndex.value = firstEnabledIndex();
    void focusActiveOption();
    return;
  }

  if (event.key === 'End' && isOpen.value) {
    event.preventDefault();
    activeIndex.value = lastEnabledIndex();
    void focusActiveOption();
    return;
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (isOpen.value) selectActiveOption();
    else void openMenu();
    return;
  }

  if (event.key === 'Escape' && isOpen.value) {
    event.preventDefault();
    closeMenu(true);
  }
}

function handleDocumentPointerDown(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) closeMenu();
}

function handleWindowResize() {
  closeMenu();
}

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerDown);
  window.addEventListener('resize', handleWindowResize);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerDown);
  window.removeEventListener('resize', handleWindowResize);
});
</script>

<style>
.app-select {
  position: relative;
  width: 100%;
  min-width: 0;
}

.app-select.is-open {
  z-index: 350;
}

:is(.panel, .devices-catalog):has(.app-select.is-open) {
  position: relative;
  z-index: 320;
  overflow: visible !important;
}

.app-select-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-width: 0;
  min-height: 42px;
  padding: 8px 36px 8px 11px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: linear-gradient(145deg, var(--glass-highlight), transparent 76%), var(--panel-solid);
  color: var(--text);
  box-shadow: inset 0 1px 0 var(--glass-highlight);
  font: inherit;
  font-size: 0.84rem;
  font-weight: 680;
  line-height: 1.25;
  text-align: left;
  transition:
    border-color 150ms ease,
    background 150ms ease,
    box-shadow 150ms ease;
}

.app-select-trigger:hover:not(:disabled) {
  border-color: var(--border-strong);
  background: linear-gradient(145deg, var(--glass-highlight), transparent 66%), var(--panel-soft);
}

.app-select-trigger:focus-visible,
.app-select.is-open .app-select-trigger {
  outline: none;
  border-color: var(--teal);
  box-shadow: var(--focus-ring);
}

.app-select-value {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-select-value.is-placeholder {
  color: var(--text-muted);
}

.app-select .app-select-chevron {
  position: absolute;
  top: 50%;
  right: 13px;
  color: var(--text-muted);
  font-size: 0.68rem;
  transform: translateY(-50%);
  transition: transform 160ms ease;
  pointer-events: none;
}

.app-select.is-open .app-select-chevron {
  transform: translateY(-50%) rotate(180deg);
}

.app-select-menu {
  position: absolute;
  z-index: 220;
  top: calc(100% + 7px);
  right: 0;
  left: 0;
  overflow-y: auto;
  min-width: max(100%, 210px);
  max-height: 256px;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  background: color-mix(in srgb, var(--panel-solid) 94%, transparent);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    0 18px 42px rgba(38, 45, 36, 0.2);
  backdrop-filter: blur(20px) saturate(120%);
  transform-origin: top center;
}

.app-select-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 34px;
  padding: 7px 9px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text-soft);
  font: inherit;
  font-size: 0.8rem;
  font-weight: 650;
  line-height: 1.25;
  text-align: left;
  transition:
    background 120ms ease,
    color 120ms ease;
}

.app-select-option:hover:not(:disabled),
.app-select-option.is-active {
  background: var(--sidebar-active);
  color: var(--text);
}

.app-select-option.is-selected {
  background: color-mix(in srgb, var(--teal) 14%, transparent);
  color: var(--text);
}

.app-select-option > span {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-select .app-select-option > i {
  position: static;
  flex: 0 0 auto;
  margin-left: 10px;
  color: var(--teal);
  font-size: 0.72rem;
  transform: none;
}

.app-select-option:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.app-select-empty {
  margin: 0;
  padding: 10px;
  color: var(--text-muted);
  font-size: 0.78rem;
  text-align: center;
}

.app-select.is-disabled {
  opacity: 0.55;
}

:is(
    .telemetry-input-wrap,
    .events-input-wrap,
    .diagnostics-input-wrap,
    .configuration-input-wrap,
    .configuration-device-select,
    .provisioning-input-wrap,
    .jobs-input-wrap,
    .firmware-device-picker > span
  )
  .app-select-trigger {
  padding-left: 37px;
}

:is(
    .device-select-filter,
    .telemetry-input-wrap,
    .events-input-wrap,
    .diagnostics-input-wrap,
    .configuration-input-wrap,
    .configuration-device-select,
    .provisioning-input-wrap,
    .jobs-input-wrap,
    .firmware-device-picker
  ):has(.app-select):focus-within {
  box-shadow: none !important;
}

:root[data-theme='dark'] .app-select-trigger {
  background:
    linear-gradient(145deg, rgba(255, 255, 255, 0.035), transparent 72%), var(--dark-inset);
}

:root[data-theme='dark'] .app-select-trigger:hover:not(:disabled) {
  background: var(--dark-hover);
}

:root[data-theme='dark'] .app-select-menu {
  background: color-mix(in srgb, var(--dark-raised-strong) 95%, transparent);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.045),
    0 20px 48px rgba(0, 0, 0, 0.38);
}

.app-select-menu-enter-active,
.app-select-menu-leave-active {
  transition:
    opacity 130ms ease,
    transform 130ms ease;
}

.app-select-menu-enter-from,
.app-select-menu-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.985);
}

@media (prefers-reduced-motion: reduce) {
  .app-select-chevron,
  .app-select-menu-enter-active,
  .app-select-menu-leave-active {
    transition: none;
  }
}
</style>
