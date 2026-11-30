import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/PageHeader';
import { TrainingCalendar } from '../components/TrainingCalendar';

/** `/kalender`: month overview of training days, opened from the Home "Deze week" card. */
export function CalendarPage() {
  return (
    <div>
      <PageHeader title="Kalender" backTo="/" />
      <TrainingCalendar from="/kalender" showStats />
      <div className="px-4 pb-4">
        <Link
          to="/progress?tab=overview"
          className="inline-flex h-touch items-center text-small font-medium text-accent underline-offset-4 hover:underline"
        >
          Bekijk trend
        </Link>
      </div>
    </div>
  );
}
