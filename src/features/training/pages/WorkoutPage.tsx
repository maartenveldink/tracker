import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  useWorkout,
  updateWorkoutSet,
  addWorkoutSet,
  addWorkoutWarmup,
  removeWorkoutSet,
  removeWorkoutExercise,
  addWorkoutExercise,
  updateExerciseNotes,
  updateWorkoutNotes,
  pauseWorkout,
  resumeWorkout,
  completeWorkout,
  setExerciseSets,
  addSupersetRound,
  setExerciseSuperset,
  type SetsChange,
} from '../hooks/useWorkout';
import { useExercises, useExerciseLookup, updateExercise } from '../hooks/useExercises';
import { useWakeLock } from '../hooks/useWakeLock';
import { resolveRestSeconds } from '../lib/restTime';
import { shiftIndex } from '../lib/insertPosition';
import { resolveStep, steppedWeight, weightStepForExercise } from '../lib/weightStep';
import { canLinkWithPrevious, groupSupersets, isLinkedToPrevious } from '../lib/superset';
import {
  activeSetIndex,
  afterSetLogged,
  exerciseStatuses,
  findNextTodo,
  focusAfterInsert,
  formatDecimal,
  formatPrevLine,
  parseDecimal,
  type PrevSetRef,
  primaryAction,
  primaryLabel,
  restoreSkippedSets,
  skipRemainingSets,
  restTimerAfterSetLogged,
} from '../lib/liveTraining';
import { useCompletedWorkouts, calculate1RM, type OneRMFormula } from '../hooks/useProgress';
import { volumePerMuscleGroup } from '../lib/metrics';
import { compareSessions, finishedBetterThanLastTime, weightedLines } from '../lib/celebration';
import { CelebrationEffects, prefersReducedMotion } from '../components/CelebrationEffects';
import { ExerciseMoment } from '../components/ExerciseMoment';
import {
  canRemoveOpenSet,
  doneRows,
  isUnilateral,
  logicalSetNumber,
  nextOpenSetIndex,
  openSetIndex,
  openSetValues,
  setDots,
  setProgress,
  sideDots,
} from '../lib/setRegistration';
import { LiveSetProgress } from '../components/LiveSetProgress';
import { LiveSideProgress } from '../components/LiveSideProgress';
import { LiveSupersetProgress } from '../components/LiveSupersetProgress';
import {
  firstOpenPart,
  isSupersetPair,
  roundCount,
  roundHasB,
  supersetDoneRows,
  supersetDots,
  type PartRef,
} from '../lib/supersetRegistration';
import { LiveSetCard } from '../components/LiveSetCard';
import { setGoalText, setGoalWeightText } from '../lib/plannedReps';
import { LiveDoneList } from '../components/LiveDoneList';
import { LiveRestRing, type RestTimerState } from '../components/LiveRestRing';
import { LiveRestBar } from '../components/LiveRestBar';
import {
  REST_BAR_AUTO_CLOSE_MS,
  adjustRestDuration,
  adjustRunningRest,
  restBarSeconds,
  sessionRestSeconds,
} from '../lib/restBar';
import { LiveOverviewSheet, type OverviewRow } from '../components/LiveOverviewSheet';
import { LiveAddExerciseSheet } from '../components/LiveAddExerciseSheet';
import { DEFAULT_BAR_WEIGHT } from '../lib/plates';
import { LivePlatesSheet } from '../components/LivePlatesSheet';
import { useSettings } from '../../../hooks/useSettings';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { isCompletedSet, isWeightedSet } from '../lib/sets';
import { canAddWarmup, warmupNumber, warmupSets, workingWeightOf } from '../lib/warmup';
import { cn, formatDurationClock } from '@/lib/utils';
import { Pause, Play, ListChecks, Minus, Plus, Link2 } from 'lucide-react';
import type { Workout, WorkoutSet } from '../../../db/index';

// --- Previous session reference (E3-10) ---

interface PreviousSetRef {
  weight: number;
  reps: number;
  estimated1RM: number;
}

interface PreviousSessionRef {
  date: Date;
  sets: PreviousSetRef[];
}

function findPreviousSession(
  exerciseId: string,
  completedWorkouts: Workout[],
  currentWorkoutId: string | undefined,
  formula: OneRMFormula,
): PreviousSessionRef | null {
  // Walk workouts from newest to oldest, skip the current workout
  for (let i = completedWorkouts.length - 1; i >= 0; i--) {
    const w = completedWorkouts[i];
    if (!w) continue;
    if (w.id === currentWorkoutId) continue;

    const exerciseData = w.exercises.find(e => e.exerciseId === exerciseId);
    if (!exerciseData) continue;

    const completedSets = exerciseData.sets.filter(isWeightedSet);
    if (completedSets.length === 0) continue;

    return {
      date: w.startedAt,
      sets: completedSets.map(s => ({
        weight: s.weight!,
        reps: s.actualReps!,
        estimated1RM: calculate1RM(s.weight!, s.actualReps!, formula),
      })),
    };
  }
  return null;
}

/**
 * Performed sets (bodyweight included, as 0 kg) of the last earlier session of
 * this exercise, in order. Feeds the "Vorige keer" line, the set-card prefill
 * and the per-set difference in the Gedaan list. (`findPreviousSession` stays
 * weighted-only: it feeds the 1RM-based celebration.)
 */
function findPreviousLines(
  exerciseId: string,
  completedWorkouts: Workout[],
  currentWorkoutId: string | undefined,
): PrevSetRef[] {
  for (let i = completedWorkouts.length - 1; i >= 0; i--) {
    const w = completedWorkouts[i];
    if (!w || w.id === currentWorkoutId) continue;
    const sets = w.exercises.find(e => e.exerciseId === exerciseId)?.sets.filter(isCompletedSet) ?? [];
    if (sets.length > 0) {
      return sets.map(s => ({ weight: s.weight ?? 0, reps: s.actualReps!, ...(s.side ? { side: s.side } : {}) }));
    }
  }
  return [];
}

// E3-12: short beep via WebAudio when the rest timer ends.
function playRestBeep(): void {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    osc.onended = () => void ctx.close();
  } catch {
    // Audio unavailable — ignore
  }
}

// E3-16: ask for notification permission on a user gesture so a background
// alert can fire when the timer ends while the app is not focused.
function requestNotifyPermission(): void {
  if ('Notification' in window && Notification.permission === 'default') {
    void Notification.requestPermission();
  }
}

// --- Main component ---

const WEIGHT_ERROR = 'Vul eerst een gewicht in (0 voor lichaamsgewicht).';
const REPS_ERROR = 'Vul het aantal herhalingen in.';

/** Local draft of the set-card values; `key` ties it to one opened set of one exercise. */
interface StepperDraft {
  key: string;
  weight?: string;
  reps?: string;
}

export function WorkoutPage() {
  const { id } = useParams<{ id: string }>();
  const workoutId = id || undefined;
  const workout = useWorkout(workoutId);
  // allExercises feeds the add-exercise picker (no deleted ones); the lookup is
  // for displaying names/stats of exercises already in the workout.
  const allExercises = useExercises();
  const { byId: exerciseMap, nameOf } = useExerciseLookup();
  const completedWorkouts = useCompletedWorkouts();
  const settings = useSettings();
  const navigate = useNavigate();

  const [elapsed, setElapsed] = useState(0);
  const [showOverview, setShowOverview] = useState(false);
  const [showAddExercise, setShowAddExercise] = useState(false);
  const [showFinish, setShowFinish] = useState(false);
  const [showPlates, setShowPlates] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [exerciseNotesDraft, setExerciseNotesDraft] = useState<{ idx: number; text: string } | null>(null);
  const [workoutNotesDraft, setWorkoutNotesDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState<StepperDraft | null>(null);
  // B1 "geopende set" (`sel`): a set index of the current exercise, keyed so it
  // never leaks to another exercise. null = the first open set. `idx: null`
  // pins the exercise without opening a set (E2 superset pair: keep showing the
  // member that was jumped to instead of the first open part of the round).
  const [selected, setSelected] = useState<{ key: string; idx: number | null } | null>(null);
  const [inputError, setInputError] = useState<'weight' | 'reps' | null>(null);
  const [restTimer, setRestTimer] = useState<RestTimerState | null>(null);
  // DESIGN §11: announce the end of the rest once (not every second).
  const [restEnded, setRestEnded] = useState(false);
  // Per-exercise rest override for this session (exerciseId -> seconds); set by
  // the rest bar and the rest control, never written back unless "Als standaard".
  const [exerciseRest, setExerciseRest] = useState<Record<string, number>>({});
  // Rust-balk (DESIGN §4): open after a tap on the ring, closes by itself
  // REST_BAR_AUTO_CLOSE_MS after the last adjustment.
  const [restBarOpen, setRestBarOpen] = useState(false);
  const restBarTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeRestBar = useCallback(() => {
    if (restBarTimeoutRef.current !== null) clearTimeout(restBarTimeoutRef.current);
    restBarTimeoutRef.current = null;
    setRestBarOpen(false);
  }, []);
  /** (Re)start the auto-close countdown: each adjustment resets it. */
  const armRestBar = useCallback(() => {
    if (restBarTimeoutRef.current !== null) clearTimeout(restBarTimeoutRef.current);
    restBarTimeoutRef.current = setTimeout(() => {
      restBarTimeoutRef.current = null;
      setRestBarOpen(false);
    }, REST_BAR_AUTO_CLOSE_MS);
  }, []);
  useEffect(
    () => () => {
      if (restBarTimeoutRef.current !== null) clearTimeout(restBarTimeoutRef.current);
    },
    [],
  );
  // A rest that runs out while the bar is open closes it, so a tap in the 3 s
  // window can't silently start a new rest ("Rust voorbij" is announced as usual).
  useEffect(() => {
    if (restEnded) closeRestBar();
  }, [restEnded, closeRestBar]);
  const [deleteExerciseIdx, setDeleteExerciseIdx] = useState<number | null>(null);
  // The "current exercise" pointer (the only UI state of the state machine).
  // undefined = not chosen yet: the first `todo` exercise (resume-friendly);
  // -1 = klaar-toestand.
  const [curState, setCurState] = useState<number | undefined>(undefined);

  // Guards against a double tap logging a set / inserting an exercise twice
  const busyRef = useRef(false);

  useWakeLock(workout?.status === 'active' || workout?.status === 'paused');

  useEffect(() => {
    setExerciseNotesDraft(null);
    setWorkoutNotesDraft(null);
    setDraft(null);
    setSelected(null);
    setCurState(undefined);
    setRestTimer(null);
    closeRestBar();
  }, [workoutId, closeRestBar]);

  // Build previous session references for each exercise in the workout (E3-10)
  const previousSessions = useMemo(() => {
    const map = new Map<string, PreviousSessionRef | null>();
    if (!workout) return map;
    for (const ex of workout.exercises) {
      if (!map.has(ex.exerciseId)) {
        map.set(
          ex.exerciseId,
          findPreviousSession(ex.exerciseId, completedWorkouts, workoutId, settings.oneRMFormula),
        );
      }
    }
    return map;
  }, [workout, completedWorkouts, workoutId, settings.oneRMFormula]);

  const previousLines = useMemo(() => {
    const map = new Map<string, PrevSetRef[]>();
    for (const ex of workout?.exercises ?? []) {
      if (!map.has(ex.exerciseId)) map.set(ex.exerciseId, findPreviousLines(ex.exerciseId, completedWorkouts, workoutId));
    }
    return map;
  }, [workout, completedWorkouts, workoutId]);

  // Volume per muscle group so far this session (shown in the overview sheet).
  const muscleVolume = useMemo(
    () => (workout ? volumePerMuscleGroup([workout], exerciseMap) : new Map<string, number>()),
    [workout, exerciseMap],
  );

  // Timer (E3-06)
  const workoutStatus = workout?.status;
  const startedAt = workout?.startedAt;
  const pausedAt = workout?.pausedAt;
  const totalPausedMs = workout?.totalPausedMs;

  useEffect(() => {
    if (!workoutStatus || workoutStatus === 'completed') return;
    const tick = () => {
      if (workoutStatus === 'paused' && pausedAt && startedAt) {
        setElapsed(pausedAt.getTime() - startedAt.getTime() - (totalPausedMs ?? 0));
      } else if (startedAt) {
        setElapsed(Date.now() - startedAt.getTime() - (totalPausedMs ?? 0));
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [workoutStatus, startedAt, pausedAt, totalPausedMs]);

  // RT-01: Rest timer countdown. Re-runs only when a new timer starts (unique
  // startedAt); functional updates handle the countdown.
  const restAlertFiredRef = useRef<number | null>(null);
  useEffect(() => {
    if (!restTimer) return;
    // Timestamp-based: remaining = total - elapsed since startedAt, so a
    // throttled background tab catches up on the next tick / when visible again.
    const tick = () => {
      setRestTimer(prev => {
        if (!prev) return null;
        const next = Math.ceil(prev.total - (Date.now() - prev.startedAt) / 1000);
        if (next <= 0) {
          // E3-12: fire the alert once per timer (guard against StrictMode re-runs)
          if (restAlertFiredRef.current !== prev.startedAt) {
            restAlertFiredRef.current = prev.startedAt;
            fireRestAlert();
            setRestEnded(true);
          }
          return null;
        }
        return next === prev.remaining ? prev : { ...prev, remaining: next };
      });
    };
    const interval = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restTimer?.startedAt]);

  // Navigate to summary when workout is completed (must be in useEffect, not during render)
  // `justFinished` (arrival celebration on the summary) only when this page saw
  // the workout still running: opening an already completed workout just redirects.
  const completedRef = useRef(false);
  const sawRunningRef = useRef(false);
  useEffect(() => {
    completedRef.current = false;
    sawRunningRef.current = false;
  }, [workoutId]);
  useEffect(() => {
    if (workout && workout.status !== 'completed') sawRunningRef.current = true;
    if (workout?.status === 'completed' && workoutId && !completedRef.current) {
      completedRef.current = true;
      navigate(`/workout/${workoutId}/summary`, {
        replace: true,
        state: sawRunningRef.current ? { justFinished: true } : null,
      });
    }
  }, [workout, workoutId, navigate]);

  // "Oefening klaar" celebration (DESIGN §8). The banner + comparison table are
  // derived from the stored sets (`moment` below). The one-off effects (fireworks,
  // vibration, banner animation) fire from the action that finishes an exercise,
  // so a reload or jumping back to a finished exercise never replays them.
  const [celebrateNonce, setCelebrateNonce] = useState(0);
  const [animateMoment, setAnimateMoment] = useState(false);
  useEffect(() => {
    setAnimateMoment(false);
  }, [workoutId]);

  // Pin the current-exercise pointer once the workout has loaded, so finishing
  // the last set of an exercise leaves it current ("Volgende oefening") instead
  // of silently jumping to the next todo.
  const exerciseList = workout?.exercises;
  useEffect(() => {
    if (curState === undefined && exerciseList && exerciseList.length > 0) {
      setCurState(findNextTodo(exerciseStatuses(exerciseList), -1));
    }
  }, [curState, exerciseList]);

  const setCur = useCallback((idx: number) => {
    setCurState(idx);
    setAnimateMoment(false);
    setDraft(null);
    setSelected(null);
    setRestEnded(false);
    setInputError(null);
    setNotesOpen(false);
    setExerciseNotesDraft(null);
    closeRestBar();
  }, [closeRestBar]);

  if (!workout || !workoutId) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-muted">Training laden...</p>
      </div>
    );
  }

  if (workout.status === 'completed') {
    return null;
  }

  const wid: string = workoutId;
  const exercises = workout.exercises;
  const statuses = exerciseStatuses(exercises);
  const baseCur = curState === undefined ? findNextTodo(statuses, -1) : curState >= exercises.length ? -1 : curState;
  const supersets = groupSupersets(exercises);
  // E2 (`TrainingE2.dc.html`): a superset of exactly two members is one zigzag
  // A1 → B1 → A2 …; the opened part's exercise is the current one. Without an
  // explicit choice (`selected` pinned to it) the first open part decides.
  const pair = baseCur >= 0 && isSupersetPair(supersets[baseCur], exercises)
    ? (supersets[baseCur]!.members as [number, number])
    : null;
  const pinned = selected?.key === `${wid}:${baseCur}`;
  const pairFirst = pair ? firstOpenPart(exercises[pair[0]]!.sets, exercises[pair[1]]!.sets) : null;
  const cur = pair && pairFirst && !pinned ? pair[pairFirst.member] : baseCur;
  const finished = cur < 0;
  const current = finished ? undefined : exercises[cur];
  const currentExercise = current ? exerciseMap.get(current.exerciseId) : undefined;
  const prevSession = current ? previousSessions.get(current.exerciseId) : undefined;
  const prevLines = current ? previousLines.get(current.exerciseId) ?? [] : [];
  const sets = current?.sets ?? [];
  const exerciseComplete = !!current && sets.length > 0 && activeSetIndex(sets) < 0;
  const exKey = `${wid}:${cur}`;
  // The set in the set card (B1 `sel`), -1 = none (all settled, nothing opened).
  const openIdx = current ? openSetIndex(sets, selected?.key === exKey ? selected.idx : null) : -1;
  const openSet = openIdx >= 0 ? sets[openIdx] : undefined;
  const nextIdx = finished ? -1 : findNextTodo(statuses, cur);
  const ssInfo = current ? supersets[cur] : undefined;
  const pairMember: 0 | 1 = pair && cur === pair[1] ? 1 : 0;
  const pairSets: [WorkoutSet[], WorkoutSet[]] | null = pair ? [exercises[pair[0]]!.sets, exercises[pair[1]]!.sets] : null;
  /**
   * The exercise whose rest applies after a set of exercise `idx`: in a
   * superset the rest follows the round, so it is the last member's rest (also
   * what the rest bar adjusts while another member is on screen).
   */
  const restExerciseId = (idx: number): string | undefined => {
    const info = supersets[idx];
    const at = info?.inSuperset ? info.members[info.members.length - 1]! : idx;
    return exercises[at]?.exerciseId;
  };
  const restExId = current ? restExerciseId(cur) : undefined;
  const moment =
    exerciseComplete && current
      ? compareSessions(weightedLines(sets), prevSession?.sets ?? null, settings.oneRMFormula)
      : null;
  const action = primaryAction({
    finished,
    exerciseComplete,
    hasNext: nextIdx >= 0,
    opened: openSet ? (openSet.completed ? 'logged' : 'open') : undefined,
  });
  const isPaused = workout.status === 'paused';
  const openExercises = statuses.filter(s => s === 'todo').length;

  // Set-card values: the draft while the user edits, else the derived values of the opened set.
  const draftKey = `${exKey}:${openIdx}`;
  const live = draft && draft.key === draftKey ? draft : null;
  // Expected reps follow the weight in the card, also while the user changes it.
  const expected = {
    formula: settings.oneRMFormula,
    ...(live?.weight !== undefined ? { weight: parseDecimal(live.weight) } : {}),
  };
  const base = openSet ? openSetValues(sets, openIdx, prevLines, expected) : { weight: null, reps: null };
  const weightText = live?.weight !== undefined ? live.weight : formatDecimal(base.weight);
  const repsText = live?.reps !== undefined ? live.reps : base.reps === null ? '' : String(base.reps);
  const weightStep = weightStepForExercise(currentExercise, settings.weightSteps);
  const stepLabel = formatDecimal(Math.round(resolveStep(weightStep).stepKg * 100) / 100);

  // Warm-up suggestion: only for a compound exercise before any work, never unilateral/superset.
  // The weight the work starts at: what is in the set card of a working set, else the first
  // working set's own/planned weight, else the heaviest set of last time.
  const typedWeight = openSet && !openSet.warmup ? parseDecimal(weightText) : null;
  const warmupBase =
    typedWeight != null && typedWeight > 0
      ? typedWeight
      : workingWeightOf(sets, prevLines.length > 0 ? Math.max(...prevLines.map(l => l.weight)) : null);
  const warmupLines =
    current && currentExercise?.movementType === 'compound' && canAddWarmup(sets, !!ssInfo?.inSuperset)
      ? warmupSets(
          warmupBase,
          resolveStep(weightStep).stepKg,
          currentExercise.equipment === 'plates' ? settings.barWeight ?? DEFAULT_BAR_WEIGHT : 0,
        )
      : [];

  // Effective rest time (E3-15): session override -> schema exercise -> per-exercise
  // default -> laterality default -> global.
  function resolvedRest(exerciseId: string): number {
    return resolveRestSeconds({
      schemaRestSeconds: exercises.find(e => e.exerciseId === exerciseId)?.restSeconds,
      exercise: exerciseMap.get(exerciseId),
      settings,
    });
  }

  function getRest(exerciseId: string): number {
    return sessionRestSeconds(exerciseRest, exerciseId, resolvedRest(exerciseId));
  }

  // E3-12/16: alert the user when the rest timer ends
  function fireRestAlert() {
    if (settings.restTimerVibrate && typeof navigator.vibrate === 'function') {
      navigator.vibrate([200, 100, 200]);
    }
    if (settings.restTimerSound) playRestBeep();
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('Rust voorbij', { body: 'Tijd voor je volgende set.' });
    }
  }

  function startRest(exerciseId: string) {
    const rest = getRest(exerciseId);
    setRestEnded(false);
    setRestTimer({ remaining: rest, total: rest, startedAt: Date.now() });
  }

  function editDraft(patch: { weight?: string; reps?: string }) {
    setInputError(null);
    setDraft(prev => ({ ...(prev && prev.key === draftKey ? prev : { key: draftKey }), ...patch }));
  }

  function stepWeight(dir: 1 | -1) {
    editDraft({ weight: formatDecimal(steppedWeight(parseDecimal(weightText), dir, weightStep)) });
  }

  function stepReps(dir: 1 | -1) {
    const next = Math.max(1, (parseInt(repsText) || 0) + dir);
    editDraft({ reps: String(next) });
  }

  /** Open a set of exercise `exIdx` in the set card (tap on a dot or a Gedaan row). */
  function openExerciseSet(exIdx: number, idx: number | null) {
    if (exIdx !== cur) setCur(exIdx);
    else setCurState(exIdx);
    setSelected({ key: `${wid}:${exIdx}`, idx });
    setDraft(null);
    setInputError(null);
  }

  /** Open a set of the current exercise. */
  function openSetAt(idx: number) {
    openExerciseSet(cur, idx);
  }

  /** E2: open a part (A or B) of the superset pair. */
  function openPart(part: PartRef) {
    if (pair) openExerciseSet(pair[part.member], part.setIdx);
  }

  /** Back to the default: the first open set. */
  function closeOpenedSet() {
    setSelected(null);
    setDraft(null);
    setInputError(null);
  }

  /**
   * Fire the one-off effects when this write finished the current exercise better
   * than last time. Uses the stored sets, so a double tap on a stale render can't fire twice.
   */
  function celebrateIfFinished(change: SetsChange | null, staysInView: boolean) {
    if (!change || !settings.celebrationEnabled) return;
    const { before, after } = change;
    if (!finishedBetterThanLastTime(before, after, prevSession?.sets ?? null, settings.oneRMFormula)) return;
    setCelebrateNonce(n => n + 1);
    setAnimateMoment(staysInView);
    if (settings.celebrationVibrate && !prefersReducedMotion() && typeof navigator.vibrate === 'function') {
      navigator.vibrate([20, 40, 20]);
    }
  }

  /** Log the opened set (weight + reps) — persisted immediately — and move on. */
  async function logSet(setIdx: number, weight: number, reps: number) {
    // A second tap on a stale render: the set is already logged, do nothing.
    if (!current || setIdx < 0 || sets[setIdx]?.completed || busyRef.current) return;
    busyRef.current = true;
    try {
      requestNotifyPermission();
      const outcome = afterSetLogged(exercises, cur, setIdx);
      const change = await updateWorkoutSet(wid, cur, setIdx, {
        weight,
        actualReps: reps,
        completed: true,
        skipped: false,
      });
      // Carry the weight over to the next open set if it has none yet (its reps
      // follow from the last logged set, see openSetValues).
      // Not after a warm-up: the lighter warm-up weight must not become the working weight.
      const nextOpen = nextOpenSetIndex(sets, setIdx);
      if (!sets[setIdx]?.warmup && nextOpen >= 0 && sets[nextOpen]?.weight === null) {
        await updateWorkoutSet(wid, cur, nextOpen, { weight });
      }
      closeOpenedSet();
      closeRestBar();
      // "Set klaar" always ends the current rest: a new rest restarts from the
      // full duration, otherwise (unilateral left part, superset switch, last
      // open set) a running timer is cleared.
      if (restTimerAfterSetLogged(outcome) === 'restart') startRest(restExId ?? current.exerciseId);
      else {
        setRestTimer(null);
        setRestEnded(false);
      }
      if (outcome.focusIdx !== cur) setCur(outcome.focusIdx);
      celebrateIfFinished(change, outcome.focusIdx === cur);
    } finally {
      busyRef.current = false;
    }
  }

  /** Read and validate the set-card values; sets the inline error otherwise. */
  function readValues(): { weight: number; reps: number } | null {
    const weight = parseDecimal(weightText);
    const reps = parseInt(repsText);
    // SL-05: a set needs a weight before it counts. 0 is valid (bodyweight).
    if (weight === null) {
      setInputError('weight');
      return null;
    }
    if (!Number.isFinite(reps) || reps <= 0) {
      setInputError('reps');
      return null;
    }
    return { weight, reps };
  }

  async function handleSetDone() {
    const values = readValues();
    if (values) await logSet(openIdx, values.weight, values.reps);
  }

  /** "Opslaan": store the adjusted values of a logged set; the rest is not restarted. */
  async function handleSave() {
    const values = readValues();
    if (!values || openIdx < 0 || busyRef.current) return;
    busyRef.current = true;
    try {
      await updateWorkoutSet(wid, cur, openIdx, { weight: values.weight, actualReps: values.reps });
      closeOpenedSet();
    } finally {
      busyRef.current = false;
    }
  }

  function handlePrimary() {
    if (action === 'set') void handleSetDone();
    else if (action === 'save') void handleSave();
    else if (action === 'next') setCur(nextIdx);
    else if (action === 'last') setCur(-1);
    else void completeWorkout(wid);
  }

  /** Plus dot: add a set with the values of the last one and open it (E2: a round, opening its A part). */
  async function handleAddSet() {
    if (!current || busyRef.current) return;
    busyRef.current = true;
    try {
      if (pair && pairSets) {
        const round = roundCount(pairSets[0], pairSets[1]);
        await addSupersetRound(wid, pair);
        openPart({ member: 0, setIdx: round });
        return;
      }
      const newIdx = sets.length;
      await addWorkoutSet(wid, cur);
      openSetAt(newIdx);
    } finally {
      busyRef.current = false;
    }
  }

  /** "Set verwijderen": the opened last set, only while it is not logged. */
  async function handleRemoveOpenSet() {
    if (!current || !canRemoveOpenSet(sets, openIdx)) return;
    closeOpenedSet();
    // Removing the only open set finishes the exercise too.
    celebrateIfFinished(await removeWorkoutSet(wid, cur, sets.length - 1), true);
  }

  /** "Opwarmen toevoegen": warm-up sets in front of the working sets (fixed default, see `warmupSets`). */
  async function handleAddWarmup() {
    if (!current || busyRef.current || warmupLines.length === 0) return;
    busyRef.current = true;
    try {
      await addWorkoutWarmup(wid, cur, warmupLines, warmupBase ?? undefined);
      openSetAt(0);
    } finally {
      busyRef.current = false;
    }
  }

  /** "Opwarmset verwijderen": drop the opened warm-up that is not logged yet. */
  async function handleRemoveWarmup() {
    if (!current || !openSet?.warmup || openSet.completed) return;
    const idx = openIdx;
    closeOpenedSet();
    await removeWorkoutSet(wid, cur, idx);
  }

  /** Undo the completion of the opened, logged set; it stays opened as an open set. */
  async function handleUncomplete() {
    if (openIdx < 0) return;
    setDraft(null);
    await updateWorkoutSet(wid, cur, openIdx, { completed: false });
  }

  async function skipExercise(idx: number) {
    const ex = exercises[idx];
    if (!ex) return;
    await setExerciseSets(wid, idx, skipRemainingSets(ex.sets));
    if (idx === cur) {
      const after = statuses.map((s, i) => (i === idx ? 'skipped' : s) as typeof s);
      setCur(findNextTodo(after, idx));
    }
  }

  async function restoreExercise(idx: number) {
    const ex = exercises[idx];
    if (!ex) return;
    await setExerciseSets(wid, idx, restoreSkippedSets(ex.sets));
    // In the klaar-toestand the restored exercise becomes current right away.
    if (finished) setCur(idx);
  }

  // Link/unlink an exercise as superset with the one above it (overview sheet).
  async function toggleSuperset(idx: number) {
    const linked = isLinkedToPrevious(exercises, idx);
    if (!linked && !canLinkWithPrevious(exercises, idx)) return;
    // Indices don't change, only groups. When a pair derives the shown member
    // (first open part), store it as the pointer so unlinking keeps it on
    // screen. A freshly linked pair is not pinned: it opens at A1, the start
    // of the superset.
    if (cur >= 0 && cur !== baseCur) setCur(cur);
    await setExerciseSuperset(wid, idx, !linked);
  }

  async function jumpTo(idx: number) {
    if (statuses[idx] === 'skipped') await restoreExercise(idx);
    // Pinned: a superset member that was jumped to stays on screen.
    openExerciseSet(idx, null);
    setShowOverview(false);
  }

  // Adjust this exercise's rest time for the session (15s steps, 15–600)
  function adjustRest(exerciseId: string, dir: 1 | -1) {
    const resolved = resolvedRest(exerciseId);
    setExerciseRest(prev => ({
      ...prev,
      [exerciseId]: adjustRestDuration(sessionRestSeconds(prev, exerciseId, resolved), dir),
    }));
  }

  // --- Rust-balk (DESIGN §4, §6, §12 q17) ---

  function openRestBar() {
    setRestBarOpen(true);
    armRestBar();
  }

  /** − / +: changes the running rest and the rest of this exercise for the rest of this workout. */
  function adjustRestFromBar(dir: 1 | -1) {
    armRestBar();
    // Klaar-toestand (no current exercise): only the running rest changes.
    if (restExId) adjustRest(restExId, dir);
    setRestTimer(t => (t ? adjustRunningRest(t, dir) : t));
  }

  /** Tap on the time: close the bar; without a running rest this is the "second tap" that starts it (§6). */
  function finishRestBar() {
    closeRestBar();
    if (restTimer || !restExId) return;
    requestNotifyPermission();
    startRest(restExId);
  }

  // Persist the current rest time as this exercise's default
  async function saveRestAsDefault(exerciseId: string) {
    await updateExercise(exerciseId, { restTimerSeconds: getRest(exerciseId) });
    setExerciseRest(prev => {
      const next = { ...prev };
      delete next[exerciseId];
      return next;
    });
  }

  async function handleDeleteExercise() {
    if (deleteExerciseIdx === null) return;
    const idx = deleteExerciseIdx;
    await removeWorkoutExercise(wid, idx);
    setDeleteExerciseIdx(null);
    const remaining = statuses.filter((_, i) => i !== idx);
    // A deleted pair member hands over to its partner while that one still has open sets.
    const partner = pair && pair.includes(idx) ? pair.find(m => m !== idx)! : -1;
    const partnerAfter = partner > idx ? partner - 1 : partner;
    if (idx < cur) setCur(cur - 1);
    else if (idx === cur && partnerAfter >= 0 && remaining[partnerAfter] === 'todo') setCur(partnerAfter);
    else if (idx === cur) setCur(findNextTodo(remaining, idx - 1));
  }

  async function handleAddExercise(exerciseId: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    let at: number;
    try {
      at = await addWorkoutExercise(wid, exerciseId);
    } finally {
      busyRef.current = false;
    }
    if (at >= 0) {
      // The exercise is inserted mid-list: keep the pointer on the right exercise.
      // A pair counts as one exercise: a round in progress keeps the focus on the pair.
      const pairBusy = !!pairSets && !!pairFirst && pairSets.some(list => list.some(s => s.completed || s.skipped));
      setCur(pairBusy ? shiftIndex(cur, at) : focusAfterInsert(exercises, cur, at));
      // Other index-keyed state shifts along with the exercises behind it.
      setDeleteExerciseIdx(prev => (prev === null || prev < at ? prev : prev + 1));
    }
    setShowAddExercise(false);
    setShowOverview(false);
  }

  function openAdd() {
    setShowOverview(false);
    setShowAddExercise(true);
  }

  async function handleFinish() {
    setRestTimer(null);
    setShowFinish(false);
    await completeWorkout(wid);
    // Navigation handled exclusively by the useEffect watching workout.status === 'completed'
  }

  // --- Derived view data ---
  const overviewRows: OverviewRow[] = exercises.map((we, i) => {
    const prev = previousSessions.get(we.exerciseId);
    const { done: settled, total } = setProgress(we.sets);
    const top = prev ? [...prev.sets].sort((a, b) => b.weight - a.weight || b.reps - a.reps)[0] : undefined;
    const info = supersets[i]!;
    return {
      name: nameOf(we.exerciseId),
      status: statuses[i]!,
      isCurrent: i === cur,
      meta:
        `${settled > 0 ? `${settled}/` : ''}${total} sets` +
        (top ? ` · vorige ${formatDecimal(top.weight)} × ${top.reps}` : ' · nieuw'),
      superset: info.inSuperset ? info.label : undefined,
      link: i === 0
        ? undefined
        : isLinkedToPrevious(exercises, i)
          ? 'linked'
          : canLinkWithPrevious(exercises, i)
            ? 'can-link'
            : undefined,
    };
  });

  const goal = currentExercise?.goal;
  const title = finished
    ? exercises.length === 0 ? 'Vrije training' : 'Training klaar'
    : nameOf(current!.exerciseId);
  const subline = finished
    ? exercises.length === 0 ? 'Voeg je eerste oefening toe.' : 'Rond af, of voeg nog een oefening toe.'
    : prevLines.length > 0
      ? `Vorige keer: ${formatPrevLine(prevLines)}`
      : 'Geen eerdere sessie';
  // D1U: an exercise logged per side shows the zigzag (one dot per side) instead of B1's dots.
  const unilateral = isUnilateral(sets);
  const dots = current && !unilateral ? setDots(sets, openIdx) : [];
  const parts = current && unilateral ? sideDots(sets, openIdx) : [];
  const roundRows =
    pair && pairSets
      ? supersetDoneRows(
          pairSets[0],
          pairSets[1],
          previousLines.get(exercises[pair[0]]!.exerciseId) ?? [],
          previousLines.get(exercises[pair[1]]!.exerciseId) ?? [],
        )
      : null;
  const rows = roundRows ?? (current ? doneRows(sets, prevLines) : []);
  const ssDots = pairSets ? supersetDots(pairSets[0], pairSets[1], openSet ? { member: pairMember, setIdx: openIdx } : null) : [];
  // Idle ring: "na R" (D1U) / "na B" (E2, while the opened part's round still has a B part).
  const restAfter = unilateral ? 'R' : pairSets && (pairMember === 1 || roundHasB(pairSets[1], openIdx)) ? 'B' : null;
  // DESIGN §6: the ring stays visible while it runs once the exercise is done.
  const showRing = !!restTimer || (!!current && !exerciseComplete) || !!openSet;
  const restIdleSeconds = restExId ? getRest(restExId) : settings.restTimerSeconds;

  const textBtn =
    'flex h-touch items-center px-1 text-small font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-chip disabled:opacity-40';
  const iconBtn =
    'flex h-touch w-touch items-center justify-center rounded-pill border border-line-strong hover:bg-line/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-column flex-col bg-bg text-text">
      <CelebrationEffects key={celebrateNonce} play={celebrateNonce > 0} />

      <div className="flex flex-col gap-4 px-screen-x pt-5">
        {/* Bar: only the workout timer + list + Afronden (B1); no navigation bar (DESIGN §6).
            Pause is kept (existing feature) as a compact icon button. */}
        <header className="flex items-center justify-between gap-2">
          {/* E2: a superset shows a small grey "Superset" above the timer, inside the 44 px bar (no pill). */}
          <div className="flex flex-col gap-0.5">
            {pair && (
              <span data-testid="superset-label" className="text-small leading-4 text-muted">
                Superset
              </span>
            )}
            <span
              role="timer"
              aria-label="Duur van de training"
              className={cn('font-display text-title font-bold', pair && 'leading-6', isPaused && 'text-muted')}
            >
              {formatDurationClock(elapsed)}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label="Oefeningen in deze training"
              onClick={() => setShowOverview(true)}
              className={iconBtn}
            >
              <ListChecks className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={isPaused ? 'Hervat' : 'Pauze'}
              onClick={() => (isPaused ? resumeWorkout(wid) : pauseWorkout(wid))}
              className={cn(iconBtn, isPaused && 'border-accent text-accent')}
            >
              {isPaused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => setShowFinish(true)}
              className="h-touch rounded-pill border border-line-strong px-4 text-small font-semibold hover:bg-line/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Afronden
            </button>
          </div>
        </header>

        {isPaused && (
          <p role="status" className="rounded-row border border-line bg-surface px-3.5 py-2 text-center text-small text-accent-2">
            Training gepauzeerd
          </p>
        )}

        <div className="flex flex-col gap-2">
          <h1 data-testid="current-exercise" className="font-display text-screen font-bold tracking-tight">
            {title}
          </h1>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-body text-muted">{subline}</span>
            {goal && (
              <span className="rounded-chip bg-line px-2.5 py-1 text-caption font-semibold text-accent">
                Doel: {formatDecimal(goal.weight)} kg × {goal.reps}
              </span>
            )}
            {/* Groups of three or more (not designed) keep the pill; a pair has the zigzag + "Superset". */}
            {ssInfo?.inSuperset && !pair && (
              <span
                data-testid="superset-badge"
                className="inline-flex items-center gap-1 rounded-chip bg-line px-2.5 py-1 text-caption font-semibold text-accent"
              >
                <Link2 className="h-3 w-3" aria-hidden="true" />
                Superset {ssInfo.label}
              </span>
            )}
          </div>
        </div>

        {current && (
          <div className="flex flex-col">
            {pair && pairSets ? (
              <LiveSupersetProgress
                key={`ss-${pair[0]}`}
                dots={ssDots}
                rounds={roundCount(pairSets[0], pairSets[1])}
                names={[nameOf(exercises[pair[0]]!.exerciseId), nameOf(exercises[pair[1]]!.exerciseId)]}
                shownMember={pairMember}
                onOpen={openPart}
                onAdd={() => void handleAddSet()}
              />
            ) : unilateral ? (
              <LiveSideProgress
                key={cur}
                dots={parts}
                onOpen={openSetAt}
                onAdd={() => void handleAddSet()}
              />
            ) : (
              <LiveSetProgress
                key={cur}
                dots={dots}
                onOpen={openSetAt}
                onAdd={() => void handleAddSet()}
              />
            )}
            {/* No visible side label (D1U): the row of the opened dot shows it; screen readers get it here. */}
            {pair && openSet && (
              <p className="sr-only">
                Set {openIdx + 1} van {pairMember === 0 ? 'A' : 'B'}
              </p>
            )}
            {unilateral && openSet?.side && (
              <p className="sr-only">
                Set {logicalSetNumber(sets, openIdx)} {openSet.side === 'left' ? 'links' : 'rechts'}
              </p>
            )}
            {openSet?.warmup && (
              <p data-testid="warmup-label" className="mt-2 text-small font-semibold text-accent">
                Opwarmen {warmupNumber(sets, openIdx)} · telt niet mee
              </p>
            )}
            {openSet && (
              <LiveSetCard
                weightText={weightText}
                repsText={repsText}
                onWeightChange={text => editDraft({ weight: text })}
                onRepsChange={text => editDraft({ reps: text })}
                onStepWeight={stepWeight}
                onStepReps={stepReps}
                stepLabel={stepLabel}
                inputError={inputError}
                goalText={openSet.warmup ? null : setGoalText(openSet)}
                goalWeightText={openSet.warmup ? null : setGoalWeightText(openSet)}
                onShowPlates={currentExercise?.equipment === 'plates' ? () => setShowPlates(true) : undefined}
              />
            )}
            {inputError && (
              <p id="set-input-error" role="alert" className="mt-1.5 text-caption text-danger">
                {inputError === 'weight' ? WEIGHT_ERROR : REPS_ERROR}
              </p>
            )}
            {openSet && (openSet.completed || openSet.warmup || canRemoveOpenSet(sets, openIdx)) && (
              <div className="flex justify-center">
                {openSet.completed ? (
                  <button type="button" className={cn(textBtn, 'text-muted')} onClick={() => void handleUncomplete()}>
                    Set terugzetten
                  </button>
                ) : openSet.warmup ? (
                  <button type="button" className={cn(textBtn, 'text-muted')} onClick={() => void handleRemoveWarmup()}>
                    Opwarmset verwijderen
                  </button>
                ) : (
                  <button type="button" className={cn(textBtn, 'text-muted')} onClick={() => void handleRemoveOpenSet()}>
                    Set verwijderen
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {!openSet && moment?.improved && <ExerciseMoment comparison={moment} animate={animateMoment} />}

        {current && (
          <LiveDoneList
            rows={rows}
            // A pair is one list: switching between A and B is not "another exercise".
            exercise={pair ? pair[0] : cur}
            onOpen={i => {
              const row = roundRows?.find(r => r.index === i);
              if (row) openPart(row.open);
              else openSetAt(i);
            }}
          />
        )}

        {current && warmupLines.length > 0 && (
          <div className="flex justify-center">
            <button type="button" className={cn(textBtn, 'text-accent')} onClick={() => void handleAddWarmup()}>
              Opwarmen toevoegen
            </button>
          </div>
        )}

        {current && (
          <div className="flex flex-col">
            <div className="flex items-center justify-between">
              <button
                type="button"
                aria-expanded={notesOpen}
                className={cn(textBtn, 'text-muted')}
                onClick={() => setNotesOpen(o => !o)}
              >
                Notities
              </button>
              <button type="button" className={cn(textBtn, 'text-muted')} onClick={() => setDeleteExerciseIdx(cur)}>
                Oefening verwijderen
              </button>
            </div>
            {notesOpen && (
              <textarea
                aria-label="Notities voor deze oefening"
                value={exerciseNotesDraft?.idx === cur ? exerciseNotesDraft.text : current.notes}
                onChange={e => setExerciseNotesDraft({ idx: cur, text: e.target.value })}
                onBlur={e => {
                  const text = e.currentTarget.value;
                  setExerciseNotesDraft(null);
                  void updateExerciseNotes(wid, cur, text);
                }}
                placeholder="Notities voor deze oefening..."
                rows={2}
                className="mb-1 w-full resize-none rounded-row border border-line-strong bg-bg px-3.5 py-2 text-base placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            )}
            {/* Superset members rest after the round, so a per-exercise rest control would mislead. */}
            {!ssInfo?.inSuperset && (
              <RestControl
                seconds={getRest(current.exerciseId)}
                isDefault={exerciseRest[current.exerciseId] === undefined}
                onAdjust={dir => adjustRest(current.exerciseId, dir)}
                onSaveDefault={() => void saveRestAsDefault(current.exerciseId)}
              />
            )}
          </div>
        )}

        <p className="sr-only" aria-live="polite" data-testid="rest-ended-announcement">
          {restEnded && !restTimer ? 'Rust voorbij, volgende set' : ''}
        </p>
      </div>

      {/* Flexible empty space between the content and the thumb zone is intended (DESIGN §5). */}
      <div className="flex-1" />

      {/* Fixed bottom row in thumb reach: rest ring + main button (DESIGN §5, B1),
          or the rest bar over the full width while setting the rest (E1). */}
      <div className="sticky bottom-0 z-30 mt-4 flex flex-col gap-2 bg-bg px-screen-x pb-[max(2rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex items-center gap-3">
          {showRing && restBarOpen ? (
            <LiveRestBar
              seconds={restBarSeconds(restTimer, restIdleSeconds)}
              running={!!restTimer}
              onAdjust={adjustRestFromBar}
              onDone={finishRestBar}
            />
          ) : (
            <>
              {showRing && (
                <LiveRestRing
                  timer={restTimer}
                  idleSeconds={restIdleSeconds}
                  ended={restEnded}
                  after={restAfter}
                  onOpen={openRestBar}
                />
              )}
              {/* An exercise without sets has nothing to log: add one via the plus dot. */}
              <Button size="xl" className="min-w-0 flex-1" onClick={handlePrimary} disabled={action === 'set' && openIdx < 0}>
                {primaryLabel(action)}
              </Button>
            </>
          )}
        </div>
        {finished && (
          <Button variant="secondary" size="lg" onClick={openAdd}>
            + Oefening toevoegen
          </Button>
        )}
      </div>

      <LiveOverviewSheet
        open={showOverview}
        onOpenChange={setShowOverview}
        rows={overviewRows}
        muscleVolume={muscleVolume}
        workoutNotes={workoutNotesDraft ?? workout.notes}
        onWorkoutNotesChange={setWorkoutNotesDraft}
        onWorkoutNotesBlur={text => {
          setWorkoutNotesDraft(null);
          void updateWorkoutNotes(wid, text);
        }}
        onJump={i => void jumpTo(i)}
        onSkip={i => void skipExercise(i)}
        onRestore={i => void restoreExercise(i)}
        onToggleSuperset={i => void toggleSuperset(i)}
        onAdd={openAdd}
      />

      <LivePlatesSheet
        open={showPlates}
        onOpenChange={setShowPlates}
        weight={parseDecimal(weightText)}
        barWeight={settings.barWeight ?? DEFAULT_BAR_WEIGHT}
        plates={settings.plates ?? []}
      />
      <LiveAddExerciseSheet
        open={showAddExercise}
        onOpenChange={setShowAddExercise}
        exercises={allExercises}
        onAdd={id => void handleAddExercise(id)}
      />

      {/* Finish confirmation (sheet pattern, DESIGN §6) */}
      <Sheet open={showFinish} onOpenChange={setShowFinish}>
        <SheetContent side="bottom" className="flex flex-col gap-3">
          <SheetHeader>
            <SheetTitle>Training afronden</SheetTitle>
            <SheetDescription>
              {openExercises > 0
                ? `Je hebt nog ${openExercises} ${openExercises === 1 ? 'oefening' : 'oefeningen'} open staan. Wil je toch afronden?`
                : 'Wil je deze training afronden? Je kunt daarna de samenvatting bekijken.'}
            </SheetDescription>
          </SheetHeader>
          <Button size="lg" onClick={() => void handleFinish()}>
            Afronden
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setShowFinish(false)}>
            Doorgaan met trainen
          </Button>
        </SheetContent>
      </Sheet>

      {/* Delete-exercise confirmation */}
      <ConfirmDialog
        open={deleteExerciseIdx !== null}
        title="Oefening verwijderen"
        message={
          deleteExerciseIdx !== null
            ? `Wil je "${nameOf(exercises[deleteExerciseIdx]?.exerciseId ?? '') || 'deze oefening'}" uit de training verwijderen? De gelogde sets gaan verloren.`
            : ''
        }
        confirmLabel="Verwijderen"
        variant="danger"
        onConfirm={() => void handleDeleteExercise()}
        onCancel={() => setDeleteExerciseIdx(null)}
      />
    </div>
  );
}

// --- Per-exercise rest control (kept from the previous screen) ---

function formatSecs(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function RestControl({
  seconds,
  isDefault,
  onAdjust,
  onSaveDefault,
}: {
  seconds: number;
  isDefault: boolean;
  onAdjust: (dir: 1 | -1) => void;
  onSaveDefault: () => void;
}) {
  const btn =
    'flex h-touch w-touch items-center justify-center rounded-chip text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className="flex items-center gap-1">
      <span className="text-small text-muted">Rust</span>
      <button type="button" className={btn} aria-label="Rust verlagen" onClick={() => onAdjust(-1)}>
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="min-w-[2.5rem] text-center font-display text-small font-bold">{formatSecs(seconds)}</span>
      <button type="button" className={btn} aria-label="Rust verhogen" onClick={() => onAdjust(1)}>
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="flex-1" />
      {!isDefault && (
        <button
          type="button"
          className="h-touch px-1 text-small font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-chip"
          onClick={onSaveDefault}
        >
          Als standaard
        </button>
      )}
    </div>
  );
}
