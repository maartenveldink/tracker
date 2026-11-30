import { useMemo } from 'react';
import { useCompletedWorkouts } from '../hooks/useProgress';
import { DEFAULT_REP_TARGETS, repRecords, type RepRecord } from '../lib/repRecords';
import { Card, CardContent } from '@/components/ui/card';

function formatDate(date: Date): string {
  return date.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatKg(n: number): string {
  return n.toLocaleString('nl-NL', { maximumFractionDigits: 2 });
}

/** Records per rep target (best weight for at least N reps) for one exercise. */
export function useRepRecords(exerciseId: string) {
  const workouts = useCompletedWorkouts();
  return useMemo(() => repRecords(workouts, exerciseId, DEFAULT_REP_TARGETS), [workouts, exerciseId]);
}

/** Table of rep records; targets without a record show "—" (text, never colour alone). */
export function RepRecordsTable({ exerciseId, exerciseName }: { exerciseId: string; exerciseName: string }) {
  const records = useRepRecords(exerciseId);
  if (records.length === 0) return null;
  const byReps = new Map(records.map(r => [r.reps, r]));
  return (
    <Card data-testid="rep-records">
      <CardContent className="space-y-2">
        <h3 className="font-display text-body-lg font-semibold">Reprecords</h3>
        <table className="w-full text-small">
          <caption className="sr-only">Beste gewicht per aantal herhalingen voor {exerciseName}</caption>
          <thead>
            <tr className="text-left text-caption text-muted">
              <th scope="col" className="py-1 font-normal">Herhalingen</th>
              <th scope="col" className="py-1 font-normal">Gewicht</th>
              <th scope="col" className="py-1 text-right font-normal">Datum</th>
            </tr>
          </thead>
          <tbody>
            {DEFAULT_REP_TARGETS.map(reps => {
              const r = byReps.get(reps);
              return (
                <tr key={reps} data-testid="rep-record-row" className="border-t">
                  <th scope="row" className="py-2 text-left font-medium">{reps}×</th>
                  <td className="py-2 tabular-nums">{r ? `${formatKg(r.weight)} kg` : '—'}</td>
                  <td className="py-2 text-right text-muted">{r ? formatDate(r.date) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-caption text-muted">
          Een set met meer herhalingen telt ook voor een lager aantal. Opwarmsets tellen niet mee.
        </p>
      </CardContent>
    </Card>
  );
}

/** One-line summary for the Records board, e.g. "1× 120 · 5× 100 · 10× 80 kg". */
export function RepRecordsLine({ records }: { records: RepRecord[] }) {
  if (records.length === 0) return null;
  return (
    <p className="px-3 pb-3 text-caption text-muted" data-testid="rep-records-line">
      Reprecords: {records.map(r => `${r.reps}× ${formatKg(r.weight)}`).join(' · ')} kg
    </p>
  );
}
