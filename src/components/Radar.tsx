import type { ComponentProps } from 'react';
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, Tooltip } from 'recharts';
import { maxScore, SCALE } from '../lib/scoring';

export interface RadarDatum { short: string; score: number | null; complete: boolean; }

const min = SCALE.min * 5;

export function DimensionRadar({ data, height = 300, name = '困扰程度' }: { data: RadarDatum[]; height?: number; name?: string }) {
  const rows = data.map(d => ({ ...d, score: d.score ?? min, 完整: d.complete }));
  /** recharts 的 formatter 类型是逆变的，这里用局部窄类型再适配回组件签名。 */
  const format = (value: number, _n: string, item: { payload?: { 完整?: boolean; short?: string } }): [string, string] => [
    item?.payload?.完整 ? `${value} / ${maxScore}` : '未答完，分数不可用',
    item?.payload?.short ?? name,
  ];
  return (
    <div className="mb-radar" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={rows} outerRadius="72%">
          <PolarGrid stroke="var(--site-border)" />
          <PolarAngleAxis dataKey="short" tick={{ fill: 'var(--site-fg)', fontSize: 13, fontFamily: 'var(--site-font)' }} />
          <PolarRadiusAxis domain={[min, maxScore]} tickCount={5} angle={90} tick={{ fill: 'var(--site-muted)', fontSize: 10 }} axisLine={false} />
          <Radar name={name} dataKey="score" stroke="var(--site-accent)" fill="var(--site-accent)" fillOpacity={0.22} strokeWidth={1.5} isAnimationActive={false} />
          <Tooltip
            formatter={format as unknown as ComponentProps<typeof Tooltip>['formatter']}
            contentStyle={{ background: 'var(--site-bg)', border: '1px solid var(--site-border)', borderRadius: 'var(--site-radius)', fontFamily: 'var(--site-font)', fontSize: 13 }} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}
