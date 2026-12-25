// 표정 MASTER 15종의 ID 와 몸짓 조합. 얼굴 모양(모프)은 MASTER 에 있고, 여기는 관절에 더하는 값만 둔다.
export const EXPRESSION_LIST = [
  ['default', '기본'], ['smile', '미소'], ['happy', '크게 웃기'], ['surprise', '놀람'], ['flustered', '당황'],
  ['sad', '슬픔'], ['cry', '울음'], ['angry', '화남'], ['sulky', '삐짐'], ['suspicious', '의심'],
  ['scared', '무서움'], ['tired', '피곤함'], ['disappointed', '실망'], ['playful', '장난'], ['satisfied', '만족'],
];

const sin = Math.sin, TAU = Math.PI * 2;
const ears = (l, r = l) => ({ ear_L: l, ear_R: r });

const NOOB = {
  happy: () => ({ head: [-4, 0, 0] }),
  surprise: () => ({ head: [-4, 0, 0] }),
  flustered: (T) => ({ head: [0, 4 * sin(T * TAU * 1.6), 6] }),
  sad: () => ({ head: [10, 0, 0], torso: [4, 0, 0] }),
  cry: () => ({ head: [4, 0, 0] }),
  angry: () => ({ torso: [4, 0, 0], head: [-2, 0, 0] }),
  sulky: () => ({ head: [3, -20, -5], torso: [0, -7, 0] }),
  suspicious: () => ({ head: [3, 8, 10] }),
  scared: (T) => ({ torso: [-6, 0, 1.2 * sin(T * TAU * 7)], head: [0, 0, -4], shoulder_L: [-24, 0, -4], shoulder_R: [-24, 0, 4] }),
  tired: () => ({ head: [15, 0, 4], torso: [9, 0, 0], shoulder_L: [-7, 0, 0], shoulder_R: [-7, 0, 0] }),
  disappointed: () => ({ head: [18, 0, 0], torso: [7, 0, 0] }),
  playful: () => ({ head: [-2, 6, 12] }),
  satisfied: () => ({ head: [-8, 0, 4] }),
};

const GUBBY = {
  smile: () => ears([5, 0, 0]),
  happy: (T) => ({ ...ears([11, 0, 4], [11, 0, -4]), tail: [0, 26 * sin(T * TAU * 2.4), 0] }),
  surprise: () => ({ ...ears([13, 0, -8], [13, 0, 8]), head: [-5, 0, 0] }),
  flustered: (T) => ({ ...ears([10, 0, -6], [-46, 0, 8]), head: [0, 5 * sin(T * TAU * 1.8), 8] }),
  sad: () => ({ ...ears([-48, 0, -10], [-48, 0, 10]), head: [13, 0, 0], tail: [-16, 0, 0] }),
  cry: (T) => ({ ...ears([-62, 0, -12], [-62, 0, 12]), head: [16 + 3 * sin(T * TAU * 2.2), 0, 0], tail: [-18, 0, 0] }),
  angry: () => ({ ...ears([-30, 0, 6], [-30, 0, -6]), head: [9, 0, 0], body: [3, 0, 0] }),
  sulky: () => ({ ...ears([-24, 0, 0]), head: [4, -28, 0] }),
  suspicious: () => ({ ...ears([9, 0, 0], [-42, 0, 6]), head: [2, 0, 12] }),
  scared: (T) => ({ ...ears([-72, 0, -8], [-72, 0, 8]), head: [7, 0, 0], body: [2, 0, 1.6 * sin(T * TAU * 8)] }),
  tired: () => ({ ...ears([-36, 0, -14], [-36, 0, 14]), head: [19, 0, 5] }),
  disappointed: () => ({ ...ears([-52, 0, -8], [-52, 0, 8]), head: [21, 0, 0], tail: [-12, 0, 0] }),
  playful: (T) => ({ ...ears([13, 0, 0], [-22, 0, 8]), head: [0, 0, 15], tail: [0, 24 * sin(T * TAU * 2), 0] }),
  satisfied: (T) => ({ ...ears([-12, 0, -6], [-12, 0, 6]), head: [-11, 0, 3], tail: [0, 14 * sin(T * TAU * 1.1), 0] }),
};

export const EMOTION = {
  'GA-CHAR-NOOB': NOOB, 'GA-CHAR-GUBBY': GUBBY,
  'GA-CHAR-DAD': NOOB, 'GA-CHAR-MOM': NOOB, 'GA-CHAR-SON': NOOB, 'GA-CHAR-BLACK': NOOB, 'GA-CHAR-RICH': NOOB, 'GA-CHAR-CLEANING_ROBOT': NOOB,
  'GA-CHAR-BLACK_GUBBY': GUBBY,
};
