import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ValueColumnProps {
  label: string;
  testId: string;
  inputMode: 'decimal' | 'numeric';
  value: string;
  onChange: (text: string) => void;
  onStep: (dir: 1 | -1) => void;
  minusLabel: string;
  plusLabel: string;
  invalid: boolean;
  /** Small line under the label ("Doel 8–12"); `reserve` keeps the other column aligned. */
  hint?: string | null;
  hintTestId?: string;
  reserve?: boolean;
  /** Small text button next to the label (e.g. "Schijven"). */
  action?: { label: string; testId: string; onClick: () => void };
}

/** One column of the set card: label, big typeable value, − and + below. */
function ValueColumn({ label, testId, inputMode, value, onChange, onStep, minusLabel, plusLabel, invalid, hint, hintTestId = 'set-goal', reserve, action }: ValueColumnProps) {
  const btn =
    'flex h-[52px] min-w-touch max-w-[66px] flex-1 items-center justify-center rounded-button bg-line text-text transition-colors hover:bg-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5">
      <div className="flex items-center gap-2">
        <label htmlFor={testId} className="text-small text-muted">
          {label}
        </label>
        {/* Same height as the plain label (no layout shift); the ::before widens the tap target to 44px. */}
        {action && (
          <button
            type="button"
            data-testid={action.testId}
            onClick={action.onClick}
            className="relative rounded-button text-small font-semibold text-accent before:absolute before:-inset-x-2 before:-inset-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {action.label}
          </button>
        )}
      </div>
      {hint ? (
        <span data-testid={hintTestId} className="text-caption font-semibold text-accent-2">
          {hint}
        </span>
      ) : reserve ? (
        <span className="text-caption" aria-hidden="true">
          &nbsp;
        </span>
      ) : null}
      {/* The value stays typeable (keyboard entry), styled as the big design value. */}
      <input
        type="text"
        inputMode={inputMode}
        id={testId}
        data-testid={testId}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'set-input-error' : undefined}
        value={value}
        placeholder="–"
        onChange={e => onChange(e.target.value)}
        onFocus={e => e.target.select()}
        className={cn(
          'w-full min-w-0 rounded-row bg-transparent text-center font-display text-stepper font-bold leading-[1.15] text-text outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-ring',
          invalid && 'ring-2 ring-destructive',
        )}
      />
      <div className="mt-2 flex w-full justify-center gap-2">
        <button type="button" aria-label={minusLabel} className={btn} onClick={() => onStep(-1)}>
          <Minus className="h-6 w-6" aria-hidden="true" />
        </button>
        <button type="button" aria-label={plusLabel} className={btn} onClick={() => onStep(1)}>
          <Plus className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

interface LiveSetCardProps {
  weightText: string;
  repsText: string;
  onWeightChange: (text: string) => void;
  onRepsChange: (text: string) => void;
  onStepWeight: (dir: 1 | -1) => void;
  onStepReps: (dir: 1 | -1) => void;
  /** Weight increment as text ("2,5"), for the aria-labels. */
  stepLabel: string;
  inputError: 'weight' | 'reps' | null;
  /** Planned rep target of the opened set ("Doel 8–12"); null/absent = nothing shown. */
  goalText?: string | null;
  /** Planned weight of the opened set ("Doel 60 kg"); empty but reserved when only reps are planned. */
  goalWeightText?: string | null;
  /** Opens the plate calculator; only passed for plate exercises. */
  onShowPlates?: () => void;
}

/**
 * DESIGN §4 "Set-kaart": two columns (Gewicht, Herhalingen) with a 1px divider
 * and large steppers. No header line: the set number lives in the dots.
 */
export function LiveSetCard({
  weightText,
  repsText,
  onWeightChange,
  onRepsChange,
  onStepWeight,
  onStepReps,
  stepLabel,
  inputError,
  goalText,
  goalWeightText,
  onShowPlates,
}: LiveSetCardProps) {
  return (
    <div className="mt-1.5 rounded-[24px] border border-line bg-surface px-4 pb-4 pt-[18px]">
      <div className="grid grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)] gap-3">
        <ValueColumn
          label="Gewicht (kg)"
          testId="weight-input"
          inputMode="decimal"
          value={weightText}
          onChange={onWeightChange}
          onStep={onStepWeight}
          minusLabel={`Gewicht ${stepLabel} kg minder`}
          plusLabel={`Gewicht ${stepLabel} kg meer`}
          invalid={inputError === 'weight'}
          hint={goalWeightText}
          hintTestId="set-goal-weight"
          reserve={!!goalText}
          action={onShowPlates ? { label: 'Schijven', testId: 'plates-button', onClick: onShowPlates } : undefined}
        />
        <div className="bg-line" aria-hidden="true" />
        <ValueColumn
          label="Herhalingen"
          testId="reps-input"
          inputMode="numeric"
          value={repsText}
          onChange={text => onRepsChange(text.replace(/\D/g, ''))}
          onStep={onStepReps}
          minusLabel="Eén herhaling minder"
          plusLabel="Eén herhaling meer"
          invalid={inputError === 'reps'}
          hint={goalText}
        />
      </div>
    </div>
  );
}
