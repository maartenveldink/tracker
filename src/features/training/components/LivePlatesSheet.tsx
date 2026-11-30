import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { formatKg as kg, formatPlates, platesPerSide } from '../lib/plates';

interface LivePlatesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Total weight in the set card (kg); null when empty/invalid. */
  weight: number | null;
  barWeight: number;
  plates: number[];
}

/** Plate calculator: which plates go on each side of the bar for the weight in the set card. */
export function LivePlatesSheet({ open, onOpenChange, weight, barWeight, plates }: LivePlatesSheetProps) {
  const result = open && weight != null && weight > 0 ? platesPerSide(weight, barWeight, plates) : null;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="flex flex-col gap-3">
        <SheetHeader>
          <SheetTitle>Schijven</SheetTitle>
          <SheetDescription>
            Totaalgewicht inclusief stang van {kg(barWeight)} kg.
          </SheetDescription>
        </SheetHeader>
        {result ? (
          <>
            <p data-testid="plates-per-side" className="font-display text-stepper font-bold text-text">
              Per kant: {formatPlates(result.perSide)}
            </p>
            {result.belowBar && (
              <p className="text-small text-muted">
                {kg(weight ?? 0)} kg is lichter dan de stang ({kg(barWeight)} kg).
              </p>
            )}
            {!result.exact && !result.belowBar && (
              <p data-testid="plates-nearest" className="text-small text-muted">
                {kg(weight ?? 0)} kg kan niet precies met deze schijven. Dichtstbijzijnde: {kg(result.achievable)} kg.
              </p>
            )}
          </>
        ) : (
          <p className="text-small text-muted">Vul eerst een gewicht in.</p>
        )}
      </SheetContent>
    </Sheet>
  );
}
