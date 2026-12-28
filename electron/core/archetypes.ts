import { BodyPlan } from "./pixel";

export interface ArchetypeDef {
  bodyPlan: BodyPlan;
  cnName: string;
  enPrompt: string;
}

export const ARCHETYPES: ArchetypeDef[] = [
  { bodyPlan: "mech_dino", cnName: "暴龙", enPrompt: "ferocious bipedal cyber tyrannosaur dinosaur monster" },
  { bodyPlan: "biped", cnName: "刃龙", enPrompt: "sleek bipedal blade-armed cyber raptor dragon" },
  { bodyPlan: "winged", cnName: "翼火龙", enPrompt: "fiery winged cyber wyvern dragon with ember scales" },
  { bodyPlan: "serpent", cnName: "苍游龙", enPrompt: "coiled eastern cyber azure dragon-serpent" },
  { bodyPlan: "biped", cnName: "骨龙", enPrompt: "skeletal neon-boned cyber fossil dragon monster" },
  { bodyPlan: "hydra", cnName: "九头蛇", enPrompt: "multi-headed cyber hydra serpent beast" },
  { bodyPlan: "quadruped", cnName: "晶蜥", enPrompt: "crystal-plated armored lizard monster" },
  { bodyPlan: "quadruped", cnName: "变色龙", enPrompt: "neon camouflaging cyber chameleon with curled tail" },
  { bodyPlan: "serpent", cnName: "飞蛇", enPrompt: "feathered flying cyber quetzalcoatl serpent" },
  { bodyPlan: "mech_dino", cnName: "迅猛龙", enPrompt: "agile electric-striped cyber velociraptor" },
  { bodyPlan: "serpent", cnName: "深渊海龙", enPrompt: "bioluminescent deep-sea cyber sea-dragon" },
  { bodyPlan: "winged", cnName: "羽龙", enPrompt: "radiant feathered holy cyber dragon creature" },

  { bodyPlan: "quadruped", cnName: "苍狼", enPrompt: "armored four-legged cyber steel wolf-hound" },
  { bodyPlan: "quadruped", cnName: "九尾电狐", enPrompt: "electric nine-tailed neon cyber kitsune fox" },
  { bodyPlan: "quadruped", cnName: "剑齿豹", enPrompt: "sabertooth chrome cyber panther beast" },
  { bodyPlan: "armored", cnName: "重装犀牛", enPrompt: "heavy bunker-plated cyber rhinoceros beast" },
  { bodyPlan: "quadruped", cnName: "焰狮", enPrompt: "blazing plasma-maned cyber lion guardian" },
  { bodyPlan: "quadruped", cnName: "雷独角兽", enPrompt: "lightning-horned cyber unicorn steed" },
  { bodyPlan: "hydra", cnName: "三头犬", enPrompt: "three-headed mechanical cerberus hound" },
  { bodyPlan: "winged", cnName: "狮鹫", enPrompt: "armored cyber griffin with glowing talons" },
  { bodyPlan: "colossus", cnName: "雪原巨熊", enPrompt: "frost-armored polar cyber bear juggernaut" },
  { bodyPlan: "quadruped", cnName: "影爪黑猫", enPrompt: "sleek shadow-clawed cyber black cat spirit" },
  { bodyPlan: "centaur", cnName: "魔角战羊", enPrompt: "curved-horn arcane cyber ram beast" },
  { bodyPlan: "centaur", cnName: "铁蹄战马", enPrompt: "jet-hooved mechanical warhorse monster" },

  { bodyPlan: "humanoid", cnName: "赛博武士", enPrompt: "armored cyber samurai warrior monster with laser katana" },
  { bodyPlan: "winged", cnName: "六翼天使", enPrompt: "seraphic six-winged digital angel guardian" },
  { bodyPlan: "humanoid", cnName: "暗骑士", enPrompt: "horned dark-chrome fallen cyber knight" },
  { bodyPlan: "multi_arm", cnName: "四臂修罗", enPrompt: "four-armed mecha asura brawler spirit" },
  { bodyPlan: "wraith", cnName: "代码法师", enPrompt: "hooded digital sorcerer with floating glyph staff" },
  { bodyPlan: "winged", cnName: "女武神", enPrompt: "winged cyber valkyrie lancer warrior" },
  { bodyPlan: "humanoid", cnName: "假面忍者", enPrompt: "masked cyber shinobi monster with energy kunai" },
  { bodyPlan: "humanoid", cnName: "星辰圣女", enPrompt: "celestial cyber shrine maiden automaton" },
  { bodyPlan: "humanoid", cnName: "机甲船长", enPrompt: "cyber pirate captain monster with plasma hook" },
  { bodyPlan: "golem_fist", cnName: "重锤匠神", enPrompt: "stout forge-armored cyber blacksmith golem" },
  { bodyPlan: "humanoid", cnName: "双刀影武", enPrompt: "dual-blade shadow cyber duelist creature" },
  { bodyPlan: "humanoid", cnName: "审判机兵", enPrompt: "visor-helmeted cyber arbiter mecha knight" },

  { bodyPlan: "insectoid", cnName: "双镰螳螂", enPrompt: "dual-scythe cyber praying mantis warrior" },
  { bodyPlan: "insectoid", cnName: "独角兜虫", enPrompt: "giant horned rhinoceros beetle mecha monster" },
  { bodyPlan: "butterfly", cnName: "霓虹幻蝶", enPrompt: "luminous stained-glass cyber butterfly spirit" },
  { bodyPlan: "insectoid", cnName: "雷鸣巨蜂", enPrompt: "armored electric cyber hornet wasp beast" },
  { bodyPlan: "arachnid", cnName: "机械蜘蛛", enPrompt: "six-legged neon-eyed mechanical cyber spider" },
  { bodyPlan: "arachnid", cnName: "晶尾毒蝎", enPrompt: "crystalline plasma-stinger cyber scorpion" },
  { bodyPlan: "armored", cnName: "圣甲虫", enPrompt: "golden-shelled solar cyber scarab beetle" },
  { bodyPlan: "insectoid", cnName: "长角天牛", enPrompt: "long-antenna armored cyber longhorn beetle" },
  { bodyPlan: "winged", cnName: "光翼蜻蜓", enPrompt: "supersonic four-winged neon cyber dragonfly" },
  { bodyPlan: "serpent", cnName: "深渊蜈蚣", enPrompt: "segmented armored cyber centipede leviathan" },
  { bodyPlan: "arachnid", cnName: "跳蛛机兵", enPrompt: "compact spring-legged cyber jumping spider" },
  { bodyPlan: "insectoid", cnName: "拟态竹节", enPrompt: "wireframe stealth cyber stick-insect creature" },

  { bodyPlan: "cephalopod", cnName: "霓虹水母", enPrompt: "glowing translucent cyber jellyfish spirit" },
  { bodyPlan: "cephalopod", cnName: "章鱼霸主", enPrompt: "armored deep-sea cyber octopus kraken" },
  { bodyPlan: "armored", cnName: "重装巨蟹", enPrompt: "heavy-clawed fortress cyber king crab" },
  { bodyPlan: "leviathan", cnName: "电光魔鬼鱼", enPrompt: "gliding electric cyber manta ray creature" },
  { bodyPlan: "biped", cnName: "钢齿巨鲨", enPrompt: "bipedal chrome-jawed cyber shark beast" },
  { bodyPlan: "armored", cnName: "寄居蟹堡", enPrompt: "castle-shelled hermit crab cyber monster" },
  { bodyPlan: "cephalopod", cnName: "触手海妖", enPrompt: "crowned tentacled abyssal cyber siren" },
  { bodyPlan: "leviathan", cnName: "星海巨鲸", enPrompt: "floating armored cyber space-whale beast" },
  { bodyPlan: "lamp_ghost", cnName: "灯笼深鱼", enPrompt: "glowing lure-antenna cyber anglerfish monster" },
  { bodyPlan: "serpent", cnName: "棱晶海马", enPrompt: "crystalline curled-tail cyber seahorse" },
  { bodyPlan: "armored", cnName: "双螯龙虾", enPrompt: "twin-pincer plasma cyber lobster warrior" },
  { bodyPlan: "crystalline", cnName: "浮空海星", enPrompt: "five-pointed glowing cyber starfish construct" },

  { bodyPlan: "avian", cnName: "机械猫头鹰", enPrompt: "brass-lensed mechanical cyber owl guardian" },
  { bodyPlan: "winged", cnName: "雷霆凤凰", enPrompt: "blazing lightning cyber phoenix bird" },
  { bodyPlan: "avian", cnName: "钢羽渡鸦", enPrompt: "blade-feathered shadow cyber raven" },
  { bodyPlan: "avian", cnName: "圣光天鹅", enPrompt: "luminous holographic cyber swan spirit" },
  { bodyPlan: "winged", cnName: "翼蝠魔", enPrompt: "sonic-eared cyber vampire bat monster" },
  { bodyPlan: "biped", cnName: "重装企鹅", enPrompt: "jetpack-armored chubby cyber penguin knight" },
  { bodyPlan: "avian", cnName: "迅捷游隼", enPrompt: "aerodynamic turbo-winged cyber falcon" },
  { bodyPlan: "avian", cnName: "星尘孔雀", enPrompt: "prism-tailed cosmic cyber peacock spirit" },
  { bodyPlan: "avian", cnName: "废土秃鹫", enPrompt: "scrap-armored scavenger cyber vulture" },
  { bodyPlan: "chimera", cnName: "双头白雕", enPrompt: "imperial twin-headed cyber eagle guardian" },
  { bodyPlan: "avian", cnName: "音速蜂鸟", enPrompt: "needle-beaked neon cyber hummingbird" },
  { bodyPlan: "avian", cnName: "暗影夜枭", enPrompt: "stealth radar-eyed cyber night-owl" },

  { bodyPlan: "plantoid", cnName: "食人魔花", enPrompt: "fanged neon carnivorous cyber flower monster" },
  { bodyPlan: "plantoid", cnName: "像素菌菇", enPrompt: "bioluminescent spotted pixel mushroom sprite" },
  { bodyPlan: "colossus", cnName: "藤蔓树精", enPrompt: "circuit-barked cyber treant forest guardian" },
  { bodyPlan: "biped", cnName: "仙人掌炮手", enPrompt: "spiky boxing-gloved cyber cactus monster" },
  { bodyPlan: "plantoid", cnName: "荆棘玫瑰妖", enPrompt: "thorny crystal-rose cyber floral spirit" },
  { bodyPlan: "floating", cnName: "浮空莲花灵", enPrompt: "levitating neon lotus blossom digital spirit" },
  { bodyPlan: "blade_spirit", cnName: "竹刃剑客", enPrompt: "segmented cyber bamboo samurai spirit" },
  { bodyPlan: "slime", cnName: "孢子花泥", enPrompt: "glowing spore-bubbling floral slime creature" },
  { bodyPlan: "colossus", cnName: "枯木古树", enPrompt: "ancient gnarled rune-carved cyber elder tree" },
  { bodyPlan: "plantoid", cnName: "捕蝇草怪", enPrompt: "jaw-headed neon cyber venus flytrap beast" },
  { bodyPlan: "armored", cnName: "水晶松果兽", enPrompt: "layered crystal-scaled cyber pinecone creature" },
  { bodyPlan: "slime", cnName: "荧光苔藓魔", enPrompt: "mossy neon-veined cyber swamp spirit" },

  { bodyPlan: "slime", cnName: "透明核史莱姆", enPrompt: "translucent neon cyber slime with floating core" },
  { bodyPlan: "slime", cnName: "多眼泡泡怪", enPrompt: "multi-eyed bubbling pixel gel creature" },
  { bodyPlan: "wraith", cnName: "镰刀死神", enPrompt: "tattered-cloak cyber reaper phantom with pixel scythe" },
  { bodyPlan: "wraith", cnName: "故障小丑", enPrompt: "glitching harlequin jester cyber specter" },
  { bodyPlan: "lamp_ghost", cnName: "提灯鬼火", enPrompt: "floating blue-flame cyber lantern wisp" },
  { bodyPlan: "wraith", cnName: "锁链怨灵", enPrompt: "spectral chained ghost monster with glowing eyes" },
  { bodyPlan: "floating", cnName: "双面假面魔", enPrompt: "levitating dual-expression kabuki cyber mask spirit" },
  { bodyPlan: "wraith", cnName: "影噬幽魔", enPrompt: "smoky clawed shadow-devourer glitch beast" },
  { bodyPlan: "slime", cnName: "液态水银兽", enPrompt: "chrome liquid-metal shapeshifting slime beast" },
  { bodyPlan: "floating", cnName: "折纸式神", enPrompt: "floating geometric neon origami shikigami spirit" },
  { bodyPlan: "wraith", cnName: "镜像分身鬼", enPrompt: "prismatic split-image mirror phantom creature" },
  { bodyPlan: "slime", cnName: "噪点聚合体", enPrompt: "static-sparking pixel glitch blob entity" },

  { bodyPlan: "crystalline", cnName: "悬浮棱柱", enPrompt: "floating faceted neon prism-cluster entity" },
  { bodyPlan: "crystalline", cnName: "八面晶核", enPrompt: "levitating glowing octahedron crystal guardian" },
  { bodyPlan: "crystalline", cnName: "尖塔方尖碑", enPrompt: "rune-etched floating crystal obelisk golem" },
  { bodyPlan: "crystalline", cnName: "星形钻石灵", enPrompt: "star-shaped radiant diamond digital spirit" },
  { bodyPlan: "colossus", cnName: "熔岩晶魔", enPrompt: "cracked obsidian magma-core crystal golem" },
  { bodyPlan: "crystalline", cnName: "冰霜棱镜", enPrompt: "sharp icicle-crowned frost prism monster" },
  { bodyPlan: "orb_ring", cnName: "黑洞磁球", enPrompt: "miniature black-hole orb with accretion ring" },
  { bodyPlan: "floating", cnName: "雷电球精", enPrompt: "crackling plasma ball-lightning cyber sprite" },
  { bodyPlan: "floating", cnName: "星云光团", enPrompt: "swirling miniature galaxy nebula spirit" },
  { bodyPlan: "construct", cnName: "沙漏时间灵", enPrompt: "floating golden-sand cyber hourglass guardian" },
  { bodyPlan: "crystalline", cnName: "彩虹折射体", enPrompt: "iridescent rainbow-beaming crystal entity" },
  { bodyPlan: "orb_ring", cnName: "引力奇点核", enPrompt: "orbiting ringed gravity singularity core beast" },

  { bodyPlan: "construct", cnName: "悬浮魔方机", enPrompt: "levitating glowing cyber rubik-cube automaton" },
  { bodyPlan: "turret", cnName: "星仪炮台", enPrompt: "floating celestial astrolabe turret guardian" },
  { bodyPlan: "blade_spirit", cnName: "圣剑器灵", enPrompt: "levitating ornate cyber greatsword relic spirit" },
  { bodyPlan: "turret", cnName: "坦克巨龟", enPrompt: "twin-cannon heavy armored cyber tank turtle" },
  { bodyPlan: "colossus", cnName: "石像巨魔", enPrompt: "circuit-carved ancient temple gargoyle golem" },
  { bodyPlan: "golem_fist", cnName: "双盾堡垒", enPrompt: "massive twin-shielded cyber fortress mech" },
  { bodyPlan: "floating", cnName: "眼球雷达", enPrompt: "cyclops floating cyber radar eyeball drone" },
  { bodyPlan: "colossus", cnName: "齿轮巨兵", enPrompt: "clockwork brass-and-neon giant gear automaton" },
  { bodyPlan: "construct", cnName: "轨道卫星兽", enPrompt: "solar-winged orbital cyber satellite creature" },
  { bodyPlan: "construct", cnName: "钟表机关灵", enPrompt: "floating antique clockface cyber guardian" },
  { bodyPlan: "box_bot", cnName: "显像管电视魔", enPrompt: "cute legged retro CRT television head monster" },
  { bodyPlan: "box_bot", cnName: "磁带音响怪", enPrompt: "boombox-bodied retro cassette cyber robot" },

  { bodyPlan: "chimera", cnName: "双头龙狼", enPrompt: "twin-headed cyber dragon and wolf chimera" },
  { bodyPlan: "chimera", cnName: "背炮蝎狮", enPrompt: "winged manticore beast with scorpion plasma tail" },
  { bodyPlan: "winged", cnName: "羽翼蛇猫", enPrompt: "winged serpent-tailed cyber lynx chimera" },
  { bodyPlan: "armored", cnName: "晶甲犀蛙", enPrompt: "crystal-horned armored cyber battle-toad" },
  { bodyPlan: "biped", cnName: "机械鲨龙", enPrompt: "fin-backed shark-headed cyber dragon beast" },
  { bodyPlan: "cephalopod", cnName: "触手夜枭", enPrompt: "owl-headed tentacle-winged cyber eldritch beast" },
  { bodyPlan: "orb_ring", cnName: "多眼圣轮", enPrompt: "biblical multi-eyed spinning cyber wheel angel" },
  { bodyPlan: "hydra", cnName: "三首晶龙", enPrompt: "three-headed crystal prism cyber dragon" },
  { bodyPlan: "cephalopod", cnName: "水母飞龙", enPrompt: "bioluminescent jellyfish-winged sky dragon" },
  { bodyPlan: "butterfly", cnName: "齿轮蝶人", enPrompt: "clockwork butterfly-winged cyber fae warrior" },
  { bodyPlan: "armored", cnName: "雷电穿山甲", enPrompt: "electric-scaled armored cyber pangolin beast" },
  { bodyPlan: "quadruped", cnName: "星环鳄王", enPrompt: "star-ringed chrome-jawed cyber crocodile king" },
];

export const MUTATION_QUIRKS: string[] = [
  "asymmetric oversized mechanical claw",
  "floating fractured neon halo",
  "branching crystalline antlers",
  "twin split plasma tails",
  "glowing holographic visor eyes",
  "orbiting tiny bit-drones",
  "jagged lightning-shaped dorsal spine",
  "ancient glowing gold circuit runes",
  "flickering glitch aura sparks",
  "oversized radar ear-antennas",
  "exposed glowing chest reactor core",
  "floating detached energy hands",
  "crown of tiny floating crystals",
  "scarf-like streaming pixel code ribbon",
  "armored shoulder cannons",
  "translucent jelly-like glowing limbs",
  "multiple glowing spider-like eyes",
  "jagged sawtooth blade fins",
  "floating sacred ring behind back",
  "crackling electric whisker tendrils",
  "asymmetric dragon wing and mecha wing",
  "glowing hourglass symbol on torso",
  "pixelated fire mane around neck",
  "floating chained energy orb",
  "spinning turbine ring on chest",
  "crystalline spikes sprouting from shoulders",
  "dual floating laser funnels",
  "bioluminescent starry belly pattern",
  "twin glowing crescent horns",
  "holographic tattered battle cape",
  "neon barcode stripes across armor",
  "floating miniature planetoids orbiting head",
  "oversized crystal hammer fist",
  "segmented neon scorpion stinger tail",
  "glowing third eye on forehead",
  "floating pixelated music notes around wings",
  "cracked shell leaking bright cyan energy",
  "twin antenna horns sparking with static",
  "hovering golden geometric halo cubes",
  "translucent ghost flame tail tip",
];

export function getArchetypeFamily(cnName?: string): number {
  if (!cnName) return -1;
  const idx = ARCHETYPES.findIndex((a) => a.cnName === cnName);
  return idx >= 0 ? Math.floor(idx / 12) : -1;
}

export function pickLineageAwareArchetype(
  randVal: number,
  branchRoll: number,
  parentArchetypeCn: string | undefined,
  stage: number,
  recentCnNames: string[] = []
): ArchetypeDef {
  const parentFamily = getArchetypeFamily(parentArchetypeCn);
  const keepFamily = stage >= 2 && parentFamily >= 0 && (branchRoll % 100) < 70;
  let candidates = ARCHETYPES;
  if (keepFamily) {
    const start = parentFamily * 12;
    candidates = ARCHETYPES.slice(start, start + 12);
  }
  const filtered = candidates.filter(
    (a) => a.cnName !== parentArchetypeCn && !recentCnNames.includes(a.cnName)
  );
  const activePool = filtered.length > 0 ? filtered : candidates;
  return activePool[randVal % activePool.length];
}

export const FAILED_ARCHETYPES: ArchetypeDef[] = [
  { bodyPlan: "slime", cnName: "404鼻涕团", enPrompt: "goofy derpy cross-eyed green pixel slime blob with dripping goo, comical failed digital evolution" },
  { bodyPlan: "box_bot", cnName: "未定义垃圾桶", enPrompt: "comical dented cyber trash-can monster with googly eyes and sticking-out floppy disks" },
  { bodyPlan: "slime", cnName: "乱码咸鱼", enPrompt: "derpy pixel dried salted fish creature with deadpan eyes and glitch bubbles" },
  { bodyPlan: "box_bot", cnName: "死循环纸箱怪", enPrompt: "silly cardboard box creature with tiny stick legs and crooked pixel smiley face" },
  { bodyPlan: "slime", cnName: "蓝屏拖鞋兽", enPrompt: "funny sentient pixel slipper creature with angry eyebrows and static sparks" },
  { bodyPlan: "lamp_ghost", cnName: "空指针幽灵", enPrompt: "clumsy dizzy pixel ghost holding a broken question-mark sign" },
  { bodyPlan: "slime", cnName: "缓存泥巴兽", enPrompt: "lumpy goofy mud-colored pixel blob monster with uneven eyes and tongue sticking out" },
  { bodyPlan: "box_bot", cnName: "过期软盘怪", enPrompt: "tiny retro 3.5-inch floppy disk monster with panicked pixel eyes and stubby arms" },
  { bodyPlan: "slime", cnName: "段错误便便灵", enPrompt: "classic retro handheld coiled poop-shaped golden-brown pixel mascot with sparkling goofy eyes" },
  { bodyPlan: "box_bot", cnName: "马赛克占位块", enPrompt: "confused pink-and-black missing-texture checkerboard cube monster with tiny feet" },
  { bodyPlan: "slime", cnName: "低电量咸菜团", enPrompt: "droopy exhausted pixel blob with a blinking red low-battery icon on its head" },
  { bodyPlan: "lamp_ghost", cnName: "注释掉的幽灵", enPrompt: "half-faded clumsy pixel wisp wearing crooked double-slash sunglasses" },
];

export function pickFailedArchetype(randVal: number, recentCnNames: string[] = []): ArchetypeDef {
  const pool = FAILED_ARCHETYPES.filter((a) => !recentCnNames.includes(a.cnName));
  const activePool = pool.length > 0 ? pool : FAILED_ARCHETYPES;
  return activePool[randVal % activePool.length];
}
