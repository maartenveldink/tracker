import { useMemo, useState } from 'react';
import { Bar, BarChart, Cell, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { useCompletedWorkoutsQuery } from '../hooks/useProgress';
import { MONTH_NAMES, monthlyWeekAverages, periodAverage, yAxisScale, type MonthlyWeekAverage } from '../lib/calendarMonth';
import { ChartFrame, axisTick, tooltipStyles, useChartColors } from './chartTheme';

const PERIODS = [
  { months: 3, label: '3 mnd' },
  { months: 6, label: '6 mnd' },
  { months: 12, label: '12 mnd' },
] as const;

const fmt = (n: number) => n.toLocaleString('nl-NL', { maximumFractionDigits: 1 });

/** "november: gemiddeld 2,3 trainingen per week (3 maanden)", "t/m vandaag" for the running month. */
export function barLabel(row: MonthlyWeekAverage, months: number): string {
  const name = `${MONTH_NAMES[row.month]}${row.partial ? ' (t/m vandaag)' : ''}`;
  return `${name}: gemiddeld ${fmt(row.average)} ${row.average === 1 ? 'training' : 'trainingen'} per week (${months} maanden)`;
}

/** Bar chart: average trainings per week, per month, over the last 3 / 6 / 12 months. */
export function WeeklyAverageChart() {
  const colors = useChartColors();
  const workouts = useCompletedWorkoutsQuery();
  const [months, setMonths] = useState<number>(6);

  const rows = useMemo(() => monthlyWeekAverages(workouts ?? [], months, new Date()), [workouts, months]);
  const overall = useMemo(() => periodAverage(rows), [rows]);
  const yAxis = useMemo(() => yAxisScale(rows.map(r => r.average)), [rows]);

  if (workouts === undefined) return null;
  if (workouts.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-muted-foreground text-small">
        Nog geen gelogde trainingen om het weekgemiddelde te tonen.
      </div>
    );
  }

  const data = rows.map(r => ({
    key: `${r.year}-${r.month}`,
    label: r.label,
    average: r.average,
    partial: r.partial,
    tooltip: `${MONTH_NAMES[r.month]}${r.partial ? ' (t/m vandaag)' : ''}`,
  }));

  return (
    <div className="px-4 py-3 space-y-3" data-testid="weekly-average-chart">
      <div className="flex gap-2" role="group" aria-label="Periode weekgemiddelde">
        {PERIODS.map(p => (
          <Chip key={p.months} selected={months === p.months} onClick={() => setMonths(p.months)}>
            {p.label}
          </Chip>
        ))}
      </div>
      <Card>
        <CardContent className="p-3">
          <p className="text-caption text-muted mb-2">
            Trainingen per week{overall !== null ? ` · gem. ${fmt(overall)}× per week` : ''}
          </p>
          <ChartFrame label={`Staafgrafiek: gemiddeld aantal trainingen per week, per maand, afgelopen ${months} maanden`}>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.line} />
                <XAxis
                  dataKey="label"
                  tick={axisTick(colors)}
                  tickLine={false}
                  axisLine={false}
                  interval={months > 6 ? 1 : 0}
                />
                <YAxis tick={axisTick(colors)} tickLine={false} axisLine={false} width={32}
                  allowDecimals
                  domain={[0, yAxis.max]}
                  ticks={yAxis.ticks}
                  tickFormatter={fmt}
                />
                <Tooltip
                  {...tooltipStyles(colors)}
                  isAnimationActive={false}
                  cursor={false}
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.tooltip ?? ''}
                  formatter={value => [`${fmt(Number(value))}× per week`, 'Gemiddeld']}
                />
                {overall !== null && (
                  <ReferenceLine y={overall} stroke={colors.muted} strokeDasharray="4 4" />
                )}
                <Bar dataKey="average" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                  {data.map(d => (
                    <Cell
                      key={d.key}
                      fill={colors.accent}
                      fillOpacity={d.partial ? 0.45 : 1}
                      stroke={d.partial ? colors.accent : undefined}
                      strokeDasharray={d.partial ? '3 3' : undefined}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
          <p className="text-caption text-muted mt-1">Gestippelde balk = lopende maand, t/m vandaag.</p>
          <ul className="sr-only" data-testid="weekly-average-summary">
            {rows.map(r => (
              <li key={`${r.year}-${r.month}`}>{barLabel(r, months)}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
