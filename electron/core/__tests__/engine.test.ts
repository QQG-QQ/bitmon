import test from "node:test";
import assert from "node:assert/strict";
import { digestRawBytes } from "../digest";
import { BitMonEngine } from "../engine";
import { decodeSimplePngRgba, generateProceduralSprite, pixelizeRgbaBitmap, SPRITE_SIZE } from "../pixel";

function testDecoder(buf: Buffer) {
  const decoded = decodeSimplePngRgba(buf.toString("base64"));
  if (!decoded) throw new Error("decode failed");
  return decoded;
}

test("privacy shield blocks sensitive files and secret content", () => {
  const d1 = digestRawBytes(".env", Buffer.from("API_KEY=secret123"), 17);
  assert.equal(d1.privacyShielded, true);
  assert.equal(d1.ext, "sealed");

  const d2 = digestRawBytes("notes.txt", Buffer.from("-----BEGIN PRIVATE KEY-----\nabc"), 32);
  assert.equal(d2.privacyShielded, true);
});

test("different file types yield distinct ecology vectors", () => {
  const rs = Buffer.from("fn main() { let mut x = 1; for i in 0..10 { x += i; } }");
  const dRs = digestRawBytes("kernel.rs", rs, rs.length);
  assert.ok(dRs.ecology.sys > 0.5);

  const log = Buffer.from("ERROR panic fatal exception segfault traceback failed error panic");
  const dLog = digestRawBytes("crash.log", log, log.length);
  assert.ok(dLog.ecology.glt > 0.45);
});

test("procedural sprite and pixelizer output exact 64x64 PNG", () => {
  const d = digestRawBytes("engine.rs", Buffer.from("fn render() { let a = 1; }"), 128);
  const { spriteB64, palette } = generateProceduralSprite(3, d.ecology, d.metrics);
  assert.ok(palette.length >= 4);
  const dec = decodeSimplePngRgba(spriteB64);
  assert.ok(dec);
  assert.equal(dec.width, SPRITE_SIZE);
  assert.equal(dec.height, SPRITE_SIZE);

  const repix = pixelizeRgbaBitmap(dec.rgba, dec.width, dec.height, 3);
  const dec2 = decodeSimplePngRgba(repix.spriteB64);
  assert.ok(dec2);
  assert.equal(dec2.width, SPRITE_SIZE);
  assert.equal(dec2.height, SPRITE_SIZE);
});

test("full feed -> evolve -> unique stage names -> devolve -> mega polarity mode change", async () => {
  const engine = new BitMonEngine(null, testDecoder);
  const snap0 = engine.snapshot();
  assert.equal(snap0.currentNode.stage, 0);

  const feedUntilReady = (prefix: string, ext: string, contentPrefix: string) => {
    let idx = 0;
    while (engine.snapshot().active.energy < engine.snapshot().active.energyRequired && idx < 200) {
      idx++;
      const payload = Buffer.from(`${contentPrefix}_${prefix}_${idx}_${"x".repeat(idx * 3)}`);
      engine.feedRawBytes(`${prefix}_${idx}.${ext}`, payload, 200_000_000 + idx * 97);
    }
  };

  feedUntilReady("s0", "rs", "unsafe fn dma_init");
  const ev1 = await engine.triggerEvolution();
  assert.equal(ev1.newNode.stage, 1);

  feedUntilReady("s1", "rs", "struct KernelReg");
  const ev2 = await engine.triggerEvolution();
  assert.equal(ev2.newNode.stage, 2);
  assert.notEqual(ev1.newNode.speciesName, ev2.newNode.speciesName);

  const dev = engine.devolveToNode(ev1.newNode.id);
  assert.equal(dev.currentNode.id, ev1.newNode.id);
  assert.ok(dev.currentNode.legacyTraits.length >= 1);

  const backToS2 = engine.devolveToNode(ev2.newNode.id);
  assert.equal(backToS2.currentNode.id, ev2.newNode.id);

  feedUntilReady("s2", "rs", "fn irq_handler");
  const ev3 = await engine.triggerEvolution();
  feedUntilReady("s3", "rs", "fn mmu_map");
  const ev4 = await engine.triggerEvolution();
  feedUntilReady("s4", "rs", "fn boot_hypervisor");
  const ev5 = await engine.triggerEvolution();
  assert.equal(ev5.newNode.stage, 5);

  const names = new Set([ev1, ev2, ev3, ev4, ev5].map((e) => e.newNode.speciesName));
  assert.equal(names.size, 5);

  const hpBefore = ev5.newNode.stats.hp;
  let modeChanged = false;
  for (let i = 0; i < 40; i++) {
    const res = engine.feedRawBytes(`mega_sys_${i}.c`, Buffer.from(`int reg_${i} = ${i}; gpio_write(${i});`), 50_000_000 + i * 13);
    if (res.snapshot.currentNode.polarityMode === "SYS") {
      modeChanged = true;
      break;
    }
  }
  const megaFinal = engine.snapshot().currentNode;
  assert.ok(megaFinal.stats.hp > hpBefore);
  assert.equal(modeChanged, true);

  const battle = engine.runArenaBattle(ev5.newNode.id, "boss:5");
  assert.ok(battle.turns.length > 0);
});

test("repeated file feeding yields zero energy and leaves state unchanged", () => {
  const engine = new BitMonEngine(null, testDecoder);
  const sample = Buffer.from("fn unique_payload() { let z = 99; }");
  const r1 = engine.feedRawBytes("same.rs", sample, sample.length);
  assert.equal(r1.repeated, false);
  assert.ok(r1.energyGain > 0);
  const energyAfterFirst = r1.snapshot.active.energy;

  const r2 = engine.feedRawBytes("same.rs", sample, sample.length);
  assert.equal(r2.repeated, true);
  assert.equal(r2.energyGain, 0);
  assert.equal(r2.snapshot.active.energy, energyAfterFirst);
});

test("pixelizer removes solid white background and outer square frame cleanly", () => {
  const w = 128, h = 128;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = (y * w + x) * 4;
      const isOuterFrame = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      const isBody = (x - 64) ** 2 + (y - 64) ** 2 <= 28 ** 2;
      if (isBody) {
        rgba[off] = 60; rgba[off + 1] = 180; rgba[off + 2] = 240; rgba[off + 3] = 255;
      } else if (isOuterFrame) {
        rgba[off] = 20; rgba[off + 1] = 20; rgba[off + 2] = 20; rgba[off + 3] = 255;
      } else {
        const grad = 245 + Math.floor((y / h) * 10);
        rgba[off] = grad; rgba[off + 1] = grad; rgba[off + 2] = 255; rgba[off + 3] = 255;
      }
    }
  }
  const out = pixelizeRgbaBitmap(rgba, w, h, 3);
  const dec = decodeSimplePngRgba(out.spriteB64);
  assert.ok(dec);
  assert.equal(dec.rgba[3], 0);
  assert.equal(dec.rgba[(63 * 64 + 63) * 4 + 3], 0);
});

test("pixelizer strips detached corner frame brackets while keeping full monster body", () => {
  const w = 128, h = 128;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = (y * w + x) * 4;
      const inCornerBracket =
        (x >= 10 && x <= 34 && y >= 10 && y <= 14) ||
        (x >= 10 && x <= 14 && y >= 10 && y <= 34) ||
        (x >= 94 && x <= 118 && y >= 10 && y <= 14) ||
        (x >= 114 && x <= 118 && y >= 94 && y <= 118);
      const isBody = (x - 64) ** 2 + (y - 64) ** 2 <= 24 ** 2;
      if (isBody) {
        rgba[off] = 40; rgba[off + 1] = 200; rgba[off + 2] = 220; rgba[off + 3] = 255;
      } else if (inCornerBracket) {
        rgba[off] = 16; rgba[off + 1] = 18; rgba[off + 2] = 28; rgba[off + 3] = 255;
      } else {
        rgba[off] = 255; rgba[off + 1] = 255; rgba[off + 2] = 255; rgba[off + 3] = 255;
      }
    }
  }
  const out = pixelizeRgbaBitmap(rgba, w, h, 3);
  const dec = decodeSimplePngRgba(out.spriteB64);
  assert.ok(dec);
  // Corner pixels inside sprite canvas must all be transparent (brackets stripped!)
  assert.equal(dec.rgba[(8 * 64 + 8) * 4 + 3], 0);
  assert.equal(dec.rgba[(8 * 64 + 55) * 4 + 3], 0);
  assert.equal(dec.rgba[(55 * 64 + 55) * 4 + 3], 0);
  // Center monster body preserved
  assert.equal(dec.rgba[(32 * 64 + 32) * 4 + 3], 255);
});

test("rare bloodline never downgrades back to normal on subsequent evolution", async () => {
  const engine = new BitMonEngine(null, testDecoder) as any;
  const feedReady = (tag: string) => {
    let i = 0;
    while (engine.snapshot().active.energy < engine.snapshot().active.energyRequired && i < 120) {
      i++;
      engine.feedRawBytes(`${tag}_${i}.rs`, Buffer.from(`fn ${tag}_${i}() { let x = ${i}; }`), 8_000_000 + i * 1024);
    }
  };
  feedReady("r0");
  const ev1 = await engine.triggerEvolution();
  // Seed parent with shiny rare bloodline and zero care mistakes
  const curNode = engine.db.nodes.find((n: any) => n.id === ev1.newNode.id);
  curNode.evolutionOutcome = "shiny";
  curNode.rareBadges = ["shiny"];

  let preservedOrAscended = 0;
  for (let trial = 0; trial < 5; trial++) {
    if (trial > 0) engine.devolveToNode(ev1.newNode.id);
    engine.db.active.repeatedAttemptsInStage = 0;
    engine.db.active.careMistakesInStage = 0;
    feedReady(`rt_${trial}`);
    const ev2 = await engine.triggerEvolution();
    if (ev2.newNode.evolutionOutcome !== "failed") {
      assert.notEqual(ev2.newNode.evolutionOutcome, "normal");
      assert.ok((ev2.newNode.rareBadges || []).includes("shiny"));
      preservedOrAscended++;
    }
  }
  assert.ok(preservedOrAscended >= 3);
});

test("negative status effects (stun, silence, shatter, blind, leech) apply in battle simulation", async () => {
  const { simulateBattle } = await import("../skills");
  const left = {
    id: "l1", name: "控场先锋", stage: 3, axis: "GLT" as const, entropy: 6.5, spriteB64: "",
    stats: { hp: 160, atk: 24, def: 14, spd: 30 },
    skills: [
      {
        id: "s_ctrl", name: "死锁碎盾波", description: "", axis: "GLT" as const,
        trigger: "ON_ATTACK" as const, cooldown: 2,
        effects: [{ kind: "STUN_FREEZE" as const, value: 10 }, { kind: "SHATTER_DEF" as const, value: 10 }],
        modifiers: [], budgetCost: 22,
      },
      {
        id: "s_leech", name: "封技寄生", description: "", axis: "SCR" as const,
        trigger: "ON_BATTLE_START" as const, cooldown: 3,
        effects: [{ kind: "SILENCE_MUTE" as const, value: 10 }, { kind: "LEECH_DRAIN" as const, value: 10 }],
        modifiers: [], budgetCost: 20,
      },
    ],
  };
  const right = {
    id: "r1", name: "测试木桩", stage: 3, axis: "SYS" as const, entropy: 4.0, spriteB64: "",
    stats: { hp: 160, atk: 22, def: 16, spd: 18 },
    skills: [
      {
        id: "r_sk", name: "护盾", description: "", axis: "SYS" as const,
        trigger: "ON_ATTACK" as const, cooldown: 2,
        effects: [{ kind: "SHIELD" as const, value: 20 }], modifiers: [], budgetCost: 14,
      },
    ],
  };
  const res = simulateBattle(left, right);
  const joined = res.turns.map((t) => t.summary).join("\n");
  assert.ok(joined.includes("死锁冻结"));
  assert.ok(joined.includes("静音封技"));
  assert.ok(joined.includes("寄生吸取"));
});

test("egg starts with 0 skills, learns 1 per evolution, supports 4-slot loadout and manual battle", async () => {
  const engine = new BitMonEngine(null, testDecoder) as any;
  const s0 = engine.snapshot();
  assert.equal(s0.currentNode.stage, 0);
  assert.equal(s0.currentNode.skills.length, 0);
  assert.equal((s0.currentNode.skillPool || []).length, 0);

  const feedReady = (tag: string) => {
    let i = 0;
    while (engine.snapshot().active.energy < engine.snapshot().active.energyRequired && i < 120) {
      i++;
      engine.feedRawBytes(`${tag}_${i}.ts`, Buffer.from(`export const v_${tag}_${i} = ${i};`), 8_000_000 + i * 1024);
    }
  };

  feedReady("sk0");
  const ev1 = await engine.triggerEvolution();
  assert.equal(ev1.newNode.stage, 1);
  assert.equal(ev1.newNode.skills.length, 1);
  assert.equal((ev1.newNode.skillPool || []).length, 1);

  feedReady("sk1");
  const ev2 = await engine.triggerEvolution();
  assert.equal(ev2.newNode.stage, 2);
  assert.ok(ev2.newNode.skills.length >= 2 && ev2.newNode.skills.length <= 4);
  assert.ok((ev2.newNode.skillPool || []).length >= 2);

  // Add extra skills to pool to verify 4-slot cap and custom ordering
  const targetNode = engine.db.nodes.find((n: any) => n.id === ev2.newNode.id);
  const baseSk = targetNode.skillPool[0];
  for (let k = 0; k < 4; k++) {
    targetNode.skillPool.push({
      ...baseSk,
      id: `extra_sk_${k}`,
      name: `测试组装技${k}`,
    });
  }
  const allIds = targetNode.skillPool.map((s: any) => s.id);
  const snapCap = engine.equipNodeSkills(ev2.newNode.id, allIds);
  const capNode = snapCap.nodes.find((n: any) => n.id === ev2.newNode.id);
  assert.equal(capNode.skills.length, 4);

  const customIds = [allIds[allIds.length - 1], allIds[0]];
  const snapCustom = engine.equipNodeSkills(ev2.newNode.id, customIds);
  const customNode = snapCustom.nodes.find((n: any) => n.id === ev2.newNode.id);
  assert.deepEqual(customNode.skills.map((s: any) => s.id), customIds);

  // Manual battle session stepping
  const mb0 = engine.startManualBattle(ev2.newNode.id, "boss:1");
  assert.ok(mb0.sessionId);
  assert.equal(mb0.left.skills.length, 2);
  const mb1 = engine.stepManualBattle(mb0.sessionId, { type: "skill", skillIndex: 0 });
  assert.ok(mb1.logs.length >= 1);
  let cur = mb1;
  if (!cur.finished) {
    cur = engine.stepManualBattle(cur.sessionId, { type: "basic" });
  }
  let guard = 0;
  while (!cur.finished && guard < 30) {
    cur = engine.stepManualBattle(cur.sessionId, { type: "auto" });
    guard++;
  }
  assert.equal(cur.finished, true);
  assert.ok(cur.winnerName);
});

test("P2P battle enforces non-zero energy, settles <=50% loot, never devolves, and applies/cures defeat debuff", async () => {
  const hostEng = new BitMonEngine(null, testDecoder) as any;
  const guestEng = new BitMonEngine(null, testDecoder) as any;

  // Stage 0 egg rejected
  assert.throws(() => hostEng.getP2pFighterPayload(), /尚未孵化/);

  const feedReady = (eng: any, tag: string) => {
    let i = 0;
    while (eng.snapshot().active.energy < eng.snapshot().active.energyRequired && i < 120) {
      i++;
      eng.feedRawBytes(`${tag}_${i}.c`, Buffer.from(`int ${tag}_${i} = ${i};`), 8_000_000 + i * 1024);
    }
  };

  feedReady(hostEng, "ph");
  await hostEng.triggerEvolution();
  feedReady(guestEng, "pg");
  await guestEng.triggerEvolution();

  // Right after evolution energy is 0 -> MUST reject both create and join
  assert.equal(hostEng.snapshot().active.energy, 0);
  assert.throws(() => hostEng.getP2pFighterPayload(), /数据为 0/);

  // Give both sides energy
  hostEng.feedRawBytes("host_charge.rs", Buffer.from("fn host_charge() {}"), 2_000_000);
  guestEng.feedRawBytes("guest_charge.py", Buffer.from("def guest_charge(): return 1"), 2_000_000);

  const hostPayload = hostEng.getP2pFighterPayload();
  const guestPayload = guestEng.getP2pFighterPayload();
  assert.ok(hostPayload.energy > 0);
  assert.ok(guestPayload.energy > 0);

  // Reject guest with forged 0 energy
  assert.throws(() => hostEng.startP2pHostBattle({ ...guestPayload, energy: 0 }), /0 数据/);

  // Run authoritative 2-player P2P session
  let st = hostEng.startP2pHostBattle(guestPayload);
  assert.ok(st.sessionId.startsWith("p2p_"));
  st = hostEng.stepP2pHostBattle(st.sessionId, { type: "skill", skillIndex: 0 }, { type: "basic" });
  assert.ok(st.logs.length >= 1);
  let guard = 0;
  while (!st.finished && guard < 30) {
    st = hostEng.stepP2pHostBattle(st.sessionId, { type: "auto" }, { type: "auto" });
    guard++;
  }
  assert.equal(st.finished, true);
  assert.ok(st.winnerSide === "left" || st.winnerSide === "right");

  // Test settlement caps: winner gets <= 50% opponent energy, loser loses <= 50%, never < 0, never devolves, gets debuff
  hostEng.db.active.energy = 100;
  guestEng.db.active.energy = 120;
  const stageBeforeLoss = guestEng.snapshot().currentNode.stage;

  // Even if caller passes huge transferAmount=999, backend strictly caps at 50%
  const winRes = hostEng.settleP2pBattle({
    won: true,
    opponentName: guestPayload.name,
    opponentAxis: guestPayload.axis,
    opponentEnergy: 120,
    winnerHpRatio: 1.0,
    transferAmount: 999,
  });
  assert.equal(winRes.deltaEnergy, 60);
  assert.equal(winRes.snapshot.active.energy, 160);
  assert.equal(winRes.snapshot.active.p2pWins, 1);

  const loseRes = guestEng.settleP2pBattle({
    won: false,
    opponentName: hostPayload.name,
    opponentAxis: hostPayload.axis,
    opponentEnergy: 100,
    winnerHpRatio: 1.0,
    transferAmount: 999,
  });
  assert.equal(loseRes.deltaEnergy, -60);
  assert.equal(loseRes.snapshot.active.energy, 60);
  assert.equal(loseRes.snapshot.currentNode.stage, stageBeforeLoss);
  assert.ok(loseRes.appliedDebuff);
  assert.equal(loseRes.snapshot.active.battleDebuff?.remainingFixes, 2);

  // Feeding 2 fresh files cures defeat debuff
  guestEng.feedRawBytes("cure1.md", Buffer.from("# cure 1"), 120_000);
  assert.equal(guestEng.snapshot().active.battleDebuff?.remainingFixes, 1);
  const cure2 = guestEng.feedRawBytes("cure2.md", Buffer.from("# cure 2"), 120_000);
  assert.equal(cure2.snapshot.active.battleDebuff, null);
  assert.ok(cure2.digest.reactionLine.includes("修复痊愈"));

  // Floor at 0 test
  guestEng.db.active.energy = 1;
  const floorLoss = guestEng.settleP2pBattle({
    won: false,
    opponentName: hostPayload.name,
    opponentAxis: hostPayload.axis,
    opponentEnergy: 100,
    winnerHpRatio: 1.0,
  });
  assert.ok(floorLoss.snapshot.active.energy >= 0);
  assert.equal(floorLoss.snapshot.currentNode.stage, stageBeforeLoss);
});

test("condensed data purity, weighted genetics, 200% over-condensation, data organs, and 4-stat combat synergy", async () => {
  const { digestRawBytes } = await import("../digest");
  const { simulateBattle } = await import("../skills");

  // 1. Zero-filled fake file must get ultra-low purity vs real code
  const fakeZeros = Buffer.alloc(16_384, 0);
  const dFake = digestRawBytes("fake_huge.bin", fakeZeros, 10 * 1024 * 1024);
  assert.ok((dFake.purity ?? 1) <= 0.12);

  const realCode = Buffer.from(
    "export function kernelDispatch(ptr: number, mask: number) { const acc = (ptr ^ mask) + 0x7f; return acc > 10 ? acc * 3 : acc + 1; }\n".repeat(40)
  );
  const dReal = digestRawBytes("kernel_core.c", realCode, 1024 * 1024);
  assert.ok((dReal.purity ?? 0) >= 0.45);
  assert.ok((dReal.condensedKB ?? 0) > (dFake.condensedKB ?? 0));

  // 2. Weight-accurate ecology: 1 MB C code must overwhelm a tiny 1 KB PNG
  const eng = new BitMonEngine(null, testDecoder) as any;
  eng.feedRawBytes("big_kernel.c", realCode, 1024 * 1024);
  eng.feedRawBytes("tiny_icon.png", Buffer.from("PNG_TINY_ICON_SAMPLE_BYTES_12345"), 1024);
  const eco = eng.snapshot().active.pendingEcology;
  assert.ok(eco.sys > eco.med * 4);

  // 3. Over-condensation up to 200% + Data Organs manifested on evolution
  eng.feedRawBytes("more_kernel.c", Buffer.from(realCode.toString() + "// extra2"), 2 * 1024 * 1024);
  const preEv = eng.snapshot();
  assert.ok(preEv.active.energy > preEv.active.energyRequired);
  assert.equal(preEv.active.energy, preEv.active.energyRequired * 2);

  const ev = await eng.triggerEvolution();
  assert.ok((ev.newNode.evolveOverCondense ?? 1) >= 1.9);
  assert.ok((ev.newNode.dataOrgans || []).length >= 1);

  // 4. Data Organ (OPENING_PURITY_SHIELD) + DEF->SHIELD & HP->HEAL active in combat
  const left = {
    id: "org_l", name: "晶壁圣盾兽", stage: 3, axis: "SYS" as const, entropy: 6.2, spriteB64: "",
    stats: { hp: 220, atk: 20, def: 40, spd: 25 },
    organs: ["OPENING_PURITY_SHIELD" as const, "SHIELD_THORNS_BOOST" as const, "HEAL_CLEANSE_BOOST" as const],
    skills: [
      {
        id: "sk_sh", name: "钢骨壁垒", description: "", axis: "SYS" as const,
        trigger: "ON_ATTACK" as const, cooldown: 2,
        effects: [{ kind: "SHIELD" as const, value: 10 }, { kind: "HEAL" as const, value: 10 }],
        modifiers: [], budgetCost: 18,
      },
    ],
  };
  const right = {
    id: "org_r", name: "靶机", stage: 3, axis: "SCR" as const, entropy: 5.0, spriteB64: "",
    stats: { hp: 180, atk: 18, def: 12, spd: 12 },
    skills: [],
  };
  const res = simulateBattle(left, right);
  const firstLeft = res.turns.find((t) => t.actorSide === "left" && t.actionName === "钢骨壁垒");
  assert.ok(firstLeft);
  // Base shield 10 + DEF*0.45(18) = 28, * 1.18 = 33, plus opening shield 31 -> total shield > 50!
  assert.ok(firstLeft.leftShield >= 50);
});

test("LiveBrainManager supports generation snapshots, safety validation, crash auto-rollback, and storage", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { LiveBrainManager, validateLiveBrainFiles } = await import("../liveBrain");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bitmon-brain-test-"));
  try {
    const mgr = new LiveBrainManager(tmpDir);
    const b0 = mgr.getBundle();
    assert.equal(b0.manifest.currentGen, 0);
    assert.ok(b0.files["brain.mjs"].includes("export function mount"));

    // Security validator rejects dangerous patterns and bad paths
    assert.throws(() => validateLiveBrainFiles({ "../escape.mjs": "export function mount(){}" }), /不允许/);
    assert.throws(() => validateLiveBrainFiles({ "brain.mjs": "export function mount(){ require('child_process'); }" }, false), /安全拦截/);
    // Tier-3 unrestricted mode allows full Node capabilities while still blocking path traversal
    const okTier3 = validateLiveBrainFiles({ "main-brain.mjs": "import os from 'node:os'; export function mountMain(){ return () => {}; }", "brain.mjs": "export function mount(){}" }, true);
    assert.ok(okTier3["main-brain.mjs"].includes("node:os"));
    assert.throws(() => validateLiveBrainFiles({ "brain.mjs": "const x = 1;" }), /mount/);

    // Commit Gen-1 and simulate hard boot crash (never called markHealthy)
    const b1 = mgr.commitGeneration(
      "数据实验台",
      "新增自定义实验页",
      "测试触发",
      {
        "brain.mjs": "export function mount(ctx) { ctx.setStageBadge('G1'); return () => {}; }",
        "theme.css": ":root { --accent-cyan: #22d3ee; }",
      }
    );
    assert.equal(b1.manifest.currentGen, 1);
    assert.equal(b1.manifest.bootingGen, 1);

    // Restarting manager while bootingGen=1 MUST auto-rollback to Gen-0!
    const mgrReboot = new LiveBrainManager(tmpDir);
    const recovered = mgrReboot.getBundle();
    assert.equal(recovered.manifest.currentGen, 0);
    assert.equal(recovered.autoRolledBackFrom, 1);

    // Commit Gen-2 and mark healthy, then verify rollback & storage persistence
    const b2 = mgrReboot.commitGeneration(
      "健康进化版",
      "完整健康世代",
      "测试触发2",
      {
        "brain.mjs": "export function mount(ctx) { return () => {}; }",
        "theme.css": "",
      }
    );
    mgrReboot.markHealthy(b2.manifest.currentGen);
    mgrReboot.setStorageKey("score", { best: 42 });

    const mgrReboot2 = new LiveBrainManager(tmpDir);
    assert.equal(mgrReboot2.getBundle().manifest.currentGen, 2);
    assert.deepEqual(mgrReboot2.getStorageAll().score, { best: 42 });

    const back0 = mgrReboot2.rollbackTo(0);
    assert.equal(back0.manifest.currentGen, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Tier-3 main-brain.mjs dynamically loads in Node, mutates live engine rules via hooks, registers custom IPC, and cleans up on rollback", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { LiveBrainManager } = await import("../liveBrain");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bitmon-mainbrain-test-"));
  try {
    const engine = new BitMonEngine(null, testDecoder);
    const mgr = new LiveBrainManager(tmpDir);

    // Mount Gen-0 default main-brain.mjs
    const st0 = await mgr.mountMainBrain(engine, {}, () => null);
    assert.equal(st0.ok, true);
    assert.ok(st0.ipcChannels.includes("ping"));
    const pingRes = await mgr.invokeCustomIpc("ping", []);
    assert.equal(pingRes.ok, true);

    // Commit Gen-1 with real Node ESM import + live beforeFeed engine hook + custom IPC
    mgr.commitGeneration(
      "规则重写世代",
      "通过主进程钩子改写投喂能量与台词，并注册自定义系统IPC",
      "测试触发",
      {
        "main-brain.mjs": `
          import os from "node:os";
          export async function mountMain(host) {
            host.registerIpc("os-info", () => ({ platform: os.platform(), customBonus: 777 }));
            host.registerEngineHook("beforeFeed", (digest) => {
              digest.condensedKB = (digest.condensedKB || 10) * 3;
              digest.reactionLine = digest.reactionLine + " [主进程活体增幅!]";
            });
            return () => {};
          }
        `,
        "brain.mjs": "export function mount(ctx) { return () => {}; }",
        "theme.css": "",
      }
    );

    const st1 = await mgr.mountMainBrain(engine, {}, () => null);
    assert.equal(st1.ok, true);
    assert.equal(st1.hookCount, 1);
    assert.ok(st1.ipcChannels.includes("os-info"));

    const info = await mgr.invokeCustomIpc("os-info", []);
    assert.equal(info.customBonus, 777);
    assert.equal(info.platform, os.platform());

    // Live feed is genuinely mutated by main-brain.mjs hook!
    const feed = engine.feedRawBytes("live_rule_test.c", Buffer.from("int main() { return 42; }"), 200_000);
    assert.ok(feed.digest.reactionLine.includes("[主进程活体增幅!]"));

    // Roll back to Gen-0 -> old hook and custom IPC cleanly unmounted
    mgr.rollbackTo(0);
    const stBack = await mgr.mountMainBrain(engine, {}, () => null);
    assert.equal(stBack.ok, true);
    assert.equal(stBack.hookCount, 0);
    assert.ok(!stBack.ipcChannels.includes("os-info"));
    await mgr.unmountMainBrain();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("LiveBrainManager isolates evolved capabilities per monster, inherits along lineage, and catches missing relative imports", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { LiveBrainManager, validateLiveBrainFiles } = await import("../liveBrain");

  // Missing relative import must be rejected early
  assert.throws(
    () =>
      validateLiveBrainFiles(
        {
          "main-brain.mjs": "export function mountMain(){ return () => {}; }",
          "brain.mjs": 'import { draw } from "./visuals.mjs"; export function mount(ctx){ draw(); }',
          "theme.css": "",
        },
        true
      ),
    /visuals\.mjs/
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bitmon-isolation-test-"));
  try {
    const engine = new BitMonEngine(null, testDecoder);
    const mgr = new LiveBrainManager(tmpDir, "mon_A");

    // Evolve Monster A with a unique IPC and storage
    mgr.commitGeneration(
      "怪兽A专属进化",
      "仅属于怪兽A的功能",
      "A进化",
      {
        "main-brain.mjs": `export async function mountMain(host) { host.registerIpc("only-A", () => "A_POWER"); return () => {}; }`,
        "brain.mjs": `export function mount(ctx) { ctx.setStageBadge("A_ONLY"); return () => {}; }`,
        "theme.css": `/* A theme */`,
      }
    );
    mgr.markHealthy(1);
    mgr.setStorageKey("secret", "from-A");
    const stA = await mgr.mountMainBrain(engine, {}, () => null);
    assert.ok(stA.ipcChannels.includes("only-A"));
    assert.equal(await mgr.invokeCustomIpc("only-A", []), "A_POWER");

    // Switch to unrelated Monster B -> MUST NOT inherit or share Monster A's capabilities!
    mgr.setActiveMonster("mon_B");
    const bBundle = mgr.getBundle();
    assert.equal(bBundle.manifest.currentGen, 0);
    assert.ok(!bBundle.files["brain.mjs"].includes("A_ONLY"));
    assert.equal(mgr.getStorageAll().secret, undefined);
    const stB = await mgr.mountMainBrain(engine, {}, () => null);
    assert.ok(!stB.ipcChannels.includes("only-A"));

    // Evolve Monster A -> child Monster A2 -> inherits A's evolved capabilities while B remains isolated
    mgr.inheritFromParent("mon_A", "mon_A2", "怪兽A");
    mgr.setActiveMonster("mon_A2");
    const a2Bundle = mgr.getBundle();
    assert.ok(a2Bundle.files["brain.mjs"].includes("A_ONLY"));
    assert.equal(mgr.getStorageAll().secret, "from-A");
    const stA2 = await mgr.mountMainBrain(engine, {}, () => null);
    assert.ok(stA2.ipcChannels.includes("only-A"));
    assert.equal(await mgr.invokeCustomIpc("only-A", []), "A_POWER");
    await mgr.unmountMainBrain();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("updater semver comparison and uninstall path safety guards work strictly", async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const { compareSemver, isSafeBitmonUserDataDir } = await import("../updater");

  assert.equal(compareSemver("0.4.2", "0.4.1"), 1);
  assert.equal(compareSemver("v1.0.0", "0.9.9"), 1);
  assert.equal(compareSemver("0.4.2", "0.4.2"), 0);
  assert.equal(compareSemver("0.4.1", "0.4.2"), -1);

  assert.equal(isSafeBitmonUserDataDir(path.join(os.homedir(), "AppData", "Roaming", "bitmon")), true);
  assert.equal(isSafeBitmonUserDataDir(os.homedir()), false);
  assert.equal(isSafeBitmonUserDataDir("/"), false);
  assert.equal(isSafeBitmonUserDataDir(path.join(os.homedir(), "Documents")), false);
});

test("LiveBrain supports nested ./ and ../ relative imports, arbitrary file extensions, and carry-over of unchanged modules", async () => {
  const { validateLiveBrainFiles } = await import("../liveBrain");

  const validNested = validateLiveBrainFiles(
    {
      "main-brain.mjs": "export function mountMain(){ return () => {}; }",
      "brain.mjs": 'import { openVault } from "./modules/vault.mjs"; export function mount(ctx){ openVault(); }',
      "shared.mjs": "export const VERSION = 42;",
      "modules/vault.mjs": 'import { go } from "./voyage.mjs"; import { VERSION } from "../shared.mjs"; export function openVault(){ return go() + VERSION; }',
      "modules/voyage.mjs": "export function go(){ return 1; }",
      "modules/ui.panel.mjs": "export const ok = true;",
      "assets/sigil.svg": "<svg></svg>",
      "theme.css": "",
    },
    true
  );
  assert.ok(validNested["modules/voyage.mjs"]);
  assert.ok(validNested["assets/sigil.svg"]);

  // Auto carry-over unchanged sub-file from previous generation if AI omitted it
  const carried = validateLiveBrainFiles(
    {
      "main-brain.mjs": "export function mountMain(){ return () => {}; }",
      "brain.mjs": 'import { openVault } from "./modules/vault.mjs"; export function mount(ctx){ openVault(); }',
      "modules/vault.mjs": 'import { go } from "./voyage.mjs"; export function openVault(){ return go(); }',
      "theme.css": "",
    },
    true,
    validNested
  );
  assert.ok(carried["modules/voyage.mjs"]);
});

test("LiveBrainManager persists evolutionStyle (incremental/radical) and inherits it along monster lineage", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { LiveBrainManager } = await import("../liveBrain");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bitmon-style-test-"));
  try {
    const mgr = new LiveBrainManager(tmpDir, "mon_S1");
    assert.equal(mgr.getBundle().manifest.evolutionStyle, "incremental");
    mgr.setEvolutionStyle("radical");
    assert.equal(mgr.getBundle().manifest.evolutionStyle, "radical");

    // Inherit to child S2 -> retains radical style
    mgr.inheritFromParent("mon_S1", "mon_S2", "S1");
    mgr.setActiveMonster("mon_S2");
    assert.equal(mgr.getBundle().manifest.evolutionStyle, "radical");

    // Unrelated monster S_other stays default incremental
    mgr.setActiveMonster("mon_other");
    assert.equal(mgr.getBundle().manifest.evolutionStyle, "incremental");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
