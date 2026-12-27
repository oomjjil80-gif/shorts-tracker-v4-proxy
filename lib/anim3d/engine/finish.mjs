// 캐릭터별 표면 마감(scene.world.film = 'cinematic' 장면 전용). 색과 형상은 MASTER 그대로 두고 빛에 반응하는 성질만 정한다.
// 새 캐릭터는 여기에 한 줄을 더하면 된다: 키는 MASTER 의 prefix(소문자), 값은 [부위 이름 정규식, 마감] 순서쌍이다. 적지 않은 부위는 MASTER 의 surface 를 따른다.
/** 마감: tex·rep·nor·lum·rough·fuzz·sss 는 three/studio.js SURFACES 와 같고, spec 넓은 조명이 비치는 세기, metal 금속, glow 화면 발광, lift 어두운 표면의 형태를 살리는 빛 */
export const FINISH = {
  toy: { tex: 'plaster', rep: 2.2, nor: 0.12, lum: 0.05, rough: 0.4, sss: 0.55, spec: 1.0 }, // 매끈한 장난감 플라스틱
  toycloth: { tex: 'plaster', rep: 2.6, nor: 0.35, lum: 0.12, rough: 0.52, fuzz: 0.2, sss: 0, spec: 0.38, cloth: true },
  vinyl: { tex: 'plaster', rep: 2.4, nor: 0.15, lum: 0.06, rough: 0.52, sss: 0.5, spec: 0.3 }, // 하얀 얼굴·손
  skin: { tex: 'plaster', rep: 2.6, nor: 0.2, lum: 0.08, rough: 0.55, sss: 1.15, spec: 0.22 },
  velvet: { tex: 'felt', rep: 3.6, nor: 0.4, lum: 0.14, rough: 0.82, fuzz: 1.25, sss: 0.55 }, // 부드러운 흰 털
  darkvelvet: { tex: 'felt', rep: 3.6, nor: 0.5, lum: 0.3, rough: 0.6, fuzz: 1.5, spec: 0.22, lift: 1 },
  leather: { tex: 'plaster', rep: 7, nor: 1.5, lum: 0.5, rough: 0.36, fuzz: 0.1, spec: 0.85, lift: 0.45 },
  suit: { tex: 'linen', rep: 8, nor: 1.0, lum: 1.0, rough: 0.8, fuzz: 1.1, lift: 0.28 },
  wool: { tex: 'felt', rep: 4.4, nor: 1.5, lum: 1.0, rough: 0.86, fuzz: 1.1, lift: 0.4 },
  jersey: { tex: 'linen', rep: 5, nor: 1.1, lum: 0.8, rough: 0.84, fuzz: 1.0 },
  knit: { tex: 'linen', rep: 3.6, nor: 2.2, lum: 1.5, rough: 0.86, fuzz: 1.3 },
  denim: { tex: 'linen', rep: 5.5, nor: 2.4, lum: 3.0, rough: 0.82, fuzz: 0.6 },
  silk: { tex: 'satin', rep: 3.4, nor: 0.7, lum: 0.5, rough: 0.4, fuzz: 0.4, spec: 0.45 },
  polish: { tex: 'plaster', rep: 2, nor: 0.12, lum: 0.05, rough: 0.2, spec: 1.1, lift: 0.3 }, // 구두
  canvas: { tex: 'linen', rep: 5, nor: 0.9, lum: 0.5, rough: 0.7, fuzz: 0.4, spec: 0.12 },
  sole: { tex: 'plaster', rep: 3, nor: 0.5, lum: 0.3, rough: 0.62, spec: 0.1 },
  metal: { tex: 'plaster', rep: 3, nor: 0.12, lum: 0.1, rough: 0.24, metal: 1, spec: 1.3 },
  hair: { tex: 'satin', rep: 3, nor: 0.3, lum: 0, rough: 0.42, strand: 1, spec: 0.42 },
  shell: { tex: 'plaster', rep: 2, nor: 0.08, lum: 0.05, rough: 0.28, spec: 1.0 }, // 도장한 로봇 외장
  joint: { tex: 'plaster', rep: 3, nor: 0.5, lum: 0.3, rough: 0.5, spec: 0.25, lift: 0.4 },
  screen: { tex: 'plaster', rep: 2, nor: 0, lum: 0, rough: 0.1, spec: 0.9 },
  display: { tex: 'plaster', rep: 2, nor: 0, lum: 0, rough: 0.5, glow: 0.55 },
};
const SHOE = [/sole$/, 'sole'];
export const TABLE = {
  noob: [[/head|hand|arms/, 'toy'], [/torso|legs|foot|ankle|pelvis/, 'toycloth']],
  gubby: [[/_(eyes|mouth|brows|teeth|tongue|tears)$/, null], [/./, 'velvet']],
  black_gubby: [[/_(eyes|mouth|brows|teeth|tongue|tears)$/, null], [/./, 'darkvelvet']],
  black: [[/head|hands/, 'vinyl'], [/jacket|lapel|sleeve$/, 'leather'], [/trousers|pelvis|pantseam/, 'denim'], [/_shirt|neckline/, 'jersey'], [/zip$|pull|stud/, 'metal'], SHOE, [/shoes/, 'canvas'], [/hair|spikes/, 'hair']],
  rich: [[/head|hands/, 'vinyl'], [/jacket|lapel|sleeve|trousers|pelvis|flap/, 'suit'], [/tie$/, 'silk'], [/watch|needle|buttons/, 'metal'], SHOE, [/shoes/, 'polish'], [/hair|strands/, 'hair']],
  dad: [[/head|neck$|forearm|hands/, 'skin'], [/trousers|pelvis/, 'wool'], [/jacket|sleeve|collar|placket/, 'jersey'], SHOE, [/shoes|toe/, 'canvas'], [/hair|locks/, 'hair']],
  mom: [[/_(head|neck|forearm|hands)/, 'skin'], [/button$|buttons$/, 'metal'], SHOE, [/shoes|toe/, 'polish'], [/hair|locks|buns|braid/, 'hair']],
  son: [[/head|neck$|shins|hands/, 'skin'], [/sweater|sleeve|hem$|cuff/, 'knit'], SHOE, [/shoes|toe/, 'canvas'], [/hair|locks/, 'hair']],
  cleaning_robot: [[/screen/, 'screen'], [/_(eyes|mouth|brows|teeth|tongue|tears)$/, 'display'], [/line|seam|ring|tab|bezel|neck|joint|waist|armtop|_elbow_|_elbow$|wrist|knuckle|_knee_|_knee$|ankle/, 'joint'], [/./, 'shell']],
};
/** 캐릭터 이름(MASTER prefix)과 부위 이름 → 마감. 없으면 null(MASTER surface 를 따른다) */
export function finishOf(prefix, part) {
  const row = TABLE[String(prefix).toLowerCase()]?.find(([re]) => re.test(part.toLowerCase()));
  return row?.[1] ? { name: row[1], ...FINISH[row[1]], ...only?.[row[1]] } : null;
}
let only = null; // 세계관이 바꾼 마감 값(그림체). 기존 장면에는 없다
export const setFinishes = (table) => { only = table; };
export const finished = Object.keys(TABLE);
