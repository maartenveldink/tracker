import { useMemo } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Card } from '@/components/ui/card';
import { StatTile } from '@/components/ui/stat-tile';
import { useCompletedWorkoutsQuery } from '../hooks/useProgress';
import { useExerciseLookup } from '../hooks/useExercises';
import { useSettings } from '../../../hooks/useSettings';
import { formatAvgPerWeek, streakText } from '../lib/consistency';
import { weekReview, weekReviewSummary } from '../lib/weekReview';

const nl = (n: number, digits = 1) =>
  n.toLocaleString('nl-NL', { minimumFractionDigits: 0, maximumFractionDigits: digits });

const dayMonth = (d: Date) => d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });

/** `/week`: "Jouw week", the review of the running week (Mon-Sun). Blocks without content are not shown. */
export function WeekReviewPage() {
  const loaded = useCompletedWorkoutsQuery();
  const { byId, nameOf } = useExerciseLookup();
  const settings = useSettings();
  const now = useMemo(() => new Date(), []);

  const review = useMemo(
    () =>
      loaded === undefined
        ? null
        : weekReview({
            workouts: loaded,
            exercises: byId,
            formula: settings.oneRMFormula,
            now,
          }),
    [loaded, byId, settings.oneRMFormula, now],
  );

  const lastDay = review ? new Date(review.weekEnd.getFullYear(), review.weekEnd.getMonth(), review.weekEnd.getDate() - 1) : null;

  return (
    <div>
      <PageHeader title="Jouw week" backTo="/" />
      {review && lastDay && (
        <div className="px-screen-x pt-4 pb-4 space-y-gap" data-testid="week-review">
          <Card className="p-5 flex flex-col gap-2">
            <span className="text-caption font-semibold uppercase tracking-[0.08em] text-accent">
              {dayMonth(review.weekStart)} t/m {dayMonth(lastDay)}
              {review.partial ? ' · loopt nog' : ''}
            </span>
            <p className="font-display text-hero font-bold leading-tight tracking-tight" data-testid="week-summary">
              {weekReviewSummary(review)}
            </p>
            {!review.trainings && (
              <p className="text-small text-muted">Zodra je een training afrondt, zie je hier je week.</p>
            )}
          </Card>

          {review.trainings && (
            <section aria-labelledby="week-trainings" className="space-y-2" data-testid="week-trainings">
              <h2 id="week-trainings" className="text-small font-semibold">Trainingen</h2>
              <div className="grid grid-cols-3 gap-gap">
                <StatTile label={review.trainings.count === 1 ? 'training' : 'trainingen'} value={review.trainings.count} />
                <StatTile label="gem. per week" value={formatAvgPerWeek(review.trainings.avgPerWeek)} />
                <StatTile label="weken op rij" value={review.trainings.streakWeeks} />
              </div>
              <p className="text-caption text-muted">{streakText(review.trainings.streakWeeks)}</p>
            </section>
          )}

          {review.volume && (
            <Card className="px-[18px] py-4 flex flex-col gap-1" data-testid="week-volume">
              <h2 className="text-small font-semibold">Volume</h2>
              <p className="font-display text-stat font-bold">{nl(Math.round(review.volume.kg), 0)} kg</p>
              <p className="text-caption text-accent-2">
                {review.volume.deltaPct === null
                  ? 'Geen vorige week om mee te vergelijken'
                  : `${review.volume.deltaPct >= 0 ? '↑' : '↓'} ${Math.abs(review.volume.deltaPct)}% t.o.v. ${review.partial ? 'dezelfde dag vorige week' : 'vorige week'} (${nl(Math.round(review.volume.previousKg), 0)} kg)`}
              </p>
            </Card>
          )}

          {review.records && (
            <Card className="px-[18px] py-4" data-testid="week-records">
              <h2 className="mb-2 text-small font-semibold">Records</h2>
              <ul className="space-y-1.5">
                {review.records.prs.map(pr => (
                  <li key={`pr-${pr.exerciseId}`} className="flex items-center justify-between gap-2 text-small">
                    <span className="truncate">{nameOf(pr.exerciseId)}</span>
                    <span className="shrink-0 text-muted">
                      {pr.weight} kg × {pr.reps} · ~{Math.round(pr.best1RM)} kg
                    </span>
                  </li>
                ))}
                {review.records.repRecords.map(r => (
                  <li key={`rep-${r.exerciseId}-${r.reps}`} className="flex items-center justify-between gap-2 text-small">
                    <span className="truncate">{nameOf(r.exerciseId)}</span>
                    <span className="shrink-0 text-muted">
                      Nieuw record: {r.weight} kg × {r.reps}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {review.strength && (
            <Card className="px-[18px] py-4 flex flex-col gap-1" data-testid="week-strength">
              <h2 className="text-small font-semibold">Kracht</h2>
              <p className="font-display text-stat font-bold">
                {review.strength.changePct > 0 ? '+' : ''}
                {nl(review.strength.changePct)}%
              </p>
              <p className="text-caption text-muted">
                Krachtindex {nl(review.strength.previousIndex)} → {nl(review.strength.index)} t.o.v. vorige week. Een indicatie, geen exacte maat.
              </p>
            </Card>
          )}

          {review.muscles && (
            <Card className="px-[18px] py-4 flex flex-col gap-3" data-testid="week-muscles">
              <h2 className="text-small font-semibold">Spiergroepen</h2>
              <ul className="space-y-1.5">
                {review.muscles.trained.map(m => (
                  <li key={m.id} className="flex items-center justify-between gap-2 text-small">
                    <span>{m.name}</span>
                    <span className="text-muted">{Math.round(m.volume)} kg</span>
                  </li>
                ))}
              </ul>
              {review.muscles.untrained.length > 0 && (
                <p className="text-caption text-muted">
                  Niet getraind: {review.muscles.untrained.map(m => m.name).join(', ')}
                </p>
              )}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
