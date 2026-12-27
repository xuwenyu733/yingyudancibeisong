<template>
  <!-- #ifdef H5 -->
  <view class="option-picker">
    <view aria-hidden="true"><slot /></view>
    <select
      class="option-native" :aria-label="label" :value="value"
      :disabled="disabled || range.length === 0" @change="choose"
    >
      <option v-for="(name, index) in range" :key="index" :value="index">{{ name }}</option>
    </select>
  </view>
  <!-- #endif -->
  <!-- #ifndef H5 -->
  <picker mode="selector" :range="range" :value="value" :disabled="disabled || range.length === 0"
    :aria-label="label" @change="emit('change', $event)">
    <slot />
  </picker>
  <!-- #endif -->
</template>

<script setup lang="ts">
const props = defineProps<{ label: string; range: string[]; value: number; disabled?: boolean }>();
const emit = defineEmits<{ (event: "change", detail: { detail: { value: number | string } }): void }>();

// #ifdef H5
// A wheel that stops on an exact row may never fire the CSS transition event.
// Let the browser commit the selected option, including touch and keyboard input.
function choose(event: Event) {
  const target = event.target as HTMLSelectElement;
  const index = target.selectedIndex;
  // A failed save must still permit choosing the same option again. The
  // visible text and the native control follow the confirmed value together.
  target.selectedIndex = props.value;
  if (!props.disabled && index >= 0 && index < props.range.length && index !== props.value) {
    emit("change", { detail: { value: index } });
  }
}
// #endif
</script>

<style scoped>
/* #ifdef H5 */
.option-picker { position: relative; min-width: 0; max-width: 100%; box-sizing: border-box; overflow: hidden; }
.option-native {
  position: absolute;
  inset: 0;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  appearance: none;
  width: 100%;
  height: 100%;
  font-size: 16px;
  opacity: 0;
  cursor: pointer;
}
.option-picker:focus-within { border-radius: 12px; outline: 2px solid #16785c; outline-offset: 2px; }
/* #endif */
</style>
