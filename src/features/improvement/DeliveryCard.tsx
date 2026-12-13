import { MessageSquareQuote } from 'lucide-react';
import { Card, CardHeader } from '../../components/ui/Card';
import { DELIVERY_MIN_CASES, DELIVERY_RECENT, deliveryTrend } from '../../domain/delivery';
import { useData } from '../../state/DataProvider';

/**
 * How you came across, case after case: the delivery rating each live case leaves behind, newest first, with the average beside it.
 *
 * Five numbers and an average, drawn as numbers. A live case is the only thing that carries a delivery rating and a member can start
 * four in a day, so there is never much here; a line or a curve through a handful of points would draw more data than exists
 * (issue #257). Nothing stands in for the block below three rated cases.
 */
export function DeliveryCard() {
  const { cases } = useData();
  const trend = deliveryTrend(cases);
  if (trend.count < DELIVERY_MIN_CASES) return null;
  return (
    <Card strip="lilac" aria-labelledby="delivery-title">
      <CardHeader
        titleId="delivery-title"
        title="Delivery"
        subtitle="How you came across in your live cases: answer first, tight, signposted, landing on the so what."
        icon={<MessageSquareQuote className="size-4" />}
      />
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <p className="eyebrow">Last {Math.min(DELIVERY_RECENT, trend.recent.length)}, newest first</p>
          <ul className="mt-2 flex gap-2" aria-label="Your most recent delivery ratings, newest first">
            {trend.recent.map((r, i) => (
              <li
                key={i}
                className="flex size-10 items-center justify-center rounded-xl border-2 border-ink/80 bg-lilac-soft text-lg font-bold text-ink"
              >
                {r}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="eyebrow">Average of {trend.count}</p>
          <p className="mt-1 text-3xl font-extrabold text-ink">{trend.average}</p>
        </div>
      </div>
    </Card>
  );
}
