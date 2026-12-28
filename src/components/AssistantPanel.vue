<script setup lang="ts">
import { onMounted, ref } from "vue";

const subTab = ref<"sys" | "space" | "log" | "org" | "doc">("sys");
const prof = ref<any>(null);
const busy = ref(false);
const statusTip = ref("");

const portInput = ref("");
const sysReport = ref<any>(null);

const spaceDir = ref("");
const spaceReport = ref<any>(null);
const selectedTrash = ref<string[]>([]);

const orgDir = ref("");
const orgPreview = ref<any>(null);

const logFile = ref("");
const logText = ref("");
const logReport = ref<any>(null);

const docFile = ref("");
const docText = ref("");
const docReport = ref<any>(null);

async function loadProf() {
  prof.value = await window.bitmonApi.getToolProficiency();
}

function fmtSize(bytes: number): string {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function runSysHealth() {
  busy.value = true;
  statusTip.value = "";
  try {
    const p = portInput.value.trim() ? Number(portInput.value.trim()) : null;
    sysReport.value = await window.bitmonApi.inspectSystemHealth(p);
  } catch (err: any) {
    statusTip.value = `体检失败：${err?.message || err}`;
  } finally {
    busy.value = false;
  }
}

async function pickSpaceDir() {
  const d = await window.bitmonApi.pickDirPath();
  if (d) spaceDir.value = d;
}

async function runSpaceScan() {
  busy.value = true;
  selectedTrash.value = [];
  statusTip.value = "";
  try {
    spaceReport.value = await window.bitmonApi.scanSpaceAndDuplicates(spaceDir.value);
  } catch (err: any) {
    statusTip.value = `扫描失败：${err?.message || err}`;
  } finally {
    busy.value = false;
  }
}

function toggleTrashItem(fp: string) {
  const idx = selectedTrash.value.indexOf(fp);
  if (idx >= 0) selectedTrash.value.splice(idx, 1);
  else selectedTrash.value.push(fp);
}

async function confirmTrashSelected() {
  if (selectedTrash.value.length === 0) return;
  busy.value = true;
  try {
    const res = await window.bitmonApi.trashFilesSafely([...selectedTrash.value]);
    statusTip.value = `已安全移入回收站 ${res.trashed} 个文件（可从回收站还原）。`;
    selectedTrash.value = [];
    await runSpaceScan();
  } catch (err: any) {
    statusTip.value = `清理失败：${err?.message || err}`;
  } finally {
    busy.value = false;
  }
}

async function pickOrgDir() {
  const d = await window.bitmonApi.pickDirPath();
  if (d) orgDir.value = d;
}

async function runOrgPreview() {
  busy.value = true;
  statusTip.value = "";
  try {
    orgPreview.value = await window.bitmonApi.previewOrganizeDir(orgDir.value);
  } catch (err: any) {
    statusTip.value = `预览失败：${err?.message || err}`;
  } finally {
    busy.value = false;
  }
}

async function confirmOrgExec() {
  if (!orgPreview.value?.moves?.length) return;
  busy.value = true;
  try {
    const res = await window.bitmonApi.executeOrganizePlan(orgPreview.value.moves);
    statusTip.value = `归类完成：移动 ${res.moved} 个，跳过 ${res.skipped} 个（随时可点撤销）。`;
    orgPreview.value = null;
  } finally {
    busy.value = false;
  }
}

async function runOrgUndo() {
  const res = await window.bitmonApi.undoLastOrganize();
  statusTip.value = res.restored > 0 ? `已撤销还原 ${res.restored} 个文件！` : "当前没有可撤销的归类记录。";
}

async function pickLogFile() {
  const f = await window.bitmonApi.pickFilePath();
  if (f) logFile.value = f;
}

async function runLogDiag() {
  busy.value = true;
  statusTip.value = "";
  try {
    logReport.value = await window.bitmonApi.diagnoseLog({
      filePath: logFile.value || undefined,
      rawText: logText.value || undefined,
    });
  } catch (err: any) {
    statusTip.value = `诊断失败：${err?.message || err}`;
  } finally {
    busy.value = false;
  }
}

async function pickDocFile() {
  const f = await window.bitmonApi.pickFilePath();
  if (f) docFile.value = f;
}

async function runDocAction(action: "summary" | "format_json" | "code_review") {
  busy.value = true;
  statusTip.value = "";
  try {
    docReport.value = await window.bitmonApi.analyzeDocOrCode({
      filePath: docFile.value || undefined,
      rawText: docText.value || undefined,
      action,
    });
  } catch (err: any) {
    statusTip.value = `分析失败：${err?.message || err}`;
  } finally {
    busy.value = false;
  }
}

onMounted(loadProf);
</script>

<template>
  <div class="assist-wrap">
    <div class="sub-nav">
      <button :class="{ on: subTab === 'sys' }" @click="subTab = 'sys'">
        系统体检 <small v-if="prof">{{ prof.sysInspector.title }}</small>
      </button>
      <button :class="{ on: subTab === 'space' }" @click="subTab = 'space'">
        大文件/重复 <small v-if="prof">{{ prof.spaceHunter.title }}</small>
      </button>
      <button :class="{ on: subTab === 'log' }" @click="subTab = 'log'">
        报错诊病 <small v-if="prof">{{ prof.logDoctor.title }}</small>
      </button>
      <button :class="{ on: subTab === 'org' }" @click="subTab = 'org'">
        目录归类 <small v-if="prof">{{ prof.organizer.title }}</small>
      </button>
      <button :class="{ on: subTab === 'doc' }" @click="subTab = 'doc'">
        速读/JSON <small v-if="prof">{{ prof.docCoder.title }}</small>
      </button>
    </div>

    <div v-if="statusTip" class="tip-bar">{{ statusTip }}</div>

    <div v-if="subTab === 'sys'" class="pane scroll-thin">
      <div class="row">
        <input v-model="portInput" placeholder="可选：查占用端口（如 8080 / 3000）" />
        <button class="retro-btn primary" :disabled="busy" @click="runSysHealth">
          {{ busy ? "巡检中..." : "一键体检" }}
        </button>
      </div>
      <div v-if="sysReport" class="result-box">
        <div class="say">{{ sysReport.monsterComment }}</div>
        <div class="stat-line">
          内存：<b>{{ sysReport.memoryUsedGb }} / {{ sysReport.memoryTotalGb }} GB ({{ sysReport.memoryUsedPct }}%)</b> · CPU 核心：<b>{{ sysReport.cpuCores }}</b>
        </div>
        <div v-if="sysReport.portResult" class="highlight-box">端口探测：{{ sysReport.portResult }}</div>
        <div class="mini-title">各盘空间</div>
        <div class="chips">
          <span v-for="d in sysReport.disks" :key="d.name" class="chip">
            {{ d.name }} 剩 {{ d.freeGb }}GB ({{ d.usedPct }}%)
          </span>
        </div>
        <div class="mini-title">高内存进程 Top {{ sysReport.topProcesses.length }}</div>
        <div v-for="p in sysReport.topProcesses" :key="`${p.pid}-${p.name}`" class="list-row">
          <span>{{ p.name }} (PID {{ p.pid }})</span>
          <b>{{ p.memMb }} MB</b>
        </div>
      </div>
    </div>

    <div v-else-if="subTab === 'space'" class="pane scroll-thin">
      <div class="row">
        <input v-model="spaceDir" placeholder="留空默认扫“下载”目录，或点右侧选择目录" />
        <button class="retro-btn" @click="pickSpaceDir">选目录</button>
        <button class="retro-btn primary" :disabled="busy" @click="runSpaceScan">
          {{ busy ? "侦察中..." : "开始扫描" }}
        </button>
      </div>
      <div v-if="spaceReport" class="result-box">
        <div class="say">{{ spaceReport.monsterComment }}</div>
        <div v-if="selectedTrash.length > 0" class="row">
          <span>已勾选 {{ selectedTrash.length }} 项</span>
          <button class="retro-btn warn" :disabled="busy" @click="confirmTrashSelected">
            确认移入回收站
          </button>
        </div>
        <div class="mini-title">重复文件组 ({{ spaceReport.duplicateGroups.length }})</div>
        <div v-for="g in spaceReport.duplicateGroups.slice(0, 8)" :key="g.hash" class="dup-group">
          <div class="dup-head">每份 {{ fmtSize(g.sizeBytes) }} · 共 {{ g.files.length }} 份</div>
          <label v-for="(f, idx) in g.files" :key="f.path" class="check-row">
            <input type="checkbox" :checked="selectedTrash.includes(f.path)" @change="toggleTrashItem(f.path)" />
            <span>{{ idx === 0 ? "[建议保留] " : "" }}{{ f.path }}</span>
          </label>
        </div>
        <div class="mini-title">体积最大文件</div>
        <label v-for="f in spaceReport.largestFiles.slice(0, 12)" :key="f.path" class="check-row">
          <input type="checkbox" :checked="selectedTrash.includes(f.path)" @change="toggleTrashItem(f.path)" />
          <span class="truncate">{{ f.path }}</span>
          <b>{{ fmtSize(f.sizeBytes) }}</b>
        </label>
      </div>
    </div>

    <div v-else-if="subTab === 'log'" class="pane scroll-thin">
      <div class="row">
        <input v-model="logFile" placeholder="可选 .log / 报错文件，或在下方直接粘贴报错" />
        <button class="retro-btn" @click="pickLogFile">选文件</button>
        <button class="retro-btn primary" :disabled="busy" @click="runLogDiag">
          {{ busy ? "诊断中..." : "开始诊病" }}
        </button>
      </div>
      <textarea v-model="logText" rows="3" placeholder="或直接把终端报错/堆栈粘贴到这里..."></textarea>
      <div v-if="logReport" class="result-box">
        <div class="say">{{ logReport.monsterComment }}</div>
        <div class="stat-line">{{ logReport.offlineSummary }}</div>
        <div v-if="logReport.aiAdvice" class="ai-box">{{ logReport.aiAdvice }}</div>
        <div v-for="(h, i) in logReport.highlights" :key="i" class="code-line">{{ h }}</div>
      </div>
    </div>

    <div v-else-if="subTab === 'org'" class="pane scroll-thin">
      <div class="row">
        <input v-model="orgDir" placeholder="留空默认预览“下载”目录归类，确认才移动" />
        <button class="retro-btn" @click="pickOrgDir">选目录</button>
        <button class="retro-btn primary" :disabled="busy" @click="runOrgPreview">生成预览</button>
        <button class="retro-btn" @click="runOrgUndo">撤销上次</button>
      </div>
      <div v-if="orgPreview" class="result-box">
        <div class="say">{{ orgPreview.monsterComment }}</div>
        <div v-if="orgPreview.moves.length > 0" class="row">
          <span>待归类 {{ orgPreview.moves.length }} 个文件（跳过 {{ orgPreview.skippedCount }}）</span>
          <button class="retro-btn warn" :disabled="busy" @click="confirmOrgExec">确认执行归类</button>
        </div>
        <div v-for="m in orgPreview.moves.slice(0, 25)" :key="m.from" class="list-row">
          <span class="truncate">{{ m.fileName }}</span>
          <b style="color: #38bdf8;">→ BitMon归类_{{ m.category }}</b>
        </div>
      </div>
    </div>

    <div v-else class="pane scroll-thin">
      <div class="row">
        <input v-model="docFile" placeholder="可选 .md / .txt / .json / 代码文件，或在下方粘贴" />
        <button class="retro-btn" @click="pickDocFile">选文件</button>
      </div>
      <textarea v-model="docText" rows="3" placeholder="粘贴长文本、JSON 或代码片段..."></textarea>
      <div class="row">
        <button class="retro-btn primary" :disabled="busy" @click="runDocAction('summary')">文档速读摘要</button>
        <button class="retro-btn" :disabled="busy" @click="runDocAction('code_review')">代码排错审查</button>
        <button class="retro-btn" :disabled="busy" @click="runDocAction('format_json')">JSON 校验美化</button>
      </div>
      <div v-if="docReport" class="result-box">
        <div class="say">{{ docReport.monsterComment }}</div>
        <div class="stat-line">{{ docReport.offlineSummary }}</div>
        <div v-if="docReport.aiAdvice" class="ai-box">{{ docReport.aiAdvice }}</div>
        <pre v-if="docReport.formattedOutput" class="json-pre">{{ docReport.formattedOutput }}</pre>
        <div v-for="(h, i) in docReport.highlights" :key="i" class="code-line">{{ h }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.assist-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
}

.sub-nav {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}

.sub-nav button {
  background: #0d1522;
  color: #94a3b8;
  border: 1px solid #263650;
  border-radius: 4px;
  padding: 5px 3px;
  font-size: 10px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  font-family: inherit;
}

.sub-nav button.on {
  background: #172740;
  color: #e2e8f0;
  border-color: #4ade80;
}

.sub-nav small {
  font-size: 9px;
  color: #38bdf8;
}

.tip-bar {
  background: #143227;
  border: 1px solid #4ade80;
  color: #bbf7d0;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 11px;
}

.pane {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-right: 4px;
}

.row {
  display: flex;
  gap: 6px;
  align-items: center;
}

.row input, textarea {
  flex: 1;
  background: #0a1019;
  color: var(--text-main);
  border: 1px solid #2d3e59;
  border-radius: 4px;
  padding: 5px 7px;
  font-size: 11px;
}

textarea {
  resize: vertical;
  width: 100%;
}

.result-box {
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.say {
  color: #86efac;
  font-size: 11px;
  line-height: 1.4;
}

.stat-line {
  font-size: 11px;
  color: #cbd5e1;
}

.highlight-box, .ai-box {
  background: #0e192a;
  border: 1px solid #38bdf8;
  border-radius: 4px;
  padding: 6px 8px;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  color: #e2e8f0;
}

.mini-title {
  font-size: 10px;
  color: var(--accent-amber);
  font-weight: 700;
  margin-top: 3px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.chip {
  font-size: 10px;
  background: #172235;
  border: 1px solid #2f4260;
  border-radius: 3px;
  padding: 2px 6px;
}

.list-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  border-bottom: 1px dashed #1e293b;
  padding: 2px 0;
}

.check-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  cursor: pointer;
}

.dup-group {
  background: #0c121e;
  border: 1px solid #26354d;
  border-radius: 4px;
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dup-head {
  font-size: 10px;
  color: #f472b6;
}

.truncate {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-line {
  font-size: 10px;
  color: #fca5a5;
  word-break: break-all;
}

.json-pre {
  background: #090e17;
  border: 1px solid #263650;
  border-radius: 4px;
  padding: 6px;
  max-height: 180px;
  overflow: auto;
  font-size: 10px;
  color: #a7f3d0;
  margin: 0;
}
</style>
