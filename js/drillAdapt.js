/**
 * 弱项训练的出题、判分和词级对照。
 * 纯函数，不访问网络，也不调用任何模型。
 * 做题记录来自 sessionTask.logDrill 的 nce.task.drillLog。
 * 本模块按题号汇总后写入 nce.drill.itemStats；登录后这两份都由 sessionTask 同步到云端。
 *
 * @module drillAdapt
 */

/** 结果页：答对了但和参考答案字面不同时的一句说明 */
export const DRILL_CHECK_NOTE =
  '考点对了，算对。红色是和参考答案不同的地方：看看是手误、真错，还是只是说法不同。';

export const ITEM_STATS_KEY = 'nce.drill.itemStats';

const NEVER_SEEN_WEIGHT = 2.5;
const LEARNING_WEIGHT = 1.4;
const SAME_DAY_MISS_WEIGHT = 0.8;
const DUE_WINDOW_WEIGHT = 100;
const OVERDUE_WEIGHT = 90;
const MASTERED_REVIEW_WEIGHT = 0.45;
const MASTERED_STREAK = 3;
const MASTERED_GAP_DAYS = 14;
const CATEGORY_WINDOW = 20;

/*
 * 弱项题库（英语教官每周改这里）
 *
 * 加一道题，照着现有的抄一条，填这些字段：
 *   id        唯一，而且以后不要改。做题记录按 id 累计，改了 id 就等于一道新题。
 *   category  薄弱点类别。近期错误率高的类别会多抽几题。
 *   type      spelling 拼写 | fill 填空 | fix 改错 | translate 翻译
 *   prompt    题干。把时态、人称、时间写进题干，避免好几种答案都能算对。
 *   answer    最想让学习者看到的参考答案。
 *   answers   可选。其它同样算对的完整答案（字符串数组）。
 *   accept    可选。整句正则。已经写好的不用删，判分会继续用。
 *   check     可选。考点碎片，正则数组。改错、翻译、整句题要写。
 *             每一条都命中，并且答案不要短得离谱（不少于最长参考答案词数的大约一半），就算对。
 *             拼写题不要写 check，必须和答案一致。
 *   caseSensitive 可选。true 时大小写也要和参考答案一致（句首、星期几）。
 *             句末标点、多余空格，以及已登记的缩写，仍然忽略。
 *   tip       做错时给学习者看的一句说明。
 * 退役：删掉这条，或者加上 retired: true。退役的题不再抽，旧的做题记录还留着。
 */
export const BUILTIN_DRILLS = [
  // 拼写（精确匹配，不要加 check）
  { id: 'sp-caught', category: '拼写', type: 'spelling', prompt: '拼写：抓住（catch 的过去式）', answer: 'caught', tip: 'c + augh + t，和 taught、daughter 一样是 augh。' },
  { id: 'sp-receive', category: '拼写', type: 'spelling', prompt: '拼写：收到（动词原形）', answer: 'receive', tip: 'i before e, except after c：rec-ei-ve。要原形 receive，不是 received。' },
  { id: 'sp-favourite', category: '拼写', type: 'spelling', prompt: '拼写：最喜欢的（英式）', answer: 'favourite', tip: 'favour + ite，中间是 ou。' },
  { id: 'sp-immediately', category: '拼写', type: 'spelling', prompt: '拼写：立刻', answer: 'immediately', tip: 'im-medi-ate-ly，两个 m。' },
  { id: 'sp-brother', category: '拼写', type: 'spelling', prompt: '拼写：兄弟', answer: 'brother', tip: 'bro-ther，不要写成 borother。' },
  { id: 'sp-week', category: '拼写', type: 'spelling', prompt: '拼写：星期、周（不是“弱”）', answer: 'week', tip: 'week 是周；weak 是弱。' },
  { id: 'sp-cute', category: '拼写', type: 'spelling', prompt: '拼写：可爱的', answer: 'cute', tip: 'c-u-t-e，不要写成 cuet。' },

  // 不规则动词
  { id: 'irr-catch', category: '不规则动词', type: 'fill', prompt: '写出 catch 的过去式：', answer: 'caught', tip: 'catch → caught（不是 catched）。' },
  { id: 'irr-drink', category: '不规则动词', type: 'fill', prompt: '写出 drink 的过去式：', answer: 'drank', tip: 'drink → drank（过去式）；drunk 是过去分词。' },
  { id: 'irr-take', category: '不规则动词', type: 'fill', prompt: '写出 take 的过去式：', answer: 'took', tip: 'take → took（不是 taked）。' },
  { id: 'irr-run', category: '不规则动词', type: 'fill', prompt: '写出 run 的过去式：', answer: 'ran', tip: 'run → ran（不是 runed）。' },
  { id: 'irr-bring', category: '不规则动词', type: 'fill', prompt: '写出 bring 的过去式：', answer: 'brought', tip: 'bring → brought。' },
  {
    id: 'irr-see-pp',
    category: '不规则动词',
    type: 'fill',
    prompt: '填空：I have never ______ snow.（see 的过去分词）',
    answer: 'seen',
    answers: ['I have never seen snow.'],
    check: [/\bseen\b/i],
    tip: 'see → saw → seen，have 后面用过去分词。',
  },
  {
    id: 'irr-did-see',
    category: '不规则动词',
    type: 'fix',
    prompt: '改错：Did you saw him yesterday?',
    answer: 'Did you see him yesterday?',
    check: [/\bdid\b/i, /\bsee\b/i],
    tip: '有 did，后面的动词回原形。',
  },
  {
    id: 'irr-didnt-go',
    category: '不规则动词',
    type: 'fix',
    prompt: "改错：She didn't went to work on Monday.",
    answer: "She didn't go to work on Monday.",
    check: [/\bdid not\b/i, /\bgo\b/i],
    tip: "didn't 后面用原形 go。",
  },

  // be 和句子骨架
  {
    id: 'be-want',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错：I am want a cup of tea.',
    answer: 'I want a cup of tea.',
    check: [/\bi want\b/i],
    tip: '动作动词前面不加 be。',
  },
  {
    id: 'be-work',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时）：She is work in a bank.',
    answer: 'She works in a bank.',
    check: [/\bworks\b/i],
    tip: '一般现在时：实义动词直接作谓语，主语 she 要加 -s，不要写成 is working。',
  },
  {
    id: 'be-cute',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错：The cat very cute yesterday.',
    answer: 'The cat was very cute yesterday.',
    answers: ['Yesterday the cat was very cute.', 'Yesterday, the cat was very cute.'],
    check: [/\bwas\b/i],
    tip: '形容词前面要有 be。yesterday 表示过去，the cat 用 was。',
  },
  {
    id: 'be-tired-yesterday',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错：Why are you so tired yesterday?',
    answer: 'Why were you so tired yesterday?',
    check: [/\bwere\b/i, /\byesterday\b/i],
    tip: 'yesterday 表示过去，be 用 was/were。',
  },

  // 问句
  {
    id: 'q-received',
    category: '问句',
    type: 'fix',
    prompt: '改错：When did you received the letter?',
    answer: 'When did you receive the letter?',
    check: [/\bdid\b/i, /\breceive\b/i],
    tip: 'did 已经表示过去，receive 用原形。',
  },
  {
    id: 'q-where',
    category: '问句',
    type: 'fix',
    prompt: '改错：Where he went yesterday?',
    answer: 'Where did he go yesterday?',
    check: [/\bwhere\b/i, /\bdid\b/i, /\bgo\b/i],
    tip: '疑问词 + did + 主语 + 动词原形。',
  },
  {
    id: 'q-what-time',
    category: '问句',
    type: 'translate',
    prompt: '翻译：你昨天几点到家的？',
    answer: 'What time did you get home yesterday?',
    answers: ['What time did you come home yesterday?', 'What time did you arrive home yesterday?', 'What time did you arrive at home yesterday?', 'What time did you reach home yesterday?', 'When did you get home yesterday?'],
    accept: [/^(?:at )?what time did you (?:(?:get|come|reach) (?:back )?home|arrive (?:back )?(?:at )?home) yesterday\??$/i, /^when did you (?:(?:get|come|reach) (?:back )?home|arrive (?:back )?(?:at )?home) yesterday\??$/i, /^what time yesterday did you (?:(?:get|come|reach) (?:back )?home|arrive (?:back )?(?:at )?home)\??$/i, /^yesterday,? what time did you (?:(?:get|come|reach) (?:back )?home|arrive (?:back )?(?:at )?home)\??$/i],
    check: [/\b(what time|when)\b/i, /\bdid\b/i, /\b(get|come|arrive|reach)\b/i, /\bhome\b/i, /\byesterday\b/i],
    tip: '问几点用 What time（When 也可以）；“到家”用 get / come / arrive / reach home。back 不能单独当动词。',
  },
  {
    id: 'q-how-many',
    category: '问句',
    type: 'translate',
    prompt: '翻译：他上周买了几本书？',
    answer: 'How many books did he buy last week?',
    answers: ['Last week, how many books did he buy?', 'Last week how many books did he buy?'],
    check: [/\bhow many\b/i, /\bbooks\b/i, /\bdid\b/i, /\bbuy\b/i],
    tip: 'How many + 名词 + did + 主语 + 动词原形；last week 前不加 at，也可以放在句首。',
  },

  // 第三人称单数
  {
    id: '3sg-likes',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错：My brother is an engineer, he like his job.',
    answer: 'My brother is an engineer, and he likes his job.',
    answers: ['My brother is an engineer and he likes his job.', 'My brother is an engineer. He likes his job.', 'My brother is an engineer; he likes his job.', 'My brother is an engineer who likes his job.'],
    check: [/\blikes\b/i, /\band\b|\bwho\b|\.\s+he\b/i],
    tip: 'he/she/it + 现在时，动词加 -s。逗号不能直接连两句：加 and，或分成两句。',
  },
  {
    id: '3sg-goes',
    category: '第三人称单数',
    type: 'fill',
    prompt: '填空：He ______ (go) to school by bus every day.',
    answer: 'goes',
    answers: ['He goes to school by bus every day.'],
    check: [/\bgoes\b/i],
    tip: '第三人称单数，go → goes。',
  },

  // 现在完成时
  {
    id: 'pf-has-been',
    category: '现在完成时',
    type: 'fill',
    prompt: '填空：He __________ (be) there for six months.（他已经在那儿六个月了）',
    answer: 'has been',
    answers: ['He has been there for six months.'],
    check: [/\bhas been\b/i],
    tip: '现在完成时：has been … for + 时长。主语 he 用 has，不用 have。',
  },
  {
    id: 'pf-three-years',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错（现在还在学）：I learned English for three years.',
    answer: 'I have learned English for three years.',
    answers: ['I have been learning English for three years.', 'I have studied English for three years.', 'I have been studying English for three years.', 'I have learnt English for three years.'],
    accept: [/^i(?: have|'ve) (?:been learning|been studying|learned|learnt|studied) english for three years(?: now)?\.?$/i],
    check: [/\b(have|'ve)\b/i, /\b(learned|learnt|studied|been learning|been studying)\b/i, /\bfor three years\b/i],
    tip: '一直持续到现在，用 have/has + 过去分词（learned 或英式 learnt），或 have been doing。',
  },
  {
    id: 'pf-been-to',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错：Have you ever gone Shanghai?',
    answer: 'Have you ever been to Shanghai?',
    check: [/\bbeen to\b/i, /\bshanghai\b/i],
    tip: '去过某地：have been to；have gone to 是去了还没回来。',
  },
  {
    id: 'pf-since',
    category: '现在完成时',
    type: 'fill',
    prompt: '填 for 或 since：She has been ill ______ Monday.',
    answer: 'since',
    answers: ['She has been ill since Monday.'],
    check: [/\bsince monday\b/i],
    tip: 'since + 起点；for + 一段时间。',
  },
  {
    id: 'pf-yet',
    category: '现在完成时',
    type: 'translate',
    prompt: '翻译（用现在完成时，yet 放句尾）：他还没回家。',
    answer: "He hasn't come home yet.",
    answers: ["He hasn't gone home yet.", "He hasn't got home yet.", "He hasn't gotten home yet.", "He hasn't returned home yet."],
    accept: [/^he (?:has not|hasn't) (?:come|gone|gotten|got|returned) (?:back )?home yet\.?$/i, /^he (?:has not|hasn't) yet (?:come|gone|gotten|got|returned) (?:back )?home\.?$/i],
    check: [/\b(?:has not|hasn't)\b/i, /\b(?:come|gone|got|gotten|returned)\b/i, /\bhome\b/i, /\byet\b/i],
    tip: '否定的完成时 + yet。回家可以说 come home / go home / return home。',
  },

  // 冠词
  {
    id: 'art-engineer',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the 或不填：Tim is ______ engineer.（说他的职业）',
    answer: 'an',
    answers: ['Tim is an engineer.'],
    check: [/\ban\s+engineer\b/i],
    tip: '元音音素开头用 an。说职业用 a/an，不用 the。',
  },
  {
    id: 'art-park',
    category: '冠词',
    type: 'fix',
    prompt: "改错（双方都知道的那个公园）：I didn't go to park last Sunday.",
    answer: "I didn't go to the park last Sunday.",
    answers: ["I didn't go to that park last Sunday."],
    check: [/\b(?:the|that) park\b/i],
    tip: '双方都知道的那个公园，用 the park（that park 也可以）。',
  },
  {
    id: 'art-bed',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the 或不填（不填就写 ×）：She goes to ______ bed at eleven.',
    answer: '×',
    answers: ['She goes to bed at eleven.'],
    accept: [/^(×|x|不填|\/|无|-)$/i],
    check: [/\bto bed\b/i],
    tip: 'go to bed 是固定短语，不加冠词。',
  },
  {
    id: 'art-piano',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the 或不填：He can play ______ piano.',
    answer: 'the',
    answers: ['He can play the piano.'],
    check: [/\bthe piano\b/i],
    tip: '乐器前加 the：play the piano。',
  },
  {
    id: 'art-second',
    category: '冠词',
    type: 'fill',
    prompt: '填第二空（a 或 the）：I bought a book. ______ book is very interesting.',
    answer: 'the',
    answers: ['I bought a book. The book is very interesting.'],
    check: [/\bthe book is\b/i],
    tip: '第二次提到同一个东西，用 the。',
  },

  // 介词和搭配
  {
    id: 'prep-sunday-afternoon',
    category: '介词和搭配',
    type: 'fill',
    prompt: '填 at / on / in 或不填：We went to the park ______ Sunday afternoon.',
    answer: 'on',
    answers: ['We went to the park on Sunday afternoon.'],
    check: [/\bon sunday afternoon\b/i],
    tip: '具体某一天（包括某天的上午/下午）用 on。',
  },
  {
    id: 'prep-last-night',
    category: '介词和搭配',
    type: 'fill',
    prompt: '填 at / on / in 或不填（不填就写 ×）：He came back ______ last night.',
    answer: '×',
    answers: ['He came back last night.'],
    accept: [/^(×|x|不填|\/|无|-)$/i],
    check: [/\bback last night\b/i],
    tip: 'last / this / next / every 前面不加介词。',
  },
  {
    id: 'col-interested',
    category: '介词和搭配',
    type: 'fill',
    prompt: "填空：I'm not really interested __________ fishing.",
    answer: 'in',
    answers: ["I'm not really interested in fishing."],
    check: [/\binterested in\b/i],
    tip: '固定搭配：interested in。',
  },
  {
    id: 'col-good-at',
    category: '介词和搭配',
    type: 'fill',
    prompt: '填空：He is good ______ maths.',
    answer: 'at',
    answers: ['He is good at maths.'],
    check: [/\bgood at\b/i],
    tip: '固定搭配：be good at。',
  },
  {
    id: 'col-arrive-in',
    category: '介词和搭配',
    type: 'fill',
    prompt: '填空：We arrived ______ Shanghai at night.',
    answer: 'in',
    answers: ['We arrived in Shanghai at night.'],
    check: [/\barrived in\b/i],
    tip: 'arrive in + 城市/国家；arrive at + 小地点。',
  },
  {
    id: 'col-wait-for',
    category: '介词和搭配',
    type: 'fill',
    prompt: "填空：I'm waiting ______ my friend.",
    answer: 'for',
    answers: ["I'm waiting for my friend."],
    check: [/\bwaiting for\b/i],
    tip: '固定搭配：wait for。',
  },
  {
    id: 'col-business',
    category: '介词和搭配',
    type: 'fill',
    prompt: "填空：It's none of your __________.",
    answer: 'business',
    answers: ['concern', "It's none of your business.", "It's none of your concern."],
    check: [/\byour (?:business|concern)\b/i],
    tip: '固定说法：none of your business，也可以 none of your concern。',
  },

  // 词的用法
  {
    id: 'use-well',
    category: '词的用法',
    type: 'fix',
    prompt: '改错：Did you sleep good last night?',
    answer: 'Did you sleep well last night?',
    check: [/\bsleep well\b/i],
    tip: '修饰动词用副词 well；good 是形容词。',
  },
  {
    id: 'use-brought-me',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译：他昨天给我带了一本书。',
    answer: 'He brought me a book yesterday.',
    answers: ['He brought a book for me yesterday.', 'He brought a book to me yesterday.', 'Yesterday he brought me a book.', 'Yesterday, he brought me a book.'],
    accept: [/^he brought (me (a|one) book|(a|one) book (for|to) me) yesterday\.?$/i, /^yesterday,? he brought (me (a|one) book|(a|one) book (for|to) me)\.?$/i],
    check: [/\bbrought\b/i, /\bme\b/i],
    tip: '“给我”要译出来：brought me / for me / to me。昨天放句尾或句首都可以。一本用 a 或 one。',
  },
  // ---- 2026-12-07 周复盘补题（根据 L20/L21 回译和 12-10 弱项训练的真实错误）----
  {
    id: 'be-are-catch',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时，否定）：They are not catch any fish.',
    answer: "They don't catch any fish.",
    answers: ['They never catch any fish.', "They don't catch fish.", 'They never catch fish.'],
    check: [/\b(?:do not|never)\b/i, /\bcatch\b/i],
    tip: '一般现在时的否定：do not / don’t + 动词原形，或 never + 动词。动词前面不要再放 are。',
  },
  {
    id: 'be-are-must',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错：You are must give up fishing.',
    answer: 'You must give up fishing.',
    answers: ['You should give up fishing.', 'You have to give up fishing.', 'You need to give up fishing.'],
    check: [/\b(?:must|should|have to|need to)\b/i, /^(?!.*\bare (?:must|should)\b)/i, /\bgive up fishing\b/i],
    tip: 'must / can / should 是情态动词，前面不能加 be，后面直接接动词原形。',
  },
  {
    id: 'be-even-unlucky',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时）：I even more unlucky.',
    answer: 'I am even more unlucky.',
    answers: ['I am even less lucky.', "I'm even more unlucky.", "I'm even less lucky."],
    check: [/\b(?:am|'m)\b/i, /\beven\b/i, /\b(?:unlucky|lucky)\b/i],
    tip: '形容词（unlucky）前面要有 be：I am … 。中文说“我更倒霉”，英文必须补上 am。',
  },
  {
    id: 'q-why-think',
    category: '问句',
    type: 'translate',
    prompt: '翻译（一般现在时）：为什么人们认为他疯了？',
    answer: 'Why do people think he is mad?',
    answers: ["Why do people think he's mad?", 'Why do people think that he is mad?', "Why do people think that he's mad?", 'Why do people think he is crazy?', "Why do people think he's crazy?"],
    check: [/\bwhy do people think\b/i, /\bhe(?: is|'s) (?:mad|crazy)\b/i],
    tip: 'Why + do + people + think；think 后面的句子要有自己的 be：he is mad。不要写成 Why are people think …。',
  },
  {
    id: 'q-why-fishing',
    category: '问句',
    type: 'translate',
    prompt: '翻译：为什么钓鱼是作者最喜欢的运动？',
    answer: "Why is fishing the writer's favourite sport?",
    answers: ["Why is fishing the writer's favorite sport?", "Why is fishing the author's favourite sport?", "Why is fishing the author's favorite sport?"],
    check: [/\bwhy is fishing\b/i, /\b(?:writer|author)'s\b/i, /\bfavou?rite\b/i, /\bsport\b/i],
    tip: '特殊疑问句：Why + be + 主语 + …。be 要放在主语 fishing 前面；“作者的”用 the writer’s。',
  },
  {
    id: 'art-an-important',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the：But they don’t realize ______ important thing.（一件重要的事）',
    answer: 'an',
    answers: ["But they don't realize an important thing."],
    check: [/\ban\s+important\b/i],
    tip: 'important 以元音音素开头，用 an：an important thing（an airport、an engineer 同理）。',
  },
  {
    id: 'art-river',
    category: '冠词',
    type: 'fix',
    prompt: '改错（说话人都知道的那条河）：I spend every morning on river.',
    answer: 'I spend every morning on the river.',
    answers: ['I spent every morning on the river.', 'I spend every morning by the river.', 'I spend every morning at the river.'],
    check: [/\b(?:on|by|at|along|near) the river\b/i, /\bmornings?\b/i],
    tip: '双方都知道的那条河，river 前面要有 the：on the river。单数可数名词不能光秃秃地出现。',
  },
  {
    id: 'use-back-home',
    category: '词的用法',
    type: 'fix',
    prompt: '改错（一般现在时，习惯）：I am always back home with empty hands.',
    answer: 'I always go home with empty hands.',
    answers: ['I always come home with empty hands.', 'I always go home empty-handed.', 'I always come home empty-handed.', 'I always get home with empty hands.', 'I always go back home with empty hands.', 'I always come back home with empty hands.'],
    check: [/\balways\b/i, /\b(?:go|come|get|return)(?: back)? home\b/i, /\bempty[- ]hand/i],
    tip: 'back 不是动词。“回家”是动作：go home / come home / get home；am back home 说的是状态。',
  },
  {
    id: '3sg-waste-time',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（一般现在时）：It really waste time.',
    answer: 'It really wastes time.',
    answers: ["It's a waste of time.", 'It is a waste of time.', "It's really a waste of time.", 'It is really a waste of time.', 'It really wastes my time.'],
    check: [/\b(?:wastes|waste of)\b/i],
    tip: 'it 是第三人称单数，一般现在时动词加 -s：wastes。也可以用名词说法：a waste of time。',
  },
  {
    id: '3sg-everybody-says',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（一般现在时）：Everybody say I must be mad.',
    answer: 'Everybody says I must be mad.',
    answers: ['Everyone says I must be mad.', 'Everybody says that I must be mad.', 'Everyone says that I must be mad.'],
    check: [/\b(?:everybody|everyone) says\b/i, /\bmust be mad\b/i],
    tip: 'everybody / everyone 当第三人称单数用，动词加 -s：says。',
  },
  {
    id: 'use-gave-me',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（一般过去时）：我的朋友上周给了我一本书。',
    answer: 'My friend gave me a book last week.',
    answers: ['My friend gave a book to me last week.', 'Last week my friend gave me a book.', 'Last week, my friend gave me a book.', 'My friend gave me one book last week.'],
    check: [/\bgave (?:me (?:a|one) (?:\w+ )?book|(?:a|one) (?:\w+ )?book to me)\b/i, /\blast week\b/i],
    tip: 'give sb sth：gave me a book，“我”紧跟在动词后面，不要写成 gave a me book。last week 前面不加 at。',
  },
  {
    id: 'col-interested-sitting',
    category: '介词和搭配',
    type: 'fix',
    prompt: '改错：I am only interested sit in a boat.',
    answer: 'I am only interested in sitting in a boat.',
    answers: ["I'm only interested in sitting in a boat."],
    check: [/\binterested in sitting\b/i, /\bboat\b/i],
    tip: 'be interested in 后面接名词或动词的 -ing 形式：interested in sitting。in 不能漏，sit 要变成 sitting。',
  },

  // ---- 2026-12-14 题库扩充（多写或漏写 be、冠词、三单、双宾语、时态、搭配、拼写）----
  // be 和句子骨架
  {
    id: 'be-are-like',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时，表示喜欢）：They are like this song.',
    answer: 'They like this song.',
    check: [/\bthey like\b/i, /\bsong\b/i],
    tip: 'like 是实义动词，前面不加 are。喜欢这首歌：They like this song。',
  },
  {
    id: 'be-is-have',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时）：She is have a new bag.',
    answer: 'She has a new bag.',
    answers: ['She has got a new bag.', "She's got a new bag."],
    check: [/\b(?:she has|she's got)\b/i, /\bbag\b/i],
    tip: 'have 是实义动词，前面不加 is。主语 she 用 has。',
  },
  {
    id: 'be-is-can',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错：He is can swim.',
    answer: 'He can swim.',
    check: [/\bhe can swim\b/i],
    tip: 'can 是情态动词，前面不能加 be，后面直接接动词原形。',
  },
  {
    id: 'be-am-know',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时）：I am know the answer.',
    answer: 'I know the answer.',
    check: [/\bi know\b/i, /\banswer\b/i],
    tip: 'know 是实义动词，前面不加 am。',
  },
  {
    id: 'be-am-read',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时，每天的习惯）：I am read a newspaper every morning.',
    answer: 'I read a newspaper every morning.',
    check: [/\bi read\b/i, /\bnewspaper\b/i, /\bevery morning\b/i],
    tip: '习惯用一般现在时。read 是实义动词，前面不加 am。',
  },
  {
    id: 'be-are-play',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时，习惯）：The boys are play football after school.',
    answer: 'The boys play football after school.',
    check: [/\bboys play\b/i, /\bfootball\b/i],
    tip: 'play 是实义动词，前面不加 are。after school 表示习惯，用一般现在时。',
  },
  {
    id: 'be-children-hungry',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时）：The children very hungry.',
    answer: 'The children are very hungry.',
    answers: ['The children are hungry.'],
    check: [/\bchildren are\b/i, /\bhungry\b/i],
    tip: '形容词 hungry 前面要有 be。children 是复数，用 are。',
  },
  {
    id: 'be-sister-teacher',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时，说职业）：My sister a teacher.',
    answer: 'My sister is a teacher.',
    check: [/\bsister is\b/i, /\ba teacher\b/i],
    tip: '说职业时，名词前面要有 be：is a teacher。',
  },
  {
    id: 'be-weather-bad',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（上周五）：The weather very bad last Friday.',
    answer: 'The weather was very bad last Friday.',
    answers: ['The weather was bad last Friday.', 'Last Friday the weather was very bad.', 'Last Friday, the weather was very bad.'],
    check: [/\bweather was\b/i, /\bbad\b/i, /\blast friday\b/i, /^(?!.*\b(?:on|in|at) last friday\b)/i],
    tip: '形容词 bad 前面要有 be。last Friday 是过去，weather 用 was。last 前面不加 on。',
  },
  {
    id: 'be-smith-busy',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（今天）：Mr. Smith very busy today.',
    answer: 'Mr. Smith is very busy today.',
    answers: ['Mr Smith is very busy today.'],
    check: [/\bsmith is\b/i, /\bbusy\b/i, /\btoday\b/i],
    tip: '形容词 busy 前面要有 be。说的是今天，Mr. Smith 用 is。',
  },

  // 冠词
  {
    id: 'art-honest',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the：He is ______ honest man.（一个诚实的人）',
    answer: 'an',
    answers: ['He is an honest man.'],
    check: [/^(?:an)$|\ban honest\b/i],
    tip: 'honest 的 h 不发音，以元音音素开头，用 an。',
  },
  {
    id: 'art-university',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the：He is ______ university student.（一个大学生）',
    answer: 'a',
    answers: ['He is a university student.'],
    check: [/^(?:a)$|\ba university\b/i],
    tip: 'university 以辅音音素 /j/ 开头，用 a，不用 an。',
  },
  {
    id: 'art-cat-the',
    category: '冠词',
    type: 'fill',
    prompt: '填第二空（a 或 the）：She has a cat. ______ cat is black.',
    answer: 'the',
    answers: ['She has a cat. The cat is black.', 'The cat is black.'],
    check: [/^(?:the)$|\bthe cat is\b/i],
    tip: '第二次提到同一只猫，用 the。',
  },
  {
    id: 'art-work',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the 或不填（不填就写 ×）：My father goes to ______ work at eight.',
    answer: '×',
    answers: ['My father goes to work at eight.'],
    accept: [/^(×|x|不填|\/|无|-)$/i],
    check: [/^(?:×|x|不填|\/|无|-)$|\bto work\b/i],
    tip: 'go to work 是固定说法，不加冠词。',
  },
  {
    id: 'art-breakfast',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the 或不填（不填就写 ×）：We have ______ breakfast at seven.',
    answer: '×',
    answers: ['We have breakfast at seven.', 'We have breakfast at 7.'],
    accept: [/^(×|x|不填|\/|无|-)$/i],
    check: [/^(?:×|x|不填|\/|无|-)$|\bhave breakfast\b/i],
    tip: '一日三餐前面不加冠词：have breakfast。',
  },
  {
    id: 'art-moon',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the：At night we can see ______ moon.（世界上只有一个月亮）',
    answer: 'the',
    answers: ['At night we can see the moon.'],
    check: [/^(?:the)$|\bthe moon\b/i],
    tip: '世界上独一无二的东西用 the：the moon。',
  },
  {
    id: 'art-theatre',
    category: '冠词',
    type: 'fix',
    prompt: '改错（双方都知道的那家剧院）：They went to theatre on Saturday.',
    answer: 'They went to the theatre on Saturday.',
    answers: ['They went to the theater on Saturday.'],
    check: [/\bwent\b/i, /\bthe theat(?:re|er)\b/i, /\bsaturday\b/i],
    tip: '去剧院要加 the：go to the theatre。theater 是美式拼写，也可以。',
  },
  {
    id: 'art-best',
    category: '冠词',
    type: 'fill',
    prompt: '填 a / an / the：This is ______ best seat in the room.',
    answer: 'the',
    answers: ['This is the best seat in the room.'],
    check: [/^(?:the)$|\bthe best\b/i],
    tip: '最高级前面用 the：the best。',
  },

  // 第三人称单数
  {
    id: '3sg-does-like',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（一般现在时）：Does he likes coffee?',
    answer: 'Does he like coffee?',
    check: [/\bdoes he like\b/i, /\bcoffee\b/i],
    tip: '有 does，后面的动词用原形 like，不要 likes。',
  },
  {
    id: '3sg-doesnt-go',
    category: '第三人称单数',
    type: 'fix',
    prompt: "改错（一般现在时）：She doesn't goes to the office.",
    answer: "She doesn't go to the office.",
    answers: ['She does not go to the office.'],
    check: [/\bdoes not go\b/i, /\boffice\b/i],
    tip: "doesn't 后面用动词原形 go，不要 goes。",
  },
  {
    id: '3sg-watches',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（一般现在时）：He watch TV every evening.',
    answer: 'He watches TV every evening.',
    answers: ['He watches television every evening.'],
    check: [/\bwatches\b/i, /\b(?:tv|television)\b/i, /\bevery evening\b/i],
    tip: 'he 是第三人称单数，watch 要加 -es：watches。',
  },
  {
    id: '3sg-studies',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（一般现在时）：She study English at night.',
    answer: 'She studies English at night.',
    check: [/\bstudies\b/i, /\benglish\b/i],
    tip: '辅音加 y 结尾，第三人称把 y 改成 i 再加 -es：studies。',
  },
  {
    id: '3sg-has-car',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（一般现在时）：Tom have a small car.',
    answer: 'Tom has a small car.',
    answers: ['Tom has got a small car.', "Tom's got a small car."],
    check: [/\b(?:tom has|tom's got)\b/i, /\bcar\b/i],
    tip: 'Tom 是第三人称单数，have 要变成 has。',
  },
  {
    id: '3sg-dont-speak',
    category: '第三人称单数',
    type: 'fix',
    prompt: "改错（一般现在时，否定）：He don't speak French.",
    answer: "He doesn't speak French.",
    answers: ['He does not speak French.'],
    check: [/\bdoes not speak\b/i, /\bfrench\b/i],
    tip: "he 的否定是 doesn't，不是 don't。doesn't 后面用原形 speak。",
  },

  // 词的用法：双宾语
  {
    id: 'use-gave-pen',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（一般过去时）：她给了我一支钢笔。',
    answer: 'She gave me a pen.',
    answers: ['She gave a pen to me.', 'She gave me one pen.', 'She gave one pen to me.'],
    check: [/\bgave\b/i, /\b(?:me a pen|me one pen|a pen to me|one pen to me)\b/i, /^(?!.*\b(?:have|has|'ve|'s) gave\b)/i],
    tip: 'give 的双宾语：gave me a pen。不要写成 gave a me pen。',
  },
  {
    id: 'use-brought-coffee',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（一般过去时）：他给她带了一杯咖啡。',
    answer: 'He brought her a cup of coffee.',
    answers: ['He brought a cup of coffee for her.', 'He brought a cup of coffee to her.'],
    check: [/\bbrought\b/i, /\b(?:her a cup of coffee|a cup of coffee (?:for|to) her)\b/i, /^(?!.*\b(?:have|has|'ve|'s) brought\b)/i],
    tip: 'bring 的双宾语：brought her a cup of coffee。her 紧跟在动词后面。',
  },
  {
    id: 'use-showed-photo',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（一般过去时）：她给我看了一张照片。',
    answer: 'She showed me a photo.',
    answers: ['She showed a photo to me.', 'She showed me a photograph.', 'She showed a photograph to me.', 'She showed me a picture.', 'She showed a picture to me.'],
    check: [/\bshowed\b/i, /\b(?:me a (?:photo|photograph|picture)|a (?:photo|photograph|picture) to me)\b/i, /^(?!.*\b(?:have|has|'ve|'s) showed\b)/i],
    tip: 'show 的双宾语：showed me a photo。不要写成 showed a me photo。',
  },
  {
    id: 'use-sent-letter',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（上周）：我上周给他寄了一封信。',
    answer: 'I sent him a letter last week.',
    answers: ['I sent a letter to him last week.', 'Last week I sent him a letter.', 'Last week, I sent him a letter.', 'I posted a letter to him last week.', 'Last week I posted a letter to him.'],
    check: [/\b(?:sent|posted)\b/i, /\b(?:him a letter|a letter to him)\b/i, /\blast week\b/i, /^(?!.*\b(?:on|in|at) last week\b)/i, /^(?!.*\b(?:have|has|'ve|'s) (?:sent|posted)\b)/i],
    tip: 'send 的双宾语：sent him a letter。last week 前面不加 at 或 on。',
  },
  {
    id: 'use-made-cake',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（昨天）：妈妈昨天给我做了一块蛋糕。',
    answer: 'My mother made me a cake yesterday.',
    answers: ['Mum made me a cake yesterday.', 'Mom made me a cake yesterday.', 'My mother made a cake for me yesterday.', 'Yesterday my mother made me a cake.', 'Yesterday, my mother made me a cake.'],
    check: [/\bmade\b/i, /\b(?:me a cake|a cake for me)\b/i, /\byesterday\b/i, /^(?!.*\b(?:on|in|at) yesterday\b)/i, /^(?!.*\b(?:have|has|'ve|'s) made\b)/i],
    tip: 'make 的双宾语：made me a cake。不要写成 made a me cake。昨天放句首或句尾都可以。',
  },

  // 时态：现在完成时、过去时间、did 问句
  {
    id: 'pf-worked-for',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错（他现在还在这里工作）：He works here for ten years.',
    answer: 'He has worked here for ten years.',
    answers: ['He has been working here for ten years.', 'He has worked here for 10 years.', 'He has been working here for 10 years.', "He's worked here for ten years.", "He's been working here for ten years."],
    check: [/\b(?:he has worked|he has been working|he's worked|he's been working)\b/i, /\bfor (?:ten|10) years\b/i],
    tip: "从过去一直持续到现在，用 has worked 或 has been working，再加 for + 时长。He's worked 是 has 的缩写。",
  },
  {
    id: 'pf-since-2019',
    category: '现在完成时',
    type: 'fill',
    prompt: '填 for 或 since：He has lived here ______ 2019.',
    answer: 'since',
    answers: ['He has lived here since 2019.'],
    check: [/^(?:since)$|\bsince 2019\b/i],
    tip: 'since + 起点（2019）；for + 一段时间。',
  },
  {
    id: 'pf-been-twice',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错（人已经回来了，去过两次）：She has gone to Beijing twice.',
    answer: 'She has been to Beijing twice.',
    check: [/\bhas been to\b/i, /\bbeijing\b/i, /\btwice\b/i],
    tip: '去过又回来了：has been to。has gone to 是去了还没回来。有 twice 这种经历，用 been to。',
  },
  {
    id: 'pf-gone-shop',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错（人还没回来）：Where is Tom? He has been to the shop.',
    answer: 'Where is Tom? He has gone to the shop.',
    answers: ["Where's Tom? He has gone to the shop.", 'Tom has gone to the shop.'],
    check: [/\bhas gone to\b/i, /\bshop\b/i],
    tip: 'Where is Tom 说明他现在不在。还没回来用 has gone to，不用 has been to。',
  },
  {
    id: 'pf-saw-yesterday',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错（昨天已经见过，事情结束了）：I have seen him yesterday.',
    answer: 'I saw him yesterday.',
    answers: ['Yesterday I saw him.', 'Yesterday, I saw him.'],
    check: [/\bsaw\b/i, /\bhim\b/i, /\byesterday\b/i, /^(?!.*\b(?:have|has|'ve|'s) (?:saw|seen)\b)/i],
    tip: 'yesterday 是明确的过去时间，用一般过去时 saw，不用现在完成时。',
  },
  {
    id: 'irr-bought-ticket',
    category: '不规则动词',
    type: 'translate',
    prompt: '翻译（昨天）：我昨天买了一张票。',
    answer: 'I bought a ticket yesterday.',
    answers: ['Yesterday I bought a ticket.', 'Yesterday, I bought a ticket.', 'I bought one ticket yesterday.'],
    check: [/\bbought\b/i, /\b(?:a|one) ticket\b/i, /\byesterday\b/i, /^(?!.*\b(?:on|in|at) yesterday\b)/i, /^(?!.*\b(?:have|has|'ve|'s) bought\b)/i],
    tip: '昨天是过去，buy 的过去式是 bought。yesterday 前面不加 on，放句首或句尾都可以。',
  },
  {
    id: 'irr-met-friend',
    category: '不规则动词',
    type: 'translate',
    prompt: '翻译（昨晚）：昨晚我遇见了一位老朋友。',
    answer: 'I met an old friend last night.',
    answers: ['Last night I met an old friend.', 'Last night, I met an old friend.'],
    check: [/\bmet\b/i, /\bold friend\b/i, /\blast night\b/i, /^(?!.*\b(?:on|in|at) last night\b)/i, /^(?!.*\b(?:have|has|'ve|'s) met\b)/i],
    tip: '昨晚是过去，meet 的过去式是 met。last night 前面不加 on 或 in。',
  },
  {
    id: 'q-did-finish',
    category: '问句',
    type: 'fix',
    prompt: '改错（昨天）：You finished the work yesterday?',
    answer: 'Did you finish the work yesterday?',
    check: [/^did you finish\b/i, /\bwork\b/i, /\byesterday\b/i],
    tip: '过去的一般疑问句用 Did 开头，后面接动词原形 finish。不要只用陈述句加问号。',
  },

  // 介词和搭配
  {
    id: 'col-arrive-station',
    category: '介词和搭配',
    type: 'fill',
    prompt: '填空：We arrived ______ the station at noon.（车站是小地点）',
    answer: 'at',
    answers: ['We arrived at the station at noon.'],
    check: [/^(?:at)$|\barrived at the station\b/i],
    tip: 'arrive at + 小地点（the station）；arrive in + 城市或国家。',
  },
  {
    id: 'col-wait-bus',
    category: '介词和搭配',
    type: 'fix',
    prompt: '改错：She is waiting the bus.',
    answer: 'She is waiting for the bus.',
    answers: ["She's waiting for the bus."],
    check: [/\bwaiting for the bus\b/i],
    tip: '固定搭配：wait for。waiting 后面不能直接接 the bus。',
  },
  {
    id: 'col-monday-morning',
    category: '介词和搭配',
    type: 'fill',
    prompt: '填 at / on / in：The class begins ______ Monday morning.',
    answer: 'on',
    answers: ['The class begins on Monday morning.'],
    check: [/^(?:on)$|\bon monday morning\b/i],
    tip: '具体某一天的上午、下午用 on：on Monday morning。',
  },
  {
    id: 'use-speak-well',
    category: '词的用法',
    type: 'fix',
    prompt: '改错：She speaks English good.',
    answer: 'She speaks English well.',
    answers: ['She speaks English very well.', 'She speaks good English.'],
    check: [/\bspeaks\b/i, /\b(?:english (?:very )?well|good english)\b/i],
    tip: '修饰动词 speak 用副词 well。也可以说 good English（good 修饰名词）。不要说 speaks English good。',
  },

  // 拼写，以及句首、星期几的大写
  { id: 'sp-because', category: '拼写', type: 'spelling', prompt: '拼写：因为', answer: 'because', tip: 'b-e-c-a-u-s-e。不要写成 becouse。' },
  { id: 'sp-tomorrow', category: '拼写', type: 'spelling', prompt: '拼写：明天', answer: 'tomorrow', tip: 'to-mor-row：一个 m，两个 r。不要写成 tommorow。' },
  {
    id: 'cap-yesterday-sunday',
    category: '拼写',
    type: 'fix',
    caseSensitive: true,
    prompt: '改错（句首大写，星期几也大写）：yesterday was sunday.',
    answer: 'Yesterday was Sunday.',
    check: [/^Yesterday was Sunday\.?$/],
    tip: '句子第一个词要大写。星期几是专有名词，Sunday 的首字母也要大写。',
  },

  // ---- 2026-12-20 周复盘补题（根据 12/20–12/26 周报和随后练习里的真实错误）----
  // sp-receive 已考原形 receive；这里改考过去式 received，对应 recived。
  { id: 'sp-received', category: '拼写', type: 'spelling', prompt: '拼写：收到了（receive 的过去式）', answer: 'received', tip: 'receive 的过去式是 received：rec-ei-ved。不要写成 recived。' },
  { id: 'sp-bottle', category: '拼写', type: 'spelling', prompt: '拼写：瓶子', answer: 'bottle', tip: 'bot-tle，结尾是 le。不要写成 bottal。' },
  { id: 'sp-beautiful', category: '拼写', type: 'spelling', prompt: '拼写：美丽的', answer: 'beautiful', tip: 'beau-ti-ful：先写 beau，再写 ti，最后 ful（一个 l）。不要写成 buitiful。' },
  { id: 'sp-modern', category: '拼写', type: 'spelling', prompt: '拼写：现代的', answer: 'modern', tip: 'mod-ern，中间有 er。不要写成 moden。' },
  {
    id: 'be-lives-nigeria',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（一般现在时，她现在住在那里）：Her home in Nigeria.',
    answer: 'She lives in Nigeria.',
    answers: ['She lives in Nigeria now.', 'She is living in Nigeria.', "She's living in Nigeria."],
    check: [/\bshe\b/i, /\b(?:lives|(?:is|'s) living)\b/i, /\bin nigeria\b/i, /^(?!.*\bher lives\b)/i],
    tip: '这句话缺谓语。主语要用 She，不要写成 Her lives。一般现在时：She lives in Nigeria。',
  },
  {
    id: 'be-must-be-house',
    category: 'be 和句子骨架',
    type: 'fix',
    prompt: '改错（表示推测，一般现在时）：It must the only modern house in the district.',
    answer: 'It must be the only modern house in the district.',
    answers: ['It must be the only modern house in this district.'],
    check: [/\bmust be\b/i, /\bonly modern house\b/i, /\bdistrict\b/i],
    tip: 'must 后面要接动词原形。表示“一定是”时用 must be，不能写成 must the only…。',
  },
  {
    id: 'use-said-would',
    category: '词的用法',
    type: 'fix',
    prompt: '改错（间接引语，主句是过去时 said）：She said she will come to England next year.',
    answer: 'She said she would come to England next year.',
    answers: [
      'She said that she would come to England next year.',
      'She said she would come to England the following year.',
      'She said that she would come to England the following year.',
      'She said she was going to come to England next year.',
      'She said that she was going to come to England next year.',
    ],
    check: [/\bsaid\b/i, /\b(?:would|was going to)\b/i, /\bcome to england\b/i, /^(?!.*\bwill\b)/i],
    tip: '主句 said 是过去时，后面的将来用 would（或 was going to），不用 will。come 后面还要有 to：come to England。',
  },
  {
    id: 'col-come-to-england',
    category: '介词和搭配',
    type: 'fix',
    prompt: '改错（去年夏天，一般过去时）：Last summer he came England.',
    answer: 'Last summer he came to England.',
    answers: ['He came to England last summer.', 'Last summer, he came to England.'],
    check: [/\bcame to england\b/i, /\blast summer\b/i, /^(?!.*\b(?:on|in|at) last summer\b)/i],
    tip: 'come 后面接国家或城市要加 to：came to England。不要写成 came England。last summer 前面不加 on。',
  },
  {
    id: 'use-built-five-months',
    category: '词的用法',
    type: 'translate',
    prompt: '翻译（一般过去时，被动）：这栋房子是五个月前建成的。',
    answer: 'This house was built five months ago.',
    answers: [
      'This house was completed five months ago.',
      'The house was built five months ago.',
      'The house was completed five months ago.',
      'This house was built 5 months ago.',
      'This house was completed 5 months ago.',
      'The house was built 5 months ago.',
      'The house was completed 5 months ago.',
      'Five months ago this house was built.',
      'Five months ago, this house was built.',
      'Five months ago the house was built.',
      'Five months ago, the house was built.',
      'Five months ago this house was completed.',
      'Five months ago, this house was completed.',
      'Five months ago the house was completed.',
      'Five months ago, the house was completed.',
    ],
    check: [/\b(?:this|the) house\b/i, /\bwas (?:built|completed)\b/i, /\b(?:five|5) months ago\b/i, /^(?!.*\blast (?:five|5) months?\b)/i],
    tip: '“五个月前”用 five months ago，不用 last 5 month。房子被建成用被动：was built 或 was completed。',
  },
  {
    id: 'col-letter-from',
    category: '介词和搭配',
    type: 'fix',
    prompt: '改错（昨天，一般过去时）：Yesterday I received a letter by a girl.',
    answer: 'Yesterday I received a letter from a girl.',
    answers: [
      'Yesterday, I received a letter from a girl.',
      'I received a letter from a girl yesterday.',
      'Yesterday I got a letter from a girl.',
      'Yesterday, I got a letter from a girl.',
      'I got a letter from a girl yesterday.',
    ],
    check: [/\b(?:received|got)\b/i, /\bletter from\b/i, /\bgirl\b/i, /\byesterday\b/i, /^(?!.*\bletter by\b)/i, /^(?!.*\b(?:on|in|at) yesterday\b)/i],
    tip: '来自某人的信用 from：a letter from a girl。不要写成 a letter by a girl。yesterday 前面不加 on。',
  },
  {
    id: '3sg-if-comes',
    category: '第三人称单数',
    type: 'fix',
    prompt: '改错（条件句：如果她来，她会得到一个惊喜）：If she come, and she will get a surprise.',
    answer: 'If she comes, she will get a surprise.',
    answers: [
      'If she comes she will get a surprise.',
      "If she comes, she'll get a surprise.",
      "If she comes she'll get a surprise.",
    ],
    check: [/\bif she comes\b/i, /\bshe(?: will|'ll) get a surprise\b/i, /^(?!.*\band she will\b)/i],
    tip: '条件句中间不要加 and。if 从句主语 she 用 comes；主句用一般将来时 she will get a surprise。',
  },
  // irr-see-pp 已考 I have never ______ snow；这里改成另一句改错，避免复制原题。
  {
    id: 'pf-never-seen-sea',
    category: '现在完成时',
    type: 'fix',
    prompt: '改错（现在完成时，到现在为止的经历）：She has never saw the sea.',
    answer: 'She has never seen the sea.',
    answers: ["She's never seen the sea.", 'She has never seen the ocean.', "She's never seen the ocean."],
    check: [/\b(?:she has|she's) never seen\b/i, /\b(?:sea|ocean)\b/i, /^(?!.*\bsaw\b)/i],
    tip: 'have / has 后面用过去分词 seen，不用过去式 saw。see → saw → seen。',
  },
];

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeAnswer(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[’‘]/g, "'");
}

/**
 * 只把这些缩写和完整形式看成同一个答案。
 * 不包含 it's = it has、can't = can not、I've = I have 等未列出的情况。
 */
const CONTRACTION_PAIRS = [
  ["isn't", 'is not'],
  ["don't", 'do not'],
  ["doesn't", 'does not'],
  ["didn't", 'did not'],
  ["i'm", 'i am'],
  ["it's", 'it is'],
  ["haven't", 'have not'],
  ["hasn't", 'has not'],
  ["can't", 'cannot'],
  ["wasn't", 'was not'],
  ["weren't", 'were not'],
];

function expandContractions(lowered) {
  let s = lowered;
  for (const [short, full] of CONTRACTION_PAIRS) {
    const re = new RegExp(`(?<![a-z])${escapeRegExp(short)}(?![a-z])`, 'g');
    s = s.replace(re, full);
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** 比较用：大小写、首尾/重复空格、句末一个或多个 . ? !（含全角），以及上表里的缩写。 */
export function comparisonKey(text) {
  const stripped = normalizeAnswer(text)
    .toLowerCase()
    .replace(/[.?!。？！]+$/u, '')
    .trim();
  return expandContractions(stripped);
}

function answerSurfaces(text) {
  const normalized = normalizeAnswer(text);
  const stripped = normalized.replace(/[.?!。？！]+$/u, '').trim();
  return [normalized, stripped, comparisonKey(text)];
}

function caseSensitiveKey(text) {
  return casePreservingExpand(text).replace(/\s+/g, ' ').trim();
}

/**
 * 参考答案、answers 列表里的任一字符串，或 accept 正则，都算对。
 * caseSensitive 的题还要求大小写一致。
 * @param {{ answer?: string, answers?: string[], accept?: RegExp[], caseSensitive?: boolean }} item
 * @param {string} userText
 */
export function drillAnswerMatches(item, userText) {
  const candidates = [item?.answer, ...(Array.isArray(item?.answers) ? item.answers : [])];
  if (item?.caseSensitive) {
    const key = caseSensitiveKey(userText);
    if (!key) return false;
    if (candidates.some((candidate) => candidate != null && caseSensitiveKey(candidate) === key)) return true;
    const patterns = Array.isArray(item?.accept) ? item.accept : [];
    if (!patterns.length) return false;
    const surfaces = [normalizeAnswer(userText), caseSensitiveKey(userText)];
    return patterns.some((re) => surfaces.some((surface) => re.test(surface)));
  }
  const key = comparisonKey(userText);
  if (!key) return false;
  if (candidates.some((candidate) => candidate != null && comparisonKey(candidate) === key)) return true;
  const patterns = Array.isArray(item?.accept) ? item.accept : [];
  if (!patterns.length) return false;
  const surfaces = answerSurfaces(userText);
  return patterns.some((re) => surfaces.some((surface) => re.test(surface)));
}

/** 错题展示：主参考答案之外、写法确实不同的可接受答案。 */
export function alsoAcceptedText(item) {
  if (!item || !Array.isArray(item.answers)) return '';
  const mainKey = comparisonKey(item.answer);
  const seen = new Set();
  const alts = [];
  for (const candidate of item.answers) {
    const text = String(candidate ?? '').trim();
    if (!text) continue;
    const key = comparisonKey(text);
    if (!key || key === mainKey || seen.has(key)) continue;
    seen.add(key);
    alts.push(text);
  }
  return alts.length ? `（也可以：${alts.join(' / ')}）` : '';
}

function referenceStrings(item) {
  const list = [];
  if (item?.answer != null && String(item.answer).trim()) list.push(String(item.answer));
  if (Array.isArray(item?.answers)) {
    for (const candidate of item.answers) {
      if (candidate != null && String(candidate).trim()) list.push(String(candidate));
    }
  }
  return list;
}

function testRegex(pattern, text) {
  if (!(pattern instanceof RegExp)) return false;
  const flags = pattern.flags.includes('i') ? 'i' : '';
  return new RegExp(pattern.source, flags).test(text);
}

/** 学习者眼里的词数：不展开缩写，去掉标点。 */
function surfaceWords(text) {
  const stripped = normalizeAnswer(text)
    .replace(/[.,!?;:。？！、，；：'"“”()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped ? stripped.split(' ') : [];
}

function minWordsForCheck(item) {
  const counts = referenceStrings(item).map((text) => surfaceWords(text).length);
  const longest = counts.length ? Math.max(...counts) : 0;
  const sentence = item?.type === 'fix' || item?.type === 'translate' || longest >= 4;
  if (!sentence) return 1;
  return Math.max(1, Math.ceil(longest * 0.5));
}

function passesCheck(item, userText) {
  if (!item || item.type === 'spelling') return false;
  if (!Array.isArray(item.check) || !item.check.length) return false;
  const texts = [normalizeAnswer(userText), comparisonKey(userText)];
  const hit = item.check.every((pattern) => texts.some((text) => testRegex(pattern, text)));
  if (!hit) return false;
  return surfaceWords(userText).length >= minWordsForCheck(item);
}

function casePreservingExpand(text) {
  let s = normalizeAnswer(text).replace(/[.?!。？！]+$/u, '').trim();
  for (const [short, full] of CONTRACTION_PAIRS) {
    const re = new RegExp(`(?<![A-Za-z])${escapeRegExp(short)}(?![A-Za-z])`, 'gi');
    s = s.replace(re, (match) => {
      const upper = match[0] !== match[0].toLowerCase() && match[0] === match[0].toUpperCase();
      return upper ? full.charAt(0).toUpperCase() + full.slice(1) : full;
    });
  }
  return s;
}

/** 对照用的词。比较时去掉标点；展示时保留学习者实际写下的符号，交给调用方做 HTML 转义。 */
function diffTokens(text) {
  const tokens = [];
  for (const part of casePreservingExpand(text).split(/\s+/)) {
    if (!part) continue;
    const display = part.replace(/^[.?!。？！]+|[.?!。？！]+$/g, '');
    if (!display) continue;
    const key = display
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff×']+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!key) {
      tokens.push({ key: display.toLowerCase(), display });
      continue;
    }
    const pieces = key.split(' ');
    if (pieces.length === 1) {
      tokens.push({ key, display });
      continue;
    }
    pieces.forEach((piece, index) => {
      tokens.push({ key: piece, display: index === 0 ? display : piece });
    });
  }
  return tokens;
}

function keyTokens(text) {
  return diffTokens(text).map((token) => token.key);
}

function alignWords(user, ref) {
  const n = user.length;
  const m = ref.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = 1; i <= n; i += 1) dp[i][0] = i;
  for (let j = 1; j <= m; j += 1) dp[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const sub = dp[i - 1][j - 1] + (user[i - 1].key === ref[j - 1].key ? 0 : 1);
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, sub);
    }
  }
  const ops = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      user[i - 1].key === ref[j - 1].key &&
      dp[i][j] === dp[i - 1][j - 1]
    ) {
      ops.push({ type: 'same', text: ref[j - 1].display });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      ops.push({ type: 'miss', text: ref[j - 1].display });
      ops.push({ type: 'extra', text: user[i - 1].display });
      i -= 1;
      j -= 1;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      ops.push({ type: 'extra', text: user[i - 1].display });
      i -= 1;
    } else {
      ops.push({ type: 'miss', text: ref[j - 1].display });
      j -= 1;
    }
  }
  ops.reverse();
  return ops;
}

function editDistance(user, ref) {
  const n = user.length;
  const m = ref.length;
  const row = new Uint16Array(m + 1);
  for (let j = 0; j <= m; j += 1) row[j] = j;
  for (let i = 1; i <= n; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= m; j += 1) {
      const saved = row[j];
      const sub = prev + (user[i - 1] === ref[j - 1] ? 0 : 1);
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, sub);
      prev = saved;
    }
  }
  return row[m];
}

export function closestReference(item, userText) {
  const candidates = referenceStrings(item);
  if (!candidates.length) return '';
  const user = keyTokens(userText);
  let best = candidates[0];
  let bestDist = Infinity;
  for (const candidate of candidates) {
    const dist = editDistance(user, keyTokens(candidate));
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

/** 和参考答案词级对照。大小写、标点、已登记的缩写不算差异。完全相同则返回 null。 */
export function buildWordDiff(userText, refText) {
  const user = diffTokens(userText);
  const ref = diffTokens(refText);
  if (user.map((token) => token.key).join(' ') === ref.map((token) => token.key).join(' ')) return null;
  const ops = alignWords(user, ref);
  return ops.length ? ops : null;
}

export function renderDiffHTML(diff, escapeHTML) {
  if (!diff?.length) return '';
  const esc = typeof escapeHTML === 'function' ? escapeHTML : (value) => String(value ?? '');
  const body = diff
    .map((part) => {
      const text = esc(part.text);
      if (part.type === 'miss') return `<span class="drill-diff-miss">${text}</span>`;
      if (part.type === 'extra') return `<del class="drill-diff-extra">${text}</del>`;
      return text;
    })
    .join(' ');
  return `<p class="drill-diff">参考：${body}</p>`;
}

/**
 * 相同的词占多数时，用词级对照标出改动。
 * 答得差很远时返回 false，改成「你的答案 / 参考答案」两行，避免把无关词嵌进参考句。
 * 不参与对错判断。
 */
export function shouldShowWordDiff(diff) {
  if (!Array.isArray(diff) || diff.length === 0) return false;
  const same = diff.filter((part) => part?.type === 'same').length;
  return same / diff.length >= 0.55;
}

export function renderWrongAnswerHTML({ userText, reference, diff, alsoHTML = '' } = {}, escapeHTML) {
  const esc = typeof escapeHTML === 'function' ? escapeHTML : (value) => String(value ?? '');
  if (shouldShowWordDiff(diff)) {
    return `${renderDiffHTML(diff, esc)}${alsoHTML}`;
  }
  return `<p class="drill-two-line">你的答案：<strong>${esc(userText)}</strong></p><p class="drill-two-line">参考答案：<strong>${esc(reference)}</strong>${alsoHTML}</p>`;
}

/**
 * 整句匹配（原有规则）或考点 check 都算对。拼写题只走整句匹配。
 * exact：规范化之后和某一条参考答案词序相同。
 */
export function gradeAnswer(item, userText) {
  const full = drillAnswerMatches(item, userText);
  const byCheck = !full && passesCheck(item, userText);
  const correct = Boolean(full || byCheck);
  const closest = closestReference(item, userText);
  const diff = buildWordDiff(userText, closest);
  return {
    correct,
    exact: Boolean(correct && !diff),
    full: Boolean(full),
    diff,
    closest,
  };
}

export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dateKeyFromISO(iso, fallback = new Date()) {
  if (!iso) return localDateKey(fallback);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso).slice(0, 10);
  return localDateKey(date);
}

export function daysBetween(fromKey, toKey) {
  if (!fromKey || !toKey) return null;
  const from = Date.parse(`${fromKey}T00:00:00Z`);
  const to = Date.parse(`${toKey}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.round((to - from) / 86400000);
}

function emptyStat() {
  return { attempts: 0, wrong: 0, streak: 0, lastSeen: null, lastWrong: null };
}

function applyAttempt(stat, attempt, seen) {
  stat.attempts += 1;
  if (attempt.correct) {
    stat.streak += 1;
  } else {
    stat.wrong += 1;
    stat.streak = 0;
    stat.lastWrong = seen;
  }
  stat.lastSeen = seen;
}

function drillEntryKey(entry) {
  const parts = (entry?.items || []).map(
    (item) =>
      `${item?.id || ''}:${item?.correct ? 1 : 0}:${item?.skipped ? 1 : 0}:${item?.exact ? 1 : 0}:${item?.userAnswer || ''}`
  );
  return `${entry?.at || ''}|${entry?.taskNumber ?? ''}|${parts.join(',')}`;
}

function applyDrillEntry(items, entry) {
  const seen = dateKeyFromISO(entry?.at);
  for (const item of entry?.items || []) {
    if (!item?.id || item.skipped) continue;
    const stat = items[item.id] || emptyStat();
    applyAttempt(stat, item, seen);
    items[item.id] = stat;
  }
}

export function flattenDrillLog(log) {
  const out = [];
  for (const entry of log || []) {
    for (const item of entry?.items || []) {
      out.push({
        id: item?.id,
        category: item?.category || '',
        correct: Boolean(item?.correct),
        exact: Boolean(item?.exact),
        skipped: Boolean(item?.skipped),
        at: entry?.at || null,
      });
    }
  }
  return out;
}

export function foldItemStats(attempts) {
  const items = {};
  for (const attempt of attempts || []) {
    if (!attempt?.id || attempt.skipped) continue;
    const stat = items[attempt.id] || emptyStat();
    applyAttempt(stat, attempt, dateKeyFromISO(attempt.at));
    items[attempt.id] = stat;
  }
  return items;
}

/**
 * 从 logDrill 的历史回填，并只折叠还没记过的新记录，避免重复累计。
 * stored 形状：{ items: { [id]: stat }, foldedKeys: string[] }
 */
export function syncItemStats(log, stored) {
  const valid =
    stored &&
    Array.isArray(stored.foldedKeys) &&
    stored.items &&
    typeof stored.items === 'object' &&
    !Array.isArray(stored.items);
  const items = {};
  const folded = new Set();
  if (valid) {
    for (const [id, stat] of Object.entries(stored.items)) {
      if (!stat || typeof stat !== 'object') continue;
      items[id] = {
        attempts: Number(stat.attempts) || 0,
        wrong: Number(stat.wrong) || 0,
        streak: Number(stat.streak) || 0,
        lastSeen: stat.lastSeen || null,
        lastWrong: stat.lastWrong || null,
      };
    }
    for (const key of stored.foldedKeys) folded.add(key);
  }
  let changed = !valid;
  for (const entry of Array.isArray(log) ? log : []) {
    const key = drillEntryKey(entry);
    if (folded.has(key)) continue;
    applyDrillEntry(items, entry);
    folded.add(key);
    changed = true;
  }
  const live = new Set((Array.isArray(log) ? log : []).map((entry) => drillEntryKey(entry)));
  const foldedKeys = [...folded].filter((key) => live.has(key));
  if (foldedKeys.length !== folded.size) changed = true;
  return { stats: items, stored: { items, foldedKeys }, changed };
}

export function categoryErrorRates(attempts, windowSize = CATEGORY_WINDOW) {
  const buckets = new Map();
  for (const attempt of attempts || []) {
    if (!attempt || attempt.skipped || !attempt.category) continue;
    if (!buckets.has(attempt.category)) buckets.set(attempt.category, []);
    buckets.get(attempt.category).push(attempt);
  }
  const rates = {};
  for (const [category, list] of buckets) {
    const recent = list.slice(-windowSize);
    const wrong = recent.filter((attempt) => !attempt.correct).length;
    rates[category] = {
      attempts: recent.length,
      wrong,
      rate: recent.length ? wrong / recent.length : 0,
    };
  }
  return rates;
}

/** 未做题中等权重；错后 1–2 天（以及更久没复习的）最高；连对 3 次且未满两周为 0。 */
export function itemBaseWeight(stat, today) {
  if (!stat || !stat.attempts) return NEVER_SEEN_WEIGHT;
  const seenGap = stat.lastSeen ? daysBetween(stat.lastSeen, today) : 99;
  if (stat.streak >= MASTERED_STREAK) {
    return seenGap != null && seenGap >= MASTERED_GAP_DAYS ? MASTERED_REVIEW_WEIGHT : 0;
  }
  if (stat.lastWrong && stat.streak === 0) {
    const wrongGap = daysBetween(stat.lastWrong, today);
    if (wrongGap >= 1 && wrongGap <= 2) return DUE_WINDOW_WEIGHT;
    if (wrongGap > 2) return OVERDUE_WEIGHT;
    return SAME_DAY_MISS_WEIGHT;
  }
  return LEARNING_WEIGHT;
}

export function isDue(stat, today) {
  if (!stat || !stat.lastWrong || stat.streak > 0) return false;
  const gap = daysBetween(stat.lastWrong, today);
  return gap != null && gap >= 1;
}

function weightedPick(items, weightOf, rng) {
  let total = 0;
  const weights = items.map((item) => {
    const weight = Math.max(0, Number(weightOf(item)) || 0);
    total += weight;
    return weight;
  });
  if (!(total > 0)) return null;
  let cursor = rng() * total;
  for (let i = 0; i < items.length; i += 1) {
    cursor -= weights[i];
    if (cursor < 0) return items[i];
  }
  return items[items.length - 1];
}

function shuffle(list, rng) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function bestInCategory(items, stats, today, rng) {
  const available = items.filter((item) => item?.id);
  if (!available.length) return null;
  const tierOf = (item) => {
    const stat = stats[item.id];
    if (isDue(stat, today)) return 3;
    if (stat && stat.streak === 0 && stat.lastWrong && daysBetween(stat.lastWrong, today) === 0) return 0;
    if (itemBaseWeight(stat, today) <= 0) return 1;
    return 2;
  };
  const bestTier = Math.max(...available.map(tierOf));
  const pool = available.filter((item) => tierOf(item) === bestTier);
  return weightedPick(pool, (item) => {
    const weight = itemBaseWeight(stats[item.id], today);
    return weight > 0 ? weight : 0.01;
  }, rng);
}

function formatFocusLine(queue, rates, stats, today) {
  const seen = new Set();
  const weak = [];
  for (const item of queue) {
    const category = item.category || '';
    if (!category || seen.has(category)) continue;
    seen.add(category);
    const info = rates[category];
    if (info && info.attempts > 0 && info.wrong > 0) {
      weak.push({ name: category, rate: info.rate });
    }
  }
  weak.sort((a, b) => b.rate - a.rate);
  if (weak.length) {
    const parts = weak.slice(0, 4).map((category) => `${category.name}（错误率 ${Math.round(category.rate * 100)}%）`);
    return `本次重点：${parts.join('、')}`;
  }
  if (queue.some((item) => isDue(stats[item.id], today))) return '本次重点：到期复习';
  return '本次重点：新题';
}

/**
 * 仍然 12 题。生词本拼写最多占 3 题（优先到期和还没掌握的）。
 * 近期有错的类别至少一题；错误率越高，剩余名额越多（权重 1 + 3×错误率）。
 * 错后满 1 天的题优先。连对 ≥ 3 且不满两周的题不占名额。同一题不重复。
 */
export function buildAdaptiveQueue({
  vocabItems = [],
  bank = [],
  stats = {},
  attempts = [],
  today = localDateKey(),
  target = 12,
  vocabSlots = 3,
  rng = Math.random,
} = {}) {
  const safeRng = typeof rng === 'function' ? rng : Math.random;
  const picked = [];
  const used = new Set();
  const take = (item) => {
    if (!item?.id || used.has(item.id) || picked.length >= target) return false;
    picked.push(item);
    used.add(item.id);
    return true;
  };

  const vocabPool = (vocabItems || []).filter((item) => item?.id && item.retired !== true);
  const vocabDue = vocabPool
    .filter((item) => isDue(stats[item.id], today))
    .sort((a, b) => itemBaseWeight(stats[b.id], today) - itemBaseWeight(stats[a.id], today));
  for (const item of vocabDue) {
    if (picked.length >= vocabSlots) break;
    take(item);
  }
  let vocabGuard = 0;
  while (picked.length < Math.min(vocabSlots, vocabPool.length) && vocabGuard < vocabPool.length + 2) {
    vocabGuard += 1;
    const rest = vocabPool.filter((item) => !used.has(item.id) && itemBaseWeight(stats[item.id], today) > 0);
    if (!rest.length) break;
    const item = weightedPick(rest, (candidate) => itemBaseWeight(stats[candidate.id], today), safeRng);
    if (!item) break;
    take(item);
  }

  const active = (bank || []).filter((item) => item?.id && item.retired !== true && !used.has(item.id));
  const rates = categoryErrorRates(attempts, CATEGORY_WINDOW);
  const byCat = new Map();
  for (const item of active) {
    const category = item.category || '其他';
    if (!byCat.has(category)) byCat.set(category, []);
    byCat.get(category).push(item);
  }
  const weak = [...byCat.keys()]
    .filter((category) => (rates[category]?.wrong || 0) > 0)
    .sort(
      (a, b) =>
        (rates[b].rate - rates[a].rate) ||
        (rates[b].wrong - rates[a].wrong) ||
        a.localeCompare(b)
    );
  for (const category of weak) {
    if (picked.length >= target) break;
    const pool = (byCat.get(category) || []).filter((item) => !used.has(item.id));
    take(bestInCategory(pool, stats, today, safeRng));
  }

  const due = active
    .filter((item) => !used.has(item.id) && isDue(stats[item.id], today))
    .sort((a, b) => {
      const rate = (rates[b.category]?.rate || 0) - (rates[a.category]?.rate || 0);
      if (rate) return rate;
      const gapA = daysBetween(stats[a.id]?.lastWrong, today) || 0;
      const gapB = daysBetween(stats[b.id]?.lastWrong, today) || 0;
      return gapB - gapA;
    });
  for (const item of due) {
    if (picked.length >= target) break;
    take(item);
  }

  const fillWeight = (item) => {
    const base = itemBaseWeight(stats[item.id], today);
    if (base <= 0) return 0;
    const rate = rates[item.category]?.rate || 0;
    return base * (1 + 3 * rate);
  };
  let fillGuard = 0;
  while (picked.length < target && fillGuard < target + active.length + 2) {
    fillGuard += 1;
    let rest = active.filter((item) => !used.has(item.id) && fillWeight(item) > 0);
    let weightOf = fillWeight;
    if (!rest.length) {
      rest = active.filter((item) => !used.has(item.id));
      weightOf = () => 1;
    }
    if (!rest.length) break;
    const item = weightedPick(rest, weightOf, safeRng);
    if (!item) break;
    take(item);
  }

  const queue = shuffle(picked, safeRng).slice(0, target);
  return {
    queue,
    focusLine: formatFocusLine(queue, rates, stats, today),
  };
}
