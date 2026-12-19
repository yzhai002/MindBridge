import type { DimensionId, Report } from './scoring';

export type ResourcePlatform = 'facebook' | 'website';
export type CoverTone = 'teal' | 'blue' | 'indigo' | 'amber' | 'rose' | 'sage' | 'violet' | 'sky';

export interface ResourceTag {
  id: string;
  name: string;
  dimensions: DimensionId[];
}

export interface ResourceEntry {
  id: string;
  platform: ResourcePlatform;
  name: string;
  handle: string;
  url: string;
  subtitle: string;
  bio: string;
  badge: string;
  tags: string[];
  weights: Record<DimensionId, number>;
  cover: CoverTone;
  monogram: string;
}

export interface ResourceDirectory {
  notice: string;
  tags: ResourceTag[];
  matching: {
    rule: string;
    explain: string;
    minEvidence: string;
  };
  entries: ResourceEntry[];
}

export interface DimensionSignal {
  id: DimensionId;
  score: number;
  weight: number;
  triggered: boolean;
}

export interface RankedResource {
  entry: ResourceEntry;
  score: number;
  matchPercent: number | null;
  tagHits: string[];
  topDims: DimensionId[];
  mode: 'both' | 'report' | 'tags' | 'default';
}

export interface RecommendationResult {
  hasProfile: boolean;
  topSignals: DimensionSignal[];
  items: RankedResource[];
  dismissedCount: number;
}

const ALL_DIMS: DimensionId[] = ['mood', 'stress', 'sleep', 'peer'];

/**
 * Derive a normalized 4-dimension need profile from the user's latest assessment,
 * incorporating both dimension totals (5-25) and fine-grained high-item signals.
 */
export function buildUserProfile(report: Report | undefined): {
  hasProfile: boolean;
  weights: Record<DimensionId, number>;
  itemTagBoosts: Record<string, number>;
  topSignals: DimensionSignal[];
} {
  const weights: Record<DimensionId, number> = { mood: 0, stress: 0, sleep: 0, peer: 0 };
  const itemTagBoosts: Record<string, number> = {};

  if (!report) {
    return { hasProfile: false, weights, itemTagBoosts, topSignals: [] };
  }

  const completed = report.dimensions.filter(d => d.complete);
  if (completed.length === 0) {
    return { hasProfile: false, weights, itemTagBoosts, topSignals: [] };
  }

  // Group normalized intensity (0..1) into the 4 core signals (mood, stress, sleep, peer)
  // Works seamlessly for BOTH new 50-question categories (10 items/dim) and legacy 20-question reports (5 items/dim)
  const buckets: Record<DimensionId, { normSum: number; count: number; triggered: boolean; raw25Sum: number }> = {
    mood: { normSum: 0, count: 0, triggered: false, raw25Sum: 0 },
    stress: { normSum: 0, count: 0, triggered: false, raw25Sum: 0 },
    sleep: { normSum: 0, count: 0, triggered: false, raw25Sum: 0 },
    peer: { normSum: 0, count: 0, triggered: false, raw25Sum: 0 },
  };

  for (const dim of completed) {
    const sig = (dim.signal ?? (ALL_DIMS.includes(dim.id as DimensionId) ? dim.id : undefined)) as DimensionId | undefined;
    if (!sig || !buckets[sig]) continue;
    const minVal = dim.total;
    const maxVal = dim.maxScore ?? dim.total * 5;
    const span = Math.max(1, maxVal - minVal);
    const norm = Math.max(0.08, Math.min(1, (dim.score - minVal) / span));
    const equivalent25 = Math.round(5 + norm * 20);
    buckets[sig].normSum += norm;
    buckets[sig].raw25Sum += equivalent25;
    buckets[sig].count += 1;
    if (dim.triggered) buckets[sig].triggered = true;
  }

  const signals: DimensionSignal[] = [];

  for (const id of ALL_DIMS) {
    const b = buckets[id];
    if (b.count === 0) continue;
    const avgNorm = b.normSum / b.count;
    const avgScore25 = Math.round(b.raw25Sum / b.count);
    const boosted = b.triggered ? Math.min(1.35, avgNorm * 1.35) : avgNorm;
    weights[id] = boosted;
    signals.push({ id, score: avgScore25, weight: boosted, triggered: b.triggered });
  }

  // Fine-grained answer-level boosts from high-intensity items (>= 4) across legacy & 4-category banks
  const answers = report.answers ?? {};
  if ((answers['stress-2'] ?? 0) >= 4 || (answers['re-fa-06'] ?? 0) >= 4 || (answers['re-fa-02'] ?? 0) >= 4) {
    itemTagBoosts.family = (itemTagBoosts.family ?? 0) + 0.14;
  }
  if ((answers['mood-4'] ?? 0) >= 4 || (answers['em-anx-01'] ?? 0) >= 4 || (answers['em-anx-02'] ?? 0) >= 4) {
    itemTagBoosts.anxiety = (itemTagBoosts.anxiety ?? 0) + 0.14;
  }
  if ((answers['mood-5'] ?? 0) >= 4 || (answers['em-wor-01'] ?? 0) >= 4 || (answers['fg-pe-01'] ?? 0) >= 4) {
    itemTagBoosts.identity = (itemTagBoosts.identity ?? 0) + 0.14;
  }
  if ((answers['peer-1'] ?? 0) >= 4 || (answers['re-lo-01'] ?? 0) >= 4 || (answers['re-so-01'] ?? 0) >= 4) {
    itemTagBoosts.peer = (itemTagBoosts.peer ?? 0) + 0.14;
  }
  if ((answers['sleep-1'] ?? 0) >= 4 || (answers['sl-on-01'] ?? 0) >= 4 || (answers['sl-ma-01'] ?? 0) >= 4) {
    itemTagBoosts.sleep = (itemTagBoosts.sleep ?? 0) + 0.14;
  }
  if ((answers['fg-pr-01'] ?? 0) >= 4 || (answers['em-load-01'] ?? 0) >= 4) {
    itemTagBoosts.study = (itemTagBoosts.study ?? 0) + 0.14;
  }

  signals.sort((a, b) => b.score - a.score);
  const notable = signals.filter(s => s.score >= 10);
  return {
    hasProfile: signals.length > 0,
    weights,
    itemTagBoosts,
    topSignals: (notable.length > 0 ? notable : signals).slice(0, 2),
  };
}

/**
 * Adaptive recommendation engine combining:
 * 1) Assessment profile vector affinity (when the user completed "Notice Yourself")
 * 2) Explicit topic tag filters selected on the page
 * 3) Implicit negative feedback from dismissed cards (gently down-weights heavily dismissed tags)
 */
export function recommendResources(
  entries: ResourceEntry[],
  options: {
    report?: Report;
    selectedTags: string[];
    dismissedIds: string[];
    platform: 'all' | ResourcePlatform;
  },
): RecommendationResult {
  const { report, selectedTags, dismissedIds, platform } = options;
  const dismissedSet = new Set(dismissedIds);
  const profile = buildUserProfile(report);

  // Soft negative feedback: count tags appearing in dismissed items
  const dismissedTagCounts: Record<string, number> = {};
  for (const entry of entries) {
    if (!dismissedSet.has(entry.id)) continue;
    for (const tag of entry.tags) {
      dismissedTagCounts[tag] = (dismissedTagCounts[tag] ?? 0) + 1;
    }
  }

  const totalProfileWeight = ALL_DIMS.reduce((sum, dim) => sum + profile.weights[dim], 0);
  const visible = entries.filter(
    entry => !dismissedSet.has(entry.id) && (platform === 'all' || entry.platform === platform),
  );

  const ranked: RankedResource[] = visible.map((entry, originalIndex) => {
    const tagHits = entry.tags.filter(t => selectedTags.includes(t));

    // Profile affinity (0..1)
    let profileAffinity = 0;
    const dimContributions: { dim: DimensionId; val: number }[] = [];

    if (profile.hasProfile && totalProfileWeight > 0) {
      let weightedDot = 0;
      for (const dim of ALL_DIMS) {
        const contrib = profile.weights[dim] * (entry.weights[dim] ?? 0);
        weightedDot += contrib;
        if (profile.weights[dim] > 0.25 && (entry.weights[dim] ?? 0) >= 0.6) {
          dimContributions.push({ dim, val: contrib });
        }
      }
      profileAffinity = Math.min(1, weightedDot / totalProfileWeight);
      // Apply subtle answer-level boost
      for (const tag of entry.tags) {
        if (profile.itemTagBoosts[tag]) {
          profileAffinity = Math.min(1, profileAffinity + profile.itemTagBoosts[tag] * 0.55);
        }
      }
    }

    dimContributions.sort((a, b) => b.val - a.val);
    const topDims = dimContributions.slice(0, 2).map(d => d.dim);

    // Explicit tag intent score (0..1)
    const tagScore = selectedTags.length > 0 ? tagHits.length / selectedTags.length : 0;

    // Gentle negative feedback penalty (max -0.14) if user dismissed multiple similar cards
    const negHits = entry.tags.reduce((sum, tag) => sum + (dismissedTagCounts[tag] ?? 0), 0);
    const penalty = Math.min(0.14, negHits * 0.035);

    let composite = 0;
    let matchPercent: number | null = null;
    let mode: RankedResource['mode'] = 'default';

    if (profile.hasProfile && selectedTags.length > 0) {
      composite = tagScore * 0.58 + profileAffinity * 0.42 - penalty;
      matchPercent = Math.max(58, Math.min(99, Math.round(52 + composite * 47)));
      mode = tagHits.length > 0 ? 'both' : 'report';
    } else if (profile.hasProfile) {
      composite = profileAffinity - penalty;
      matchPercent = Math.max(60, Math.min(99, Math.round(54 + composite * 45)));
      mode = 'report';
    } else if (selectedTags.length > 0) {
      composite = tagScore - penalty;
      matchPercent = tagHits.length > 0 ? Math.max(68, Math.min(98, Math.round(62 + tagScore * 36))) : null;
      mode = tagHits.length > 0 ? 'tags' : 'default';
    } else {
      // Default curated order, lightly adjusted by negative feedback
      composite = 1 - originalIndex * 0.02 - penalty;
      matchPercent = null;
      mode = 'default';
    }

    return {
      entry,
      score: composite,
      matchPercent,
      tagHits,
      topDims,
      mode,
    };
  });

  // When manual tags are selected without an assessment, keep matched items ahead of non-matched
  ranked.sort((a, b) => {
    if (selectedTags.length > 0) {
      const hitDiff = (b.tagHits.length > 0 ? 1 : 0) - (a.tagHits.length > 0 ? 1 : 0);
      if (hitDiff !== 0) return hitDiff;
    }
    return b.score - a.score;
  });

  return {
    hasProfile: profile.hasProfile,
    topSignals: profile.topSignals,
    items: ranked,
    dismissedCount: entries.filter(e => dismissedSet.has(e.id)).length,
  };
}
