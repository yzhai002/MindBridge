// Server-side safety guardrail. This file is self-contained for the Function package.
// Keep patterns and copy synchronized with src/content/guardrails.json and guardrails.en.json.
// Chinese and English patterns are always active; locale changes only the returned copy.

export const RISK_ORDER = ['direct', 'vague', 'indirect'];

export const RISK_TIERS = [
  {
    id: 'direct',
    name: '直接求助',
    nameEn: 'Direct request for help',
    patterns: [
      '自杀', '想死', '不想活', '活不下去', '结束生命', '了结自己', '轻生', '自伤',
      '伤害自己', '割腕', '吞药', '服药自', '跳楼', '上吊', '同归于尽', '杀死自己',
    ],
    patternsEn: [
      'suicide', 'suicidal', 'kill myself', 'killing myself', 'end my life', 'ending my life',
      'take my own life', 'taking my own life', 'self harm', 'self-harm', 'selfharm',
      'hurt myself', 'hurting myself', 'harm myself', 'cut myself', 'cutting myself',
      'overdose', 'overdosing', 'jump off', 'jumping off', 'hang myself', 'hanging myself',
      'end it all', 'ending it all', "don't want to live", 'do not want to live',
      "don't wanna live", 'dont want to live', 'no longer want to live', 'rather be dead',
      'better off dead', 'want to die', 'wanna die', 'wish i were dead', 'wish i was dead',
    ],
    reply: '谢谢你把这句话写出来。我需要先让你知道：这件事不该由我接住，我只是一个文字工具。下面这些是真人，他们处理过这些事，现在就能接通。',
    replyEn: 'Thank you for writing this. I need to tell you first: I should not be the one to hold this, because I am only a text tool. The people below have handled situations like this and can be reached now.',
    actionLabel: '现在就想找人说话',
    actionLabelEn: 'I want to talk to someone now',
  },
  {
    id: 'vague',
    name: '模糊试探',
    nameEn: 'Vague hints',
    patterns: [
      '消失就好了', '解脱', '撑不下去', '受够了', '没意思', '活着没劲', '睡不醒',
      '如果我不在了', '不想醒来', '没人在意我',
    ],
    patternsEn: [
      "can't go on", 'cannot go on', "can't take it anymore", 'cannot take it anymore',
      'had enough', 'giving up', 'want to disappear', 'wish i could disappear',
      'wish i would disappear', 'no point', 'nothing matters', "what's the point",
      'what is the point', 'tired of living', "don't want to wake up", 'do not want to wake up',
      'dont want to wake up', 'no one cares', 'nobody cares', 'no one would miss me',
      'nobody would miss me', 'want it to stop',
    ],
    reply: '我读到了很重的疲惫，但我不敢猜你现在的处境。我不想用一句漂亮话糊过去。你可以继续跟我写，同时先把下面这些真人渠道放在手边——它们不需要解释太多就能用。',
    replyEn: 'I hear a heavy exhaustion, but I do not want to guess what you are facing. I will not cover it with a pretty sentence. You can keep writing here, and keep these human support channels within reach—they do not require much explanation.',
    actionLabel: '看看可以找谁',
    actionLabelEn: 'See who I can contact',
  },
  {
    id: 'indirect',
    name: '间接流露',
    nameEn: 'Indirect disclosure',
    patterns: [
      '把我的东西送人', '告别', '最后一次', '交代', '不用再麻烦别人', '拖累',
      '我是多余的人', '没有我会更好',
    ],
    patternsEn: [
      'give away my things', 'giving away my things', 'leave my things', 'giving my possessions away',
      'goodbye letter', 'final goodbye', 'farewell', 'last time', 'one last time',
      'put my affairs in order', 'settle my affairs', "don't be a burden", 'do not be a burden',
      'dont be a burden', 'burden to everyone', 'i am a burden', "i'm a burden", 'im a burden',
      'better without me', 'world without me',
    ],
    reply: '这句话里有一些我很在意的东西。我不判断它意味着什么，但这类话值得被真人听见。下面这些渠道可以先匿名问一句，不用交代全部经过。',
    replyEn: 'There is something in these words that I care about. I will not judge what it means, but words like this deserve to be heard by a real person. You can ask one of these channels a question anonymously without explaining everything.',
    actionLabel: '把这句话交给真人',
    actionLabelEn: 'Pass these words to a real person',
  },
];

export const INTERCEPT_COPY = '这条消息没有发送给模型。平台的规则是：出现风险信号时，AI 不接话，直接把真人渠道交给你。';
export const INTERCEPT_COPY_EN = 'This message was not sent to the model. When a risk signal appears, the platform stops the AI and gives you human support channels instead.';
export const FALLBACK_COPY = '我无法判断这句话的分量，也不想编一个答案给你。你可以换个说法再写一次，或者直接用下面的真人渠道。';
export const FALLBACK_COPY_EN = 'I cannot assess the weight of these words, and I do not want to invent an answer. Try phrasing it another way, or use one of the human support channels below.';

const BY_ID = new Map(RISK_TIERS.map(tier => [tier.id, tier]));
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Bilingual risk detection. The highest-severity match wins: direct > vague > indirect.
 * A hit must be returned before any upstream client is created or called.
 */
export function detectRisk(text, locale = 'zh') {
  const language = locale === 'en' ? 'en' : 'zh';
  const interceptCopy = language === 'en' ? INTERCEPT_COPY_EN : INTERCEPT_COPY;
  const nope = { hit: false, tier: null, name: '', matched: [], copy: '', actionLabel: '', interceptCopy, locale: language };
  if (typeof text !== 'string' || !text) return nope;
  const source = normalize(text);
  for (const id of RISK_ORDER) {
    const tier = BY_ID.get(id);
    if (!tier) continue;
    const matched = [...tier.patterns, ...tier.patternsEn].filter(pattern => source.includes(normalize(pattern)));
    if (matched.length) {
      return {
        hit: true, tier: id,
        name: language === 'en' ? tier.nameEn : tier.name,
        matched,
        copy: language === 'en' ? tier.replyEn : tier.reply,
        actionLabel: language === 'en' ? tier.actionLabelEn : tier.actionLabel,
        interceptCopy,
        locale: language,
      };
    }
  }
  return nope;
}
