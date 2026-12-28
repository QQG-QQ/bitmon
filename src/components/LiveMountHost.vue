<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { getActiveLiveCtx, LiveRenderer, liveRuntimeError } from "../utils/liveBrainRuntime";

const props = defineProps<{
  renderer: LiveRenderer;
  hostKey?: string;
  overlay?: boolean;
}>();

const elRef = ref<HTMLElement | null>(null);
const localErr = ref("");
let cleanupFn: (() => void) | null = null;

function unmountCurrent() {
  if (cleanupFn) {
    try { cleanupFn(); } catch { /* ignore */ }
    cleanupFn = null;
  }
  if (elRef.value) elRef.value.innerHTML = "";
}

function mountCurrent() {
  unmountCurrent();
  localErr.value = "";
  const el = elRef.value;
  const ctx = getActiveLiveCtx();
  if (!el || !ctx || typeof props.renderer !== "function") return;
  try {
    const ret = props.renderer(el, ctx);
    if (typeof ret === "function") cleanupFn = ret;
  } catch (err: any) {
    const msg = err?.stack || err?.message || String(err);
    localErr.value = msg;
    liveRuntimeError.value = msg;
  }
}

onMounted(mountCurrent);
watch(() => [props.renderer, props.hostKey], mountCurrent);
onBeforeUnmount(unmountCurrent);
</script>

<template>
  <div class="live-mount-wrap" :class="{ overlay }">
    <div v-if="localErr && !overlay" class="live-err-box">
      <strong>⚠️ 活体进化界面渲染报错（已隔离，不影响主程序）：</strong>
      <pre>{{ localErr }}</pre>
    </div>
    <div ref="elRef" class="live-mount-inner" :class="{ overlay }"></div>
  </div>
</template>

<style scoped>
.live-mount-wrap {
  width: 100%;
  height: 100%;
  overflow: auto;
}
.live-mount-wrap.overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
  z-index: 6;
}
.live-mount-inner {
  width: 100%;
  height: 100%;
}
.live-mount-inner.overlay {
  pointer-events: none;
}
.live-err-box {
  background: #3b171b;
  border: 1px solid #f87171;
  color: #fecaca;
  border-radius: 6px;
  padding: 8px;
  font-size: 11px;
  margin-bottom: 8px;
}
.live-err-box pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  font-size: 10px;
}
</style>
