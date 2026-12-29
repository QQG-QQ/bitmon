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
  monsterName?: string;
  monsterStage?: number;
}>();

const emit = defineEmits<{
  (e: "evolve-brain", directive: string): void;
  (e: "cancel-brain"): void;
  (e: "repair-brain"): void;
  (e: "rollback-brain", gen: number): void;
  (e: "toggle-auto", enabled: boolean): void;
  (e: "toggle-unrestricted", enabled: boolean): void;
  (e: "change-style", style: "incremental" | "radical"): void;
  (e: "save-manual", files: Record<string, string>): void;
}>();

const directive = ref("");
const showCode = ref(false);
const activeFile = ref("main-brain.mjs");
const draftFiles = ref<Record<string, string>>({});

watch(
  () => props.bundle,
  (b) => {
    if (!b) return;
    draftFiles.value = { ...b.files };
    if (!draftFiles.value[activeFile.value]) {
      activeFile.value = draftFiles.value["main-brain.mjs"]
        ? "main-brain.mjs"
        : Object.keys(draftFiles.value)[0] || "brain.mjs";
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
const combinedErr = computed(() => {
  const mErr = props.bundle?.mainStatus && !props.bundle.mainStatus.ok ? props.bundle.mainStatus.error : "";
  return mErr || liveRuntimeError.value || "";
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
          <div class="card-title">🧬 双端活体内核 (main-brain + brain) · 档位3 完全自主进化</div>
          <div class="sub-txt">
            专属绑定：<b>S{{ monsterStage ?? 0 }} {{ monsterName || "当前怪兽" }}</b>（独立演进，切换其他怪兽互不共享）
            · 世代 <b>Gen-{{ bundle?.manifest.currentGen ?? 0 }}</b>
            {{ currentGenInfo ? `· ${currentGenInfo.title}` : "" }}
          </div>
        </div>
        <div class="stats-pills">
          <span :class="{ ok: bundle?.mainStatus?.ok }">
            主进程 {{ bundle?.mainStatus?.ok ? "🟢" : "🔴" }}
          </span>
          <span>钩子 {{ bundle?.mainStatus?.hookCount ?? 0 }}</span>
          <span>IPC {{ bundle?.mainStatus?.ipcChannels?.length ?? 0 }}</span>
          <span>页面 {{ liveCustomTabs.length }}</span>
          <span>挂件 {{ livePetOverlays.length + liveStageWidgets.length + liveRingActions.length }}</span>
        </div>
      </div>

      <div class="style-row">
        <span class="style-label">进化风格：</span>
        <button
          class="style-pill"
          :class="{ on: (bundle?.manifest.evolutionStyle || 'incremental') === 'incremental' }"
          :disabled="busy"
          @click="emit('change-style', 'incremental')"
        >
          🌱 稳健增量（保留原框架+加功能）
        </button>
        <button
          class="style-pill radical"
          :class="{ on: bundle?.manifest.evolutionStyle === 'radical' }"
          :disabled="busy"
          @click="emit('change-style', 'radical')"
        >
          🔥 激进重构（允许 AI 接管并彻底重写整套界面框架）
        </button>
      </div>

      <div class="toggle-col">
        <label class="auto-toggle unrestricted">
          <input
            type="checkbox"
            :checked="bundle?.manifest.unrestrictedMode ?? true"
            @change="emit('toggle-unrestricted', ($event.target as HTMLInputElement).checked)"
          />
          <span>🔓 档位 3 完全体权限（无功能/槽位/容量上限，主进程可直改引擎规则、建独立窗口与调用完整 Node.js 能力）</span>
        </label>
        <label class="auto-toggle">
          <input
            type="checkbox"
            :checked="bundle?.manifest.autoEvolveOnMonsterEvolve ?? false"
            @change="emit('toggle-auto', ($event.target as HTMLInputElement).checked)"
          />
          <span>怪兽每次进化时，自动同步让 AI 自主进化软件前后端（带 3 轮自愈与启动崩溃回滚保护）</span>
        </label>
      </div>
    </div>

    <div v-if="statusMsg" class="status-banner">{{ statusMsg }}</div>
    <div v-if="combinedErr" class="err-banner">
      <div><strong>⚠️ 活体内核检测到异常：</strong>{{ combinedErr.slice(0, 240) }}</div>
      <button class="retro-btn" :disabled="busy || !aiEnabled" @click="emit('repair-brain')">
        🔧 立即 AI 双端自愈
      </button>
    </div>

    <div class="card">
      <div class="card-title">触发 AI 双端自主进化（改写主进程规则 + 界面代码并热重载）</div>
      <div class="evolve-row">
        <input
          v-model="directive"
          class="dir-input"
          placeholder="可选灵感（留空 = 100% 放飞，让 AI 自由改写游戏规则、新增系统能力、开新窗口或重构整个界面）"
          :disabled="busy"
        />
        <button
          class="retro-btn primary"
          :disabled="busy || !aiEnabled"
          @click="triggerEvolve"
        >
          {{ busy ? "AI 生成中(无超时)..." : "🧬 双端自主进化" }}
        </button>
        <button
          v-if="busy"
          class="retro-btn cancel-btn"
          @click="emit('cancel-brain')"
        >
          ⏹ 取消
        </button>
      </div>
      <div v-if="!aiEnabled" class="warn-tip">
        请先在「AI」页配置并启用 AI 接口，再启动双端活体自主进化。
      </div>
    </div>

    <div class="card">
      <div class="code-header">
        <span class="card-title" style="margin: 0;">实时活体源码 (%APPDATA%\bitmon\live-brain\current)</span>
        <button class="mini-btn" @click="showCode = !showCode">
          {{ showCode ? "收起源码" : "👁 查看 / 手动改写前后端活体源码" }}
        </button>
      </div>

      <template v-if="showCode">
        <div class="file-tabs">
          <button
            v-for="fn in fileNames"
            :key="fn"
            :class="{ on: activeFile === fn, main: fn === 'main-brain.mjs' }"
            @click="activeFile = fn"
          >
            {{ fn === "main-brain.mjs" ? "⚙ main-brain.mjs" : fn }}
          </button>
        </div>
        <textarea
          v-model="draftFiles[activeFile]"
          class="code-editor scroll-thin"
          spellcheck="false"
        ></textarea>
        <div class="editor-ops">
          <button class="retro-btn primary" :disabled="busy" @click="saveManualEdit">
            🔥 保存并双端热重载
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
.brain-panel { display: flex; flex-direction: column; gap: 8px; height: 100%; padding-right: 4px; }
.card { background: var(--bg-panel); border: 1px solid var(--border-pixel); border-radius: 6px; padding: 8px; }
.card-title { font-size: 11px; color: var(--accent-cyan); font-weight: 700; margin-bottom: 5px; }
.head-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap; }
.sub-txt { font-size: 11px; color: #cbd5e1; }
.stats-pills { display: flex; gap: 4px; flex-wrap: wrap; }
.stats-pills span { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: #101929; border: 1px solid #2b3c57; color: #93c5fd; }
.stats-pills span.ok { border-color: #4ade80; color: #86efac; }
.style-row { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 7px; }
.style-label { font-size: 10px; color: #94a3b8; }
.style-pill { background: #0d1422; color: #94a3b8; border: 1px solid #2b3c57; border-radius: 4px; padding: 3px 8px; font-size: 10px; cursor: pointer; font-family: inherit; }
.style-pill.on { background: #14332a; color: #86efac; border-color: #4ade80; font-weight: 700; }
.style-pill.radical.on { background: #4a1d14; color: #fdba74; border-color: #f97316; font-weight: 700; }
.toggle-col { display: flex; flex-direction: column; gap: 4px; margin-top: 7px; }
.auto-toggle { display: flex; align-items: center; gap: 6px; font-size: 10px; color: #a7f3d0; cursor: pointer; }
.auto-toggle.unrestricted { color: #fde68a; }
.status-banner { background: #122a3a; border: 1px solid #38bdf8; color: #bae6fd; border-radius: 5px; padding: 6px 8px; font-size: 11px; }
.err-banner { background: #3b171b; border: 1px solid #f87171; color: #fecaca; border-radius: 5px; padding: 6px 8px; font-size: 11px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.evolve-row { display: flex; gap: 6px; }
.dir-input { flex: 1; background: #0a1019; color: #e2e8f0; border: 1px solid #2e405e; border-radius: 4px; padding: 6px 8px; font-size: 11px; font-family: inherit; }
.cancel-btn { background: #4c1d24; border-color: #f87171; color: #fecaca; }
.warn-tip { margin-top: 5px; font-size: 10px; color: #fbbf24; }
.code-header { display: flex; justify-content: space-between; align-items: center; }
.mini-btn { background: #172031; color: #cbd5e1; border: 1px solid #354766; border-radius: 3px; padding: 2px 8px; font-size: 10px; cursor: pointer; font-family: inherit; }
.mini-btn:hover:not(:disabled) { border-color: var(--accent-cyan); color: #fff; }
.file-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin: 7px 0 5px; }
.file-tabs button { background: #0d1320; color: #94a3b8; border: 1px solid #26354d; border-radius: 3px; padding: 3px 8px; font-size: 10px; cursor: pointer; font-family: inherit; }
.file-tabs button.main { border-color: #f59e0b; color: #fde68a; }
.file-tabs button.on { background: #17253b; color: #fff; border-color: var(--accent-cyan); font-weight: 700; }
.code-editor { width: 100%; height: 190px; background: #070c14; color: #86efac; border: 1px solid #26354d; border-radius: 4px; padding: 7px; font-family: Consolas, Monaco, monospace; font-size: 11px; box-sizing: border-box; resize: vertical; }
.editor-ops { margin-top: 6px; display: flex; justify-content: flex-end; }
.gen-list { display: flex; flex-direction: column; gap: 6px; }
.gen-item { background: #0c121e; border: 1px solid #24324a; border-radius: 4px; padding: 6px 8px; }
.gen-item.active { border-left: 3px solid #4ade80; }
.gen-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 11px; }
.cur-tag { margin-left: 5px; font-size: 9px; padding: 1px 5px; border-radius: 3px; background: #14532d; color: #86efac; }
.bad-tag { margin-left: 5px; font-size: 9px; padding: 1px 5px; border-radius: 3px; background: #7f1d1d; color: #fecaca; }
.gen-log { margin-top: 3px; font-size: 11px; color: #cbd5e1; line-height: 1.4; }
.gen-meta { margin-top: 3px; font-size: 10px; color: #64748b; }
</style>
