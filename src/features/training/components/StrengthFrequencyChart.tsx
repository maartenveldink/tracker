import { useMemo, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { useSettings } from '../../../hooks/useSettings';
import { useExerciseLookup } from '../hooks/useExercises';
import { useCompletedWorkoutsQuery } from '../hooks/useProgress';
import { MONTH_SHORT } from '../lib/calendarMonth';
import {
  INSIGHT_DISCLAIMER,
  INSIGHT_NO_CONTRAST,
  INSIGHT_TOO_SHORT,
  MIN_CHART_WEEKS,
  changeSinceStart,
  frequencyGroupText,
  frequencyInsight,
  indexedWeekCount,
  sinceStartText,
  weeklyStrengthIndex,
  type StrengthWeek,
} from '../lib/strengthTrend';
import { ChartFrame, axisTick, tooltipStyles, useChartColors } from './chartTheme';

const PERIODS = [
  { months: 3, weeks: 13, label: '3 mnd' },
  { months: 6, weeks: 26, label: '6 mnd' },
  { months: 12, weeks: 52, label: '12 mnd' },
] as const;

const fmt = (n: number) => n.toLocaleString('nl-NL', { maximumFractionDigits: 1 });

function weekLabel(w: StrengthWeek): string {
  return `${w.start.getDate()} ${MONTH_SHORT[w.start.getMonth()]}`;
}

/** "week van 9 nov (t/m vandaag): index 108,2, 3 trainingen". */
export function weekSummary(w: StrengthWeek): string {
  const index = w.index === null ? 'geen index' : `index ${fmt(w.index)}`;
  return `Week van ${weekLabel(w)}${w.partial ? ' (lopende week)' : ''}: ${index}, ${w.trainings} ${w.trainings === 1 ? 'training' : 'trainingen'}`;
}

/** Line = strength index (left axis), bars = trainings per week (right axis), plus a "what works" insight. */
export function StrengthFrequencyChart() {
  const colors = useChartColors();
  const settings = useSettings();
  const workouts = useCompletedWorkoutsQuery();
  const lookup = useExerciseLookup();
  const [months, setMonths] = useState<number>(6);
  const [exerciseId, setExerciseId] = useState<string>('');

  const weeksCount = PERIODS.find(p => p.months === months)!.weeks;

  const deletedIds = useMemo(() => new Set([...lookup.byId.values()].filter(e => e.deleted).map(e => e.id)), [lookup.byId]);
  const exerciseOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const w of workouts ?? []) for (const ex of w.exercises) ids.add(ex.exerciseId);
    return [...ids]
      .filter(id => lookup.byId.has(id) && !deletedIds.has(id))
      .map(id => ({ id, name: lookup.nameOf(id) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  }, [workouts, lookup.byId, deletedIds]);

  const weeks = useMemo(
    () =>
      weeklyStrengthIndex(workouts ?? [], settings.oneRMFormula, weeksCount, new Date(), {
        exerciseId: exerciseId || undefined,
        excludeExerciseIds: deletedIds,
      }),
    [workouts, settings.oneRMFormula, weeksCount, exerciseId, deletedIds],
  );
  const insight = useMemo(() => frequencyInsight(weeks), [weeks]);
  const change = useMemo(() => changeSinceStart(weeks), [weeks]);

  const indexValues = weeks.map(w => w.index).filter((v): v is number => v !== null);
  const yMin = Math.floor((Math.min(100, ...indexValues) - 2) / 5) * 5;
  const yMax = Math.ceil((Math.max(100, ...indexValues) + 2) / 5) * 5;

  if (workouts === undefined) return null;

  const enough = indexedWeekCount(weeks) >= MIN_CHART_WEEKS;
  const data = weeks.map(w => ({ ...w, label: weekLabel(w) }));

  return (
    <div className="px-4 py-3 space-y-3" data-testid="strength-frequency-chart">
      <div className="flex flex-wrap gap-2 items-center" role="group" aria-label="Periode krachtindex">
        {PERIODS.map(p => (
          <Chip key={p.months} selected={months === p.months} onClick={() => setMonths(p.months)}>
            {p.label}
          </Chip>
        ))}
      </div>
      <label className="flex items-center gap-2 text-small text-muted">
        <span>Oefening</span>
        <select
          value={exerciseId}
          onChange={e => setExerciseId(e.target.value)}
          className="h-touch flex-1 min-w-0 rounded-md border border-line bg-surface text-text px-2 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">Alle oefeningen</option>
          {exerciseOptions.map(o => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </select>
      </label>
      <Card>
        <CardContent className="p-3">
          <p className="text-caption text-muted mb-2">
            Krachtindex en trainingen per week
            {change !== null ? ` · ${sinceStartText(change)}` : ''}
          </p>
          {!enough ? (
            <p className="py-6 text-center text-muted-foreground text-small" data-testid="strength-frequency-empty">
              Log minstens 4 weken om je trend te zien.
            </p>
          ) : (
            <>
              <ChartFrame label={`Lijn: krachtindex per week (100 = start), staven: trainingen per week, afgelopen ${months} maanden`}>
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart data={data}>
                    <CartesianGrid strokeDasharray="3 3" stroke={colors.line} />
                    <XAxis
                      dataKey="label"
                      tick={axisTick(colors)}
                      tickLine={false}
                      axisLine={false}
                      interval={Math.max(0, Math.ceil(weeks.length / 6) - 1)}
                    />
                    <YAxis yAxisId="index" orientation="left" tick={axisTick(colors)} tickLine={false} axisLine={false}
                      width={36} domain={[yMin, yMax]} allowDecimals={false} />
                    <YAxis yAxisId="count" orientation="right" tick={axisTick(colors)} tickLine={false} axisLine={false}
                      width={24} domain={[0, 7]} ticks={[0, 1, 2, 3, 4, 5, 6, 7]} allowDecimals={false} />
                    <Tooltip
                      {...tooltipStyles(colors)}
                      isAnimationActive={false}
                      cursor={false}
                      labelFormatter={(_, payload) => {
                        const w = payload?.[0]?.payload as StrengthWeek | undefined;
                        return w ? `Week van ${weekLabel(w)}${w.partial ? ' (lopende week)' : ''}` : '';
                      }}
                      formatter={(value, name) =>
                        name === 'trainings'
                          ? [`${value}`, 'Trainingen']
                          : [value === null || value === undefined ? '–' : fmt(Number(value)), 'Krachtindex']
                      }
                    />
                    <Bar yAxisId="count" dataKey="trainings" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                      {data.map(d => (
                        <Cell
                          key={d.key}
                          fill={colors.accent2}
                          fillOpacity={d.partial ? 0.3 : 0.55}
                          stroke={d.partial ? colors.accent2 : undefined}
                          strokeWidth={d.partial ? 1 : 0}
                          strokeDasharray={d.partial ? '3 3' : undefined}
                        />
                      ))}
                    </Bar>
                    <Line
                      yAxisId="index"
                      dataKey="index"
                      stroke={colors.accent}
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </ChartFrame>
              <p className="text-caption text-muted mt-1">
                Lijn (links) = krachtindex, 100 = begin van de periode. Staven (rechts) = trainingen per week; gestippeld = lopende week.
              </p>
              <ul className="sr-only" data-testid="strength-frequency-summary">
                {weeks.map(w => (
                  <li key={w.key}>{weekSummary(w)}</li>
                ))}
              </ul>
              <div className="mt-3 space-y-1" data-testid="strength-frequency-insight">
                <p className="text-small font-medium">Wat werkt voor jou</p>
                {insight.status === 'ok' ? (
                  <ul className="text-small space-y-0.5">
                    {insight.groups.map(g => (
                      <li key={g.frequency}>{frequencyGroupText(g)}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-small text-muted">
                    {insight.status === 'no-contrast' ? INSIGHT_NO_CONTRAST : INSIGHT_TOO_SHORT}
                  </p>
                )}
                {insight.status === 'ok' && insight.groups.some(g => g.blocks < 3) && (
                  <p className="text-caption text-muted">Let op: sommige groepen hebben maar 2 blokken; zie dit als een eerste indruk.</p>
                )}
                <p className="text-caption text-muted">{INSIGHT_DISCLAIMER}</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
