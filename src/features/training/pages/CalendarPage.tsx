import { PageHeader } from '@/components/PageHeader';
import { TrainingCalendar } from '../components/TrainingCalendar';

/** `/kalender`: month overview of training days, opened from the Home "Deze week" card. */
export function CalendarPage() {
  return (
    <div>
      <PageHeader title="Kalender" backTo="/" />
      <TrainingCalendar from="/kalender" showStats />
    </div>
  );
}
