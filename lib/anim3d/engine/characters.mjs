// 캐릭터 등록표: 공통 로직이 캐릭터 이름을 직접 적지 않도록 여기에서만 정한다. 새 세계관의 캐릭터도 한 줄을 더하면 같은 엔진을 쓴다.
// master: MASTER 번호, body: 몸의 종류(human 두 발·손, quad 네 발, robot 바퀴·화면 얼굴), words: 이야기 글에서 부르는 말(긴 이름이 먼저 오도록 위에서부터 찾는다)
// 이 표는 GlobloAni 의 9종이다. 새 캐릭터는 여기에 적지 않고 등록 자료(JSON)로 더한다(registry.mjs).
export const CHARACTERS = {
  black_gubby: { master: 'GA-CHAR-BLACK_GUBBY', body: 'quad', words: ['검은 구비', '검은구비', '블랙 구비', '블랙구비', '까만 토끼', '검은 토끼', 'BLACK GUBBY', 'BLACK_GUBBY'] },
  cleaning_robot: { master: 'GA-CHAR-CLEANING_ROBOT', body: 'robot', words: ['로봇청소기', '로봇 청소기', '청소로봇', '청소 로봇', '로봇', 'CLEANING ROBOT', 'CLEANING_ROBOT', 'ROBOT'] },
  noob: { master: 'GA-CHAR-NOOB', body: 'human', words: ['NOOB', '뉴비'] },
  gubby: { master: 'GA-CHAR-GUBBY', body: 'quad', words: ['GUBBY', '구비', '하얀 토끼', '흰 토끼', '토끼'] },
  black: { master: 'GA-CHAR-BLACK', body: 'human', words: ['BLACK', '블랙'] },
  dad: { master: 'GA-CHAR-DAD', body: 'human', words: ['DAD', '아빠', '아버지'] },
  mom: { master: 'GA-CHAR-MOM', body: 'human', words: ['MOM', '엄마', '어머니'] },
  son: { master: 'GA-CHAR-SON', body: 'human', words: ['SON', '아들', '꼬마'] },
  rich: { master: 'GA-CHAR-RICH', body: 'human', words: ['RICH', '리치', '부자'] },
};
/** MASTER 번호 → 캐릭터 키 */
export const CHAR_KEY = Object.fromEntries(Object.entries(CHARACTERS).map(([key, c]) => [c.master, key]));
export const isRobot = (key) => CHARACTERS[key]?.body === 'robot';
/** MASTER 이름(번호 또는 번호@버전)으로 본 몸의 종류 */
export const isQuad = (master) => CHARACTERS[CHAR_KEY[String(master).split('@')[0]]]?.body === 'quad';
