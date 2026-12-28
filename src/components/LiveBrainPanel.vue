<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { LiveBrainBundle } from "../types";
import {
  liveCustomTabs,
  livePetOverlays,
  liveRingActions,
  liveRuntimeError,
  liveStageWidgets,
} from "../utils/liveBrainRuntime";

const props = defineProps<{
  bundle: LiveBrainBundle | null;
  aiEnabled: boolean;
  busy: boolean;
  statusMsg: string;
}>();

const emit = defineEmits<{
  (e: "evolve-brain", directive: string): void;
  (e: "repair-brain"): void;
  (e: "rollback-brain", gen: number): void;
  (e: "toggle-auto", enabled: boolean): void;
  (e: "save-manual", files: Record<string, string>): void;
}>();

const directive = ref("");
const showCode = ref(false);
const activeFile = ref("brain.mjs");
const draftFiles = ref<Record<string, string>>({});

watch(
  () => props.bundle,
  (b) => {
    if (!b) return;
    draftFiles.value = { ...b.files };
    if (!draftFiles.value[activeFile.value]) {
      activeFile.value = Object.keys(draftFiles.value)[0] || "brain.mjs";
    }
  },
  { immediate: true }
);

const fileNames = computed(() => Object.keys(draftFiles.value));
const reversedGens = computed(() =>
  props.bundle ? [...props.bundle.manifest.generations].reverse() : []
);
const currentGenInfo = computed(() => {
  if (!props.bundle) return null;
  return props.bundle.manifest.generations.find(
    (g) => g.gen === props.bundle!.manifest.currentGen
  );
});

function triggerEvolve() {
  emit("evolve-brain", directive.value.trim());
  directive.value = "";
}

function saveManualEdit() {
  emit("save-manual", { ...draftFiles.value });
}
</script>

<template>
  <div class="brain-panel scroll-thin">
    <div class="card head-card">
      <div class="head-row">
        <div>
          <div class="card-title">🧬 活体内核 (live-brain) · 自主改写软件本体</div>
          <div class="sub-txt">
            当前世代：<b>Gen-{{ bundle?.manifest.currentGen ?? 0 }}</b>
            {{ currentGenInfo ? `· ${currentGenInfo.title}` : "" }}
          </div>
        </div>
        <div class="stats-pills">
          <span>扩展页 {{ liveCustomTabs.length }}</span>
          <span>环钮 {{ liveRingActions.length }}</span>
          <span>挂件 {{ livePetOverlays.length + liveStageWidgets.length }}</span>
        </div>
      </div>

      <label class="auto-toggle">
        <input
          type="checkbox"
          :checked="bundle?.manifest.autoEvolveOnMonsterEvolve ?? false"
          @change="emit('toggle-auto', ($event.target as HTMLInputElement).checked)"
        />
        <span>怪兽每次进化时，自动同步让 AI 自主进化软件本体（带 3 次自愈与崩溃回滚保护）</span>
      </label>
    </div>

    <div v-if="statusMsg" class="status-banner">{{ statusMsg }}</div>
    <div v-if="liveRuntimeError" class="err-banner">
      <div><strong>⚠️ 活体运行时检测到报错：</strong>{{ liveRuntimeError.slice(0, 220) }}</div>
      <button class="retro-btn" :disabled="busy || !aiEnabled" @click="emit('repair-brain')">
        🔧 立即交给 AI 自愈修复
      </button>
    </div>

    <div class="card">
      <div class="card-title">触发 AI 自主改写源码 & 热重载</div>
      <div class="evolve-row">
        <input
          v-model="directive"
          class="dir-input"
          placeholder="可选灵感引导（留空 = 100% 放飞，让 AI 按你喂的数据自主发明新界面/工具/玩法）"
          :disabled="busy"
        />
        <button
          class="retro-btn primary"
          :disabled="busy || !aiEnabled"
          @click="triggerEvolve"
        >
          {{ busy ? "AI 编写与热重载中..." : "🧬 自主进化软件" }}
        </button>
      </div>
      <div v-if="!aiEnabled" class="warn-tip">
        请先在「AI 混合」页面配置并启用 AI 接口，再启动活体软件自主进化。
      </div>
    </div>

    <div class="card">
      <div class="code-header">
        <span class="card-title" style="margin: 0;">活体实时源码 (%APPDATA%\bitmon\live-brain\current)</span>
        <button class="mini-btn" @click="showCode = !showCode">
          {{ showCode ? "收起源码" : "👁 查看 / 手动改写活体源码" }}
        </button>
      </div>

      <template v-if="showCode">
        <div class="file-tabs">
          <button
            v-for="fn in fileNames"
            :key="fn"
            :class="{ on: activeFile === fn }"
            @click="activeFile = fn"
          >
            {{ fn }}
          </button>
        </div>
        <textarea
          v-model="draftFiles[activeFile]"
          class="code-editor scroll-thin"
          spellcheck="false"
        ></textarea>
        <div class="editor-ops">
          <button class="retro-btn primary" :disabled="busy" @click="saveManualEdit">
            🔥 保存并立即热重载
          </button>
        </div>
      </template>
    </div>

    <div class="card">
      <div class="card-title">软件世代进化历史（任意世代一键无损回溯）</div>
      <div class="gen-list">
        <div
          v-for="g in reversedGens"
          :key="g.id"
          class="gen-item"
          :class="{ active: g.gen === bundle?.manifest.currentGen }"
        >
          <div class="gen-top">
            <div>
              <strong>Gen-{{ g.gen }} · {{ g.title }}</strong>
              <span v-if="g.gen === bundle?.manifest.currentGen" class="cur-tag">运行中</span>
              <span v-if="!g.healthy" class="bad-tag">曾异常</span>
            </div>
            <button
              v-if="g.gen !== bundle?.manifest.currentGen"
              class="mini-btn"
              :disabled="busy"
              @click="emit('rollback-brain', g.gen)"
            >
              ⏪ 回溯到此世代
            </button>
          </div>
          <div class="gen-log">{{ g.changelog }}</div>
          <div class="gen-meta">{{ g.triggerSummary }} · 文件: {{ g.files.join(", ") }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.brain-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding-right: 4px;
}
.card {
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
}
.card-title {
  font-size: 11px;
  color: var(--accent-cyan);
  font-weight: 700;
  margin-bottom: 5px;
}
.head-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}
.sub-txt {
  font-size: 11px;
  color: #cbd5e1;
}
.stats-pills {
  display: flex;
  gap: 4px;
}
.stats-pills span {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #101929;
  border: 1px solid #2b3c57;
  color: #93c5fd;
}
.auto-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 7px;
  font-size: 10px;
  color: #a7f3d0;
  cursor: pointer;
}
.status-banner {
  background: #122a3a;
  border: 1px solid #38bdf8;
  color: #bae6fd;
  border-radius: 5px;
  padding: 6px 8px;
  font-size: 11px;
}
.err-banner {
  background: #3b171b;
  border: 1px solid #f87171;
  color: #fecaca;
  border-radius: 5px;
  padding: 6px 8px;
  font-size: 11px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.evolve-row {
  display: flex;
  gap: 6px;
}
.dir-input {
  flex: 1;
  background: #0a1019;
  color: #e2e8f0;
  border: 1px solid #2e405e;
  border-radius: 4px;
  padding: 6px 8px;
  font-size: 11px;
  font-family: inherit;
}
.warn-tip {
  margin-top: 5px;
  font-size: 10px;
  color: #fbbf24;
}
.code-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.mini-btn {
  background: #172031;
  color: #cbd5e1;
  border: 1px solid #354766;
  border-radius: 3px;
  padding: 2px 8px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}
.mini-btn:hover:not(:disabled) {
  border-color: var(--accent-cyan);
  color: #fff;
}
.file-tabs {
  display: flex;
  gap: 4px;
  margin: 7px 0 5px;
}
.file-tabs button {
  background: #0d1320;
  color: #94a3b8;
  border: 1px solid #26354d;
  border-radius: 3px;
  padding: 3px 8px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}
.file-tabs button.on {
  background: #17253b;
  color: #e2e8f0;
  border-color: var(--accent-cyan);
}
.code-editor {
  width: 100%;
  height: 180px;
  background: #070c14;
  color: #86efac;
  border: 1px solid #26354d;
  border-radius: 4px;
  padding: 7px;
  font-family: Consolas, Monaco, monospace;
  font-size: 11px;
  box-sizing: border-box;
  resize: vertical;
}
.editor-ops {
  margin-top: 6px;
  display: flex;
  justify-content: flex-end;
}
.gen-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.gen-item {
  background: #0c121e;
  border: 1px solid #24324a;
  border-radius: 4px;
  padding: 6px 8px;
}
.gen-item.active {
  border-left: 3px solid #4ade80;
}
.gen-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  font-size: 11px;
}
.cur-tag {
  margin-left: 5px;
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 3px;
  background: #14532d;
  color: #86efac;
}
.bad-tag {
  margin-left: 5px;
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 3px;
  background: #7f1d1d;
  color: #fecaca;
}
.gen-log {
  margin-top: 3px;
  font-size: 11px;
  color: #cbd5e1;
  line-height: 1.4;
}
.gen-meta {
  margin-top: 3px;
  font-size: 10px;
  color: #64748b;
}
</style>
