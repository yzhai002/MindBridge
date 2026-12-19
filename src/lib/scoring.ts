import assessments from '../content/assessments.json';
import questions from '../content/questions.json';
import rules from '../content/rules.json';

export type DimensionId = 'mood' | 'stress' | 'sleep' | 'peer';
export type CategoryId = 'emotion-stress' | 'sleep-rhythm' | 'relationships' | 'focus-growth';
export type LevelId = 'calm' | 'watch' | 'reach';
export type Answers = Record<string, number>;
export type QuestionBank = typeof questions;
export type AssessmentBank = typeof assessments;
export type AssessmentCategory = AssessmentBank['categories'][number];
export type AssessmentDimension = AssessmentCategory['dimensions'][number];
export type RuleBook = typeof rules;
export interface IncompleteCopy { label: string; advice: string; }

export interface DimensionScore {
  id: string;
  name: string;
  short: string;
  signal?: DimensionId;
  answered: number;
  total: number;
  score: number;
  maxScore?: number;
  complete: boolean;
  level: LevelId | null;
  levelLabel: string;
  levelAdvice: string;
  tone: 'ok' | 'warn' | 'alert' | 'none';
  triggered: boolean;
}

export interface Report {
  id: string;
  date: string;
  categoryId?: string;
  categoryTitle?: string;
  answers: Answers;
  dimensions: DimensionScore[];
  triggered: string[];
  incomplete: string[];
  disclaimer: string;
}

export const DIMENSIONS = questions.dimensions;
export const SCALE = assessments.meta.scale;
export const TRIGGER = rules.referral.trigger;
export const maxScore = DIMENSIONS[0].items.length * SCALE.max;

export function dimensionMax(d: Pick<DimensionScore, 'total' | 'maxScore'>, scaleMax = SCALE.max): number {
  return d.maxScore ?? d.total * scaleMax;
}

export function dimensionTrigger(totalItems: number, scaleMax = SCALE.max): number {
  // 80% of max score (mean >= 4.0 on 1..5 scale): 20/25 for 5 items, 40/50 for 10 items
  return Math.round(totalItems * scaleMax * 0.8);
}

function levelByMean(scoreValue: number, itemCount: number, ruleBook: RuleBook) {
  const mean = itemCount > 0 ? scoreValue / itemCount : 0;
  const id: LevelId = mean >= 4 ? 'reach' : mean >= 3 ? 'watch' : 'calm';
  return ruleBook.levels.find(l => l.id === id);
}

export function getCategory(categoryId: string | undefined, bank: AssessmentBank = assessments): AssessmentCategory {
  return bank.categories.find(c => c.id === categoryId) ?? bank.categories[0];
}

export function categoryItemValue(
  id: string,
  answers: Answers,
  category: AssessmentCategory,
  scale = assessments.meta.scale,
): number | null {
  const raw = answers[id];
  if (typeof raw !== 'number' || raw < scale.min || raw > scale.max) return null;
  const item = category.dimensions.flatMap(d => d.items).find(i => i.id === id) as { id: string; reverse?: boolean } | undefined;
  return item?.reverse ? scale.max + scale.min - raw : raw;
}

export function categoryMissingCount(
  answers: Answers,
  category: AssessmentCategory,
  scale = assessments.meta.scale,
): number {
  return category.dimensions
    .flatMap(d => d.items)
    .filter(i => categoryItemValue(i.id, answers, category, scale) === null).length;
}

export function scoreCategory(
  category: AssessmentCategory,
  answers: Answers,
  bank: AssessmentBank = assessments,
  ruleBook: RuleBook = rules,
  incomplete: IncompleteCopy = { label: '—', advice: '' },
): Report {
  const scale = bank.meta.scale;
  const dimensions: DimensionScore[] = category.dimensions.map(d => {
    const values = d.items
      .map(i => categoryItemValue(i.id, answers, category, scale))
      .filter((v): v is number => v !== null);
    const complete = values.length === d.items.length;
    const scoreValue = values.reduce((sum, v) => sum + v, 0);
    const dimMax = d.items.length * scale.max;
    const trigger = dimensionTrigger(d.items.length, scale.max);
    const level = complete ? levelByMean(scoreValue, d.items.length, ruleBook) : undefined;
    const triggered = complete && scoreValue >= trigger;
    return {
      id: d.id,
      name: d.name,
      short: d.short,
      signal: d.signal as DimensionId,
      answered: values.length,
      total: d.items.length,
      score: scoreValue,
      maxScore: dimMax,
      complete,
      level: (level?.id as LevelId) ?? null,
      levelLabel: level?.label ?? incomplete.label,
      levelAdvice: level?.advice ?? incomplete.advice,
      tone: (level?.tone ?? 'none') as DimensionScore['tone'],
      triggered,
    };
  });

  return {
    id: crypto.randomUUID(),
    date: new Date().toISOString(),
    categoryId: category.id,
    categoryTitle: category.title,
    answers,
    dimensions,
    triggered: dimensions.filter(d => d.triggered).map(d => d.id),
    incomplete: dimensions.filter(d => !d.complete).map(d => d.id),
    disclaimer: ruleBook.referral.disclaimer,
  };
}

/** Legacy 20-item scoring helper kept for compatibility */
export function itemValue(id: string, answers: Answers, content: QuestionBank = questions): number | null {
  const scale = content.meta.scale;
  const raw = answers[id];
  if (typeof raw !== 'number' || raw < scale.min || raw > scale.max) return null;
  const item = content.dimensions.flatMap(d => d.items).find(i => i.id === id) as { id: string; reverse?: boolean } | undefined;
  return item?.reverse ? scale.max + scale.min - raw : raw;
}

export function missingCount(answers: Answers, content: QuestionBank = questions) {
  return content.dimensions.flatMap(d => d.items).filter(i => itemValue(i.id, answers, content) === null).length;
}

export function score(answers: Answers, content: QuestionBank = questions, ruleBook: RuleBook = rules, incomplete: IncompleteCopy = { label: '—', advice: '' }): Report {
  const dimensions: DimensionScore[] = content.dimensions.map(d => {
    const values = d.items.map(i => itemValue(i.id, answers, content)).filter((v): v is number => v !== null);
    const complete = values.length === d.items.length;
    const scoreValue = values.reduce((sum, v) => sum + v, 0);
    const dimMax = d.items.length * content.meta.scale.max;
    const level = complete ? levelByMean(scoreValue, d.items.length, ruleBook) : undefined;
    const triggered = complete && scoreValue >= dimensionTrigger(d.items.length, content.meta.scale.max);
    return {
      id: d.id,
      name: d.name,
      short: d.short,
      signal: d.id as DimensionId,
      answered: values.length,
      total: d.items.length,
      score: scoreValue,
      maxScore: dimMax,
      complete,
      level: (level?.id as LevelId) ?? null,
      levelLabel: level?.label ?? incomplete.label,
      levelAdvice: level?.advice ?? incomplete.advice,
      tone: (level?.tone ?? 'none') as DimensionScore['tone'],
      triggered,
    };
  });
  return {
    id: crypto.randomUUID(),
    date: new Date().toISOString(),
    answers,
    dimensions,
    triggered: dimensions.filter(d => d.triggered).map(d => d.id),
    incomplete: dimensions.filter(d => !d.complete).map(d => d.id),
    disclaimer: ruleBook.referral.disclaimer,
  };
}

/** Rebuild display copy from stable IDs across both new 50-item categories and legacy 20-item reports. */
export function localizeDimension(
  stored: DimensionScore,
  bank: AssessmentBank,
  legacyQuestions: QuestionBank,
  ruleBook: RuleBook = rules,
  incomplete: IncompleteCopy = { label: '—', advice: '' },
): DimensionScore & { question?: string } {
  const allNewDims = bank.categories.flatMap(c => c.dimensions);
  const newDef = allNewDims.find(d => d.id === stored.id);
  const oldDef = legacyQuestions.dimensions.find(d => d.id === stored.id);
  const level = ruleBook.levels.find(l => l.id === stored.level);
  const total = stored.total || newDef?.items.length || oldDef?.items.length || 5;
  return {
    ...stored,
    name: newDef?.name ?? oldDef?.name ?? stored.name,
    short: newDef?.short ?? oldDef?.short ?? stored.short,
    signal: (newDef?.signal as DimensionId | undefined) ?? stored.signal ?? (oldDef?.id as DimensionId | undefined),
    total,
    maxScore: stored.maxScore ?? total * bank.meta.scale.max,
    question: newDef?.question ?? oldDef?.question,
    levelLabel: stored.complete ? level?.label ?? stored.levelLabel : incomplete.label || stored.levelLabel,
    levelAdvice: stored.complete ? level?.advice ?? stored.levelAdvice : incomplete.advice || stored.levelAdvice,
  };
}
