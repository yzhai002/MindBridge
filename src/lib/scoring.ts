import questions from '../content/questions.json';
import rules from '../content/rules.json';

export type DimensionId = 'mood' | 'stress' | 'sleep' | 'peer';
export type LevelId = 'calm' | 'watch' | 'reach';
export type Answers = Record<string, number>;
export type QuestionBank = typeof questions;
export type RuleBook = typeof rules;
export interface IncompleteCopy { label: string; advice: string; }

export interface DimensionScore {
  id: string;
  name: string;
  short: string;
  answered: number;
  total: number;
  score: number;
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
  answers: Answers;
  dimensions: DimensionScore[];
  triggered: DimensionId[];
  incomplete: string[];
  disclaimer: string;
}

export const DIMENSIONS = questions.dimensions;
export const SCALE = questions.meta.scale;
export const TRIGGER = rules.referral.trigger;

const levelFor = (score: number, ruleBook: RuleBook) => ruleBook.levels.find(l => score >= l.min && score <= l.max);

export function itemValue(id: string, answers: Answers, content: QuestionBank = questions): number | null {
  const scale = content.meta.scale;
  const raw = answers[id];
  if (typeof raw !== 'number' || raw < scale.min || raw > scale.max) return null;
  const item = content.dimensions.flatMap(d => d.items).find(i => i.id === id) as { id: string; reverse?: boolean } | undefined;
  return item?.reverse ? scale.max + scale.min - raw : raw;
}

export function score(answers: Answers, content: QuestionBank = questions, ruleBook: RuleBook = rules, incomplete: IncompleteCopy = { label: '—', advice: '' }): Report {
  const dimensions: DimensionScore[] = content.dimensions.map(d => {
    const values = d.items.map(i => itemValue(i.id, answers, content)).filter((v): v is number => v !== null);
    const complete = values.length === d.items.length;
    const scoreValue = values.reduce((sum, v) => sum + v, 0);
    const level = complete ? levelFor(scoreValue, ruleBook) : undefined;
    const triggered = complete && scoreValue >= ruleBook.referral.trigger;
    return {
      id: d.id, name: d.name, short: d.short,
      answered: values.length, total: d.items.length,
      score: scoreValue, complete,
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
    triggered: dimensions.filter(d => d.triggered).map(d => d.id as DimensionId),
    incomplete: dimensions.filter(d => !d.complete).map(d => d.id),
    disclaimer: ruleBook.referral.disclaimer,
  };
}

/** Rebuild display copy from stable IDs while preserving persisted scores and answers. */
export function localizeDimension(stored: DimensionScore, content: QuestionBank = questions, ruleBook: RuleBook = rules, incomplete: IncompleteCopy = { label: '—', advice: '' }): DimensionScore {
  const definition = content.dimensions.find(d => d.id === stored.id);
  const level = ruleBook.levels.find(l => l.id === stored.level);
  return {
    ...stored,
    name: definition?.name ?? stored.name,
    short: definition?.short ?? stored.short,
    levelLabel: stored.complete ? level?.label ?? stored.levelLabel : incomplete.label || stored.levelLabel,
    levelAdvice: stored.complete ? level?.advice ?? stored.levelAdvice : incomplete.advice || stored.levelAdvice,
  };
}

export const missingCount = (answers: Answers, content: QuestionBank = questions) =>
  content.dimensions.flatMap(d => d.items).filter(i => itemValue(i.id, answers, content) === null).length;

export const maxScore = DIMENSIONS[0].items.length * SCALE.max;
