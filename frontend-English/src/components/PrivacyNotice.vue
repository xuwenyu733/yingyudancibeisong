<script setup lang="ts">
import { ref } from 'vue'
import { privacyNotice } from '../utils/child-privacy'
defineProps<{ modelValue: boolean }>()
defineEmits<{ (event:'update:modelValue', value:boolean): void }>()
const open=ref(false)
</script>
<template>
  <div class="privacy-notice">
    <button type="button" class="notice-open" :aria-expanded="open" @click="open=!open">{{ open ? '收起' : '查看' }}儿童个人信息保护规则</button>
    <div v-if="open" class="notice-body"><p v-for="line in privacyNotice" :key="line">{{ line }}</p></div>
    <button type="button" role="checkbox" :aria-checked="modelValue" class="guardian-consent" @click="$emit('update:modelValue', !modelValue)">
      {{ modelValue ? '☑' : '☐' }} 我是监护人，同意按上述规则处理孩子的学习和小屋资料
    </button>
  </div>
</template>
<style scoped>
.privacy-notice{grid-column:1/-1;width:100%;min-width:0;text-align:left;padding:8px 0;color:#25493e}
.notice-open,.guardian-consent{display:block;box-sizing:border-box;color:#175c4e;font-size:14px;font-weight:600;line-height:1.6;background:none;border:none;text-align:left;margin:0;padding:10px 4px;white-space:normal;cursor:pointer;width:100%}
.notice-open{text-decoration:underline;text-underline-offset:3px}
.guardian-consent{padding:10px;background:#f1f7f0;border:1px solid #c3ded4;border-radius:12px}
.guardian-consent[aria-checked="true"]{background:#e0f4eb;border-color:#07664b}
.notice-body{font-size:14px;line-height:1.75;padding:6px 12px}
.notice-body>*{margin:6px 0}
</style>
