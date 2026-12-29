<script setup lang="ts">
import { onBeforeUnmount, onMounted, computed, reactive, ref, watch } from "vue";
import { AiConfig, AppRuntimeInfo, UpdateCheckResult, UpdateProgressEvent } from "../types";

const props = defineProps<{
  config: AiConfig;
}>();

const emit = defineEmits<{
  (e: "save", cfg: AiConfig): void;
}>();

const form = reactive<AiConfig>({ ...props.config });
const separateImage = ref(
  Boolean(
    props.config.imageBaseUrl &&
    props.config.textBaseUrl &&
    props.config.imageBaseUrl !== props.config.textBaseUrl
  )
);
const presetNote = ref("");
const savedTip = ref("");
const testResult = ref("");
const testing = ref(false);
const loadingModels = ref(false);
const fetchedTextModels = ref<string[]>([]);
const fetchedImageModels = ref<string[]>([]);
const manualTextModel = ref(false);
const manualImageModel = ref(false);

watch(
  () => props.config,
  (v) => {
    Object.assign(form, v);
    separateImage.value = Boolean(
      v.imageBaseUrl && v.textBaseUrl && v.imageBaseUrl !== v.textBaseUrl
    );
  },
  { deep: true }
);

const UNIFIED_PRESETS = [
  {
    id: "siliconflow",
    label: "硅基流动 (全能推荐)",
    provider: "openai" as const,
    url: "https://api.siliconflow.cn/v1",
    textModels: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen2.5-72B-Instruct"],
    imageModels: ["Kwai-Kolors/Kolors", "black-forest-labs/FLUX.1-schnell", "black-forest-labs/FLUX.1-dev"],
    hasImage: true,
    note: "一套 Key 同时跑 DeepSeek 文本编导 + Kolors/FLUX 生图，国内直连。",
  },
  {
    id: "zhipu",
    label: "智谱 GLM (全能)",
    provider: "openai" as const,
    url: "https://open.bigmodel.cn/api/paas/v4",
    textModels: ["glm-4-flash", "glm-4-plus", "glm-4-air"],
    imageModels: ["cogview-3-flash", "cogview-4"],
    hasImage: true,
    note: "一套 Key 同时跑 GLM 文本 + CogView 生图。",
  },
  {
    id: "gemini",
    label: "Gemini (全能)",
    provider: "gemini" as const,
    url: "https://generativelanguage.googleapis.com/v1beta",
    textModels: ["gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-pro"],
    imageModels: ["gemini-3.1-flash-lite-image", "gemini-2.5-flash-image"],
    hasImage: true,
    note: "Google AI Studio 官方 Key，点“拉取可用模型”即可列出当前全部最新模型。",
  },
  {
    id: "openai",
    label: "OpenAI (全能)",
    provider: "openai" as const,
    url: "https://api.openai.com/v1",
    textModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
    imageModels: ["gpt-image-1", "dall-e-3"],
    hasImage: true,
    note: "OpenAI 官方或全功能中转站；若为中转站建议填完 URL/Key 后点“拉取可用模型”。",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    provider: "openai" as const,
    url: "https://api.deepseek.com/v1",
    textModels: ["deepseek-chat", "deepseek-reasoner"],
    imageModels: [],
    hasImage: false,
    note: "DeepSeek 只需这份 Key！自动走【AI 代码生图 (SVG→64×64像素)】，透明底无方框。",
  },
  {
    id: "kimi",
    label: "Kimi",
    provider: "openai" as const,
    url: "https://api.moonshot.cn/v1",
    textModels: ["moonshot-v1-8k", "moonshot-v1-32k", "kimi-k2-0711-preview"],
    imageModels: [],
    hasImage: false,
    note: "Kimi 只需这份 Key！自动走【AI 代码生图 (SVG→64×64像素)】，透明底无方框。",
  },
  {
    id: "qwen",
    label: "通义百炼",
    provider: "openai" as const,
    url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    textModels: ["qwen-plus", "qwen-turbo", "qwen-max"],
    imageModels: [],
    hasImage: false,
    note: "通义百炼只需这份 Key！自动走【AI 代码生图 (SVG→64×64像素)】，透明底无方框。",
  },
  {
    id: "custom",
    label: "自定义 / 中转站",
    provider: "openai" as const,
    url: "",
    textModels: [],
    imageModels: [],
    hasImage: true,
    note: "填好自定义 Base URL 和 API Key 后，点「🔄 拉取可用模型」即可直接下拉选择！",
  },
];

const matchedPreset = computed(() => {
  const low = (form.textBaseUrl || "").toLowerCase();
  return UNIFIED_PRESETS.find((p) => p.url && low.includes(new URL(p.url).host)) || null;
});

const textModelOptions = computed(() => {
  const base = fetchedTextModels.value.length > 0
    ? fetchedTextModels.value
    : matchedPreset.value?.textModels || ["deepseek-ai/DeepSeek-V3", "gpt-4o-mini", "deepseek-chat"];
  const set = new Set(base);
  if (form.textModel?.trim()) set.add(form.textModel.trim());
  return [...set];
});

const imageModelOptions = computed(() => {
  const base = fetchedImageModels.value.length > 0
    ? fetchedImageModels.value
    : matchedPreset.value?.imageModels || ["Kwai-Kolors/Kolors", "black-forest-labs/FLUX.1-schnell", "gpt-image-1"];
  const set = new Set(base);
  if (form.imageModel?.trim()) set.add(form.imageModel.trim());
  return [...set];
});

function applyUnifiedPreset(p: (typeof UNIFIED_PRESETS)[number]) {
  form.enabled = true;
  form.textProvider = p.provider;
  form.textBaseUrl = p.url;
  fetchedTextModels.value = [];
  fetchedImageModels.value = [];
  manualTextModel.value = false;
  manualImageModel.value = false;
  if (p.textModels.length > 0) form.textModel = p.textModels[0];
  else form.textModel = "";
  presetNote.value = p.note;

  if (!separateImage.value) {
    form.imageEnabled = true;
    form.imageMode = p.hasImage ? "auto" : "svg";
    form.imageProvider = p.provider;
    form.imageBaseUrl = p.url;
    form.imageModel = p.imageModels[0] || "";
  }
}

function buildPayload(): AiConfig {
  const payload: AiConfig = { ...form };
  if (!separateImage.value) {
    payload.imageProvider = payload.textProvider;
    payload.imageBaseUrl = payload.textBaseUrl;
    payload.imageApiKey = payload.textApiKey;
  }
  return payload;
}

async function fetchModels() {
  loadingModels.value = true;
  testResult.value = "正在拉取该 Key 可用模型列表...";
  try {
    const res = await window.bitmonApi.listAiModels(buildPayload());
    fetchedTextModels.value = res.textModels;
    fetchedImageModels.value = res.imageModels;
    manualTextModel.value = false;
    manualImageModel.value = false;

    if (res.textModels.length > 0 && !res.textModels.includes(form.textModel)) {
      form.textModel = res.textModels[0];
    }
    if (res.imageModels.length > 0) {
      if (!res.imageModels.includes(form.imageModel)) {
        form.imageModel = res.imageModels[0];
      }
      if (!form.imageMode || form.imageMode === "svg") form.imageMode = "auto";
    } else {
      form.imageModel = "";
      form.imageMode = "svg";
    }

    testResult.value = `✅ 已拉取 ${res.textModels.length} 个文本模型、${res.imageModels.length} 个原生生图模型！${res.imageModels.length === 0 ? "（已自动切至 AI 代码生图 SVG）" : ""}`;
  } catch (err: any) {
    testResult.value = `❌ 拉取模型失败：${err?.message || err}`;
  } finally {
    loadingModels.value = false;
  }
}

async function runTestText() {
  testing.value = true;
  testResult.value = "测试连通中...";
  try {
    testResult.value = await window.bitmonApi.testAiText(buildPayload());
  } catch (err: any) {
    testResult.value = `❌ ${err?.message || err}`;
  } finally {
    testing.value = false;
  }
}

function submit() {
  const payload = buildPayload();
  Object.assign(form, payload);
  emit("save", payload);
  savedTip.value = "已保存（文本与生图配置同步生效）！";
  setTimeout(() => (savedTip.value = ""), 2200);
}

const appInfo = ref<AppRuntimeInfo | null>(null);
const updateInfo = ref<UpdateCheckResult | null>(null);
const updateBusy = ref(false);
const updateMsg = ref("");
const updatePct = ref(0);
let unsubUpdateProg: (() => void) | null = null;

onMounted(async () => {
  try {
    appInfo.value = await window.bitmonApi.getAppInfo();
  } catch { /* ignore */ }
  unsubUpdateProg = window.bitmonApi.onAppUpdateProgress((ev: UpdateProgressEvent) => {
    updatePct.value = ev.pct || 0;
    updateMsg.value = ev.message || "";
  });
});

onBeforeUnmount(() => {
  unsubUpdateProg?.();
});

async function checkUpdateNow() {
  if (updateBusy.value) return;
  updateBusy.value = true;
  updateMsg.value = "正在连接 GitHub Releases 检查最新版本…";
  try {
    const res = await window.bitmonApi.checkAppUpdate();
    updateInfo.value = res;
    if (res.hasUpdate) {
      updateMsg.value = `🎉 发现新版本 v${res.latestVersion}（当前 v${res.currentVersion}）！`;
    } else {
      updateMsg.value = `✅ 当前已是最新版本（v${res.currentVersion}）`;
    }
  } catch (err: any) {
    updateMsg.value = `❌ 检查更新失败：${err?.message || err}`;
  } finally {
    updateBusy.value = false;
  }
}

async function applyUpdateNow() {
  if (!updateInfo.value || !updateInfo.value.hasUpdate || updateBusy.value) return;
  updateBusy.value = true;
  updatePct.value = 1;
  try {
    const res = await window.bitmonApi.applyAppUpdate(updateInfo.value);
    if (!res.applied) {
      updateMsg.value = `✅ 已下载并校验 SHA-256，已打开文件位置：${res.stagedExePath}`;
    }
  } catch (err: any) {
    updateMsg.value = `❌ 更新失败：${err?.message || err}`;
  } finally {
    updateBusy.value = false;
  }
}

function openReleasesPage() {
  const url = updateInfo.value?.htmlUrl || "https://github.com/QQG-QQ/bitmon/releases";
  void window.bitmonApi.openExternalUrl(url);
}

async function handleResetAllData() {
  try {
    await window.bitmonApi.resetAllAppData();
  } catch (err: any) {
    updateMsg.value = `❌ 重置失败：${err?.message || err}`;
  }
}

async function handleUninstallApp() {
  try {
    await window.bitmonApi.uninstallAppCompletely();
  } catch (err: any) {
    updateMsg.value = `❌ 卸载失败：${err?.message || err}`;
  }
}
</script>

<template>
  <div class="settings-wrap scroll-thin">
    <div class="privacy-note">
      隐私边界：文件原文永不离开电脑，仅发送脱敏基因与概念词；填好 URL 与 API Key 后点「🔄 拉取可用模型」，直接从下拉列表点选即可。
    </div>

    <div class="top-row">
      <label class="toggle-row">
        <input type="checkbox" v-model="form.enabled" />
        <strong>启用 AI 进化（只配一次，文本 + 生图通用）</strong>
      </label>
      <div class="top-actions">
        <button class="mini-btn cyan" :disabled="loadingModels" @click="fetchModels">
          {{ loadingModels ? "拉取中..." : "🔄 拉取可用模型" }}
        </button>
        <button class="mini-btn accent" :disabled="testing" @click="runTestText">
          {{ testing ? "测试中..." : "测试连通" }}
        </button>
      </div>
    </div>

    <div class="section-box" :class="{ mutedBox: !form.enabled }">
      <div class="sec-head">
        <span>一键平台预设</span>
      </div>
      <div class="preset-bar">
        <button
          v-for="p in UNIFIED_PRESETS"
          :key="p.id"
          class="mini-btn"
          @click="applyUnifiedPreset(p)"
        >
          {{ p.label }}
        </button>
      </div>
      <div v-if="presetNote" class="preset-note">{{ presetNote }}</div>

      <div class="grid2">
        <div class="field">
          <label>接口协议</label>
          <select v-model="form.textProvider">
            <option value="openai">OpenAI 兼容</option>
            <option value="gemini">Google Gemini</option>
          </select>
        </div>
        <div class="field">
          <label>Base URL</label>
          <input v-model="form.textBaseUrl" placeholder="https://api.siliconflow.cn/v1 或自定义中转地址" />
        </div>
      </div>

      <div class="field">
        <label>API Key（文本与生图共用）</label>
        <input type="password" v-model="form.textApiKey" placeholder="只需粘贴一次 API Key，然后点上方“拉取可用模型”" />
      </div>

      <div class="grid3">
        <div class="field">
          <div class="label-row">
            <label>文本模型</label>
            <button class="link-btn" @click="manualTextModel = !manualTextModel">
              {{ manualTextModel ? "切回下拉" : "手动输入" }}
            </button>
          </div>
          <select v-if="!manualTextModel" v-model="form.textModel">
            <option v-for="m in textModelOptions" :key="m" :value="m">{{ m }}</option>
          </select>
          <input v-else v-model="form.textModel" placeholder="手动输入模型 ID" />
        </div>

        <div class="field">
          <label>外观生图方式</label>
          <select v-model="form.imageMode">
            <option value="auto">智能自动（优先原生/兜底代码SVG）</option>
            <option value="svg">AI 代码生图（SVG→像素，通用）</option>
            <option value="native">仅原生生图接口</option>
          </select>
        </div>

        <div class="field">
          <div class="label-row">
            <label>原生生图模型</label>
            <button class="link-btn" @click="manualImageModel = !manualImageModel">
              {{ manualImageModel ? "切回下拉" : "手动输入" }}
            </button>
          </div>
          <select v-if="!manualImageModel" v-model="form.imageModel" :disabled="form.imageMode === 'svg'">
            <option value="">（无 / 自动走 AI 代码生图）</option>
            <option v-for="m in imageModelOptions" :key="m" :value="m">{{ m }}</option>
          </select>
          <input
            v-else
            v-model="form.imageModel"
            :disabled="form.imageMode === 'svg'"
            placeholder="留空即走 AI 代码生图"
          />
        </div>
      </div>

      <div v-if="testResult" class="test-msg">{{ testResult }}</div>
    </div>

    <label class="toggle-row sub-toggle">
      <input type="checkbox" v-model="separateImage" />
      <span>高级：生图使用独立平台（可选）</span>
    </label>

    <div v-if="separateImage" class="section-box" :class="{ mutedBox: !form.enabled }">
      <div class="grid2">
        <div class="field">
          <label>独立生图协议</label>
          <select v-model="form.imageProvider">
            <option value="openai">OpenAI Images 兼容</option>
            <option value="gemini">Gemini Image</option>
          </select>
        </div>
        <div class="field">
          <label>独立生图 Base URL</label>
          <input v-model="form.imageBaseUrl" placeholder="https://api.siliconflow.cn/v1" />
        </div>
      </div>
      <div class="field">
        <label>独立生图 API Key</label>
        <input type="password" v-model="form.imageApiKey" placeholder="粘贴生图平台 API Key" />
      </div>
    </div>

    <div class="save-bar">
      <span class="saved-tip">{{ savedTip }}</span>
      <button class="retro-btn primary" @click="submit">保存 AI 配置</button>
    </div>

    <div class="card">
      <div class="card-head-row">
        <strong style="color: var(--accent-cyan); font-size: 11px;">
          🔄 软件检查与一键更新（当前 v{{ appInfo?.version || "0.4.2" }}）
        </strong>
        <div class="btn-group">
          <button class="retro-btn" :disabled="updateBusy" @click="checkUpdateNow">
            {{ updateBusy ? "处理中..." : "检查更新" }}
          </button>
          <button class="retro-btn" @click="openReleasesPage">发布页</button>
        </div>
      </div>
      <div v-if="updateMsg" class="test-msg" style="margin-top: 6px;">{{ updateMsg }}</div>
      <div v-if="updateBusy && updatePct > 0" class="upd-bar">
        <div class="upd-fill" :style="{ width: `${updatePct}%` }"></div>
      </div>
      <div v-if="updateInfo && updateInfo.hasUpdate" class="upd-box">
        <div class="upd-meta">
          <span>最新版：<b>v{{ updateInfo.latestVersion }}</b></span>
          <span v-if="updateInfo.sizeBytes > 0">体积：{{ (updateInfo.sizeBytes / (1024 * 1024)).toFixed(1) }} MB</span>
        </div>
        <button class="retro-btn primary" :disabled="updateBusy" @click="applyUpdateNow">
          {{ updateInfo.canSelfReplace ? "⬇ 一键下载、校验并覆盖重启更新（保留全部存档与活体能力）" : "⬇ 下载最新版程序并打开所在目录" }}
        </button>
      </div>
    </div>

    <div class="card danger-card">
      <div style="color: #fca5a5; font-size: 11px; font-weight: 700; margin-bottom: 4px;">
        ⚠️ 数据重置与彻底卸载
      </div>
      <div class="path-info" v-if="appInfo">
        <div>数据目录：{{ appInfo.userDataDir }}</div>
        <div v-if="appInfo.portableExePath">程序本体：{{ appInfo.portableExePath }}</div>
      </div>
      <div class="danger-btns">
        <button class="retro-btn" @click="handleResetAllData">🔄 清空全部数据并重置</button>
        <button class="retro-btn danger-btn" @click="handleUninstallApp">🗑 彻底卸载（清空全部数据 + 删除程序）</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding-right: 4px;
}

.privacy-note {
  background: #10241d;
  border: 1px solid #22543d;
  color: #a7f3d0;
  border-radius: 5px;
  padding: 6px 8px;
  font-size: 11px;
  line-height: 1.4;
}

.top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}

.top-actions {
  display: flex;
  gap: 5px;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.sub-toggle {
  font-size: 10px;
  color: var(--text-dim);
}

.section-box {
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.mutedBox {
  opacity: 0.55;
}

.sec-head {
  font-size: 11px;
  color: var(--accent-cyan);
}

.preset-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.preset-note {
  font-size: 10px;
  color: #93c5fd;
  background: #121c2e;
  border: 1px solid #263959;
  border-radius: 4px;
  padding: 4px 6px;
}

.mini-btn {
  background: #1b263a;
  color: #cbd5e1;
  border: 1px solid #354766;
  border-radius: 3px;
  font-size: 10px;
  padding: 3px 7px;
  cursor: pointer;
}

.mini-btn:hover:not(:disabled) {
  border-color: #38bdf8;
  color: #fff;
}

.mini-btn.accent {
  background: #14362a;
  border-color: #4ade80;
  color: #bbf7d0;
}

.mini-btn.cyan {
  background: #102a3c;
  border-color: #38bdf8;
  color: #bae6fd;
}

.grid2 {
  display: grid;
  grid-template-columns: 1fr 1.35fr;
  gap: 8px;
}

.grid3 {
  display: grid;
  grid-template-columns: 1.15fr 1.1fr 1.15fr;
  gap: 6px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.label-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.link-btn {
  background: transparent;
  border: none;
  color: #38bdf8;
  font-size: 9px;
  cursor: pointer;
  padding: 0;
}

.field label {
  font-size: 10px;
  color: var(--text-dim);
}

.field input, .field select {
  background: #0a1019;
  color: var(--text-main);
  border: 1px solid #2d3e59;
  border-radius: 4px;
  padding: 5px 6px;
  font-size: 11px;
  width: 100%;
}

.field input:disabled, .field select:disabled {
  opacity: 0.45;
}

.test-msg {
  font-size: 11px;
  color: #fde68a;
  background: #1a2234;
  border: 1px solid #334155;
  border-radius: 4px;
  padding: 4px 6px;
  word-break: break-all;
}

.save-bar {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
}

.saved-tip {
  color: #4ade80;
  font-size: 11px;
}

.card-head-row { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.btn-group { display: flex; gap: 5px; }
.upd-bar { height: 7px; background: #0a1019; border: 1px solid #2d3e59; border-radius: 3px; overflow: hidden; margin-top: 6px; }
.upd-fill { height: 100%; background: #4ade80; transition: width 0.25s ease; }
.upd-box { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; }
.upd-meta { display: flex; gap: 12px; font-size: 11px; color: #cbd5e1; }
.danger-card { border-color: #7f1d1d; background: rgba(45, 16, 20, 0.72); }
.path-info { font-size: 10px; color: #94a3b8; line-height: 1.45; margin-bottom: 7px; word-break: break-all; }
.danger-btns { display: flex; flex-wrap: wrap; gap: 6px; }
.danger-btn { background: #7f1d1d; border-color: #f87171; color: #fee2e2; }
.danger-btn:hover { background: #991b1b; }
</style>
