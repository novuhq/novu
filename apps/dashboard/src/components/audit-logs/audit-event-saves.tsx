import type { IAuditEvent } from '@novu/shared';
import { cn } from '@/utils/ui';
import { AuditChangedFieldLines } from './audit-changed-field-lines';
import { type AuditSaveItem, type AuditSavesView, savesShownOf } from './audit-event-saves-view';
import { MoreItems } from './audit-show-more';

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/**
 * A merged update's saves, in the order they were made, each with the fields it changed; or that they weren't kept,
 * for a merged update recorded before they were. The first saves always show; the others wait behind "Show N more".
 */
export function AuditEventSaves({
  view,
  event,
}: {
  view: Exclude<AuditSavesView, { kind: 'none' }>;
  event: Pick<IAuditEvent, 'resource' | 'details'>;
}) {
  if (view.kind === 'not-kept') {
    return (
      <p className="text-paragraph-xsmall text-fg-muted px-3.5 py-2.5">
        This update was recorded before each save was kept, so only the net change of its {view.count} saves shows.
      </p>
    );
  }

  const { saves } = view;
  const firstDay = DAY.format(new Date(saves[0].occurredAt));
  const { shown, rest } = savesShownOf(saves);

  return (
    <div className="flex flex-col">
      <SaveList saves={shown} from={0} firstDay={firstDay} event={event} />
      {rest.length > 0 && (
        <MoreItems label={`Show ${rest.length} more ${rest.length === 1 ? 'save' : 'saves'}`}>
          <SaveList
            saves={rest}
            from={shown.length}
            firstDay={firstDay}
            event={event}
            className="border-base border-t"
          />
        </MoreItems>
      )}
    </div>
  );
}

function SaveList({
  saves,
  from,
  firstDay,
  event,
  className,
}: {
  saves: AuditSaveItem[];
  /** How many saves come before these, so each one keeps its number. */
  from: number;
  firstDay: string;
  event: Pick<IAuditEvent, 'resource' | 'details'>;
  className?: string;
}) {
  return (
    <ol start={from + 1} className={cn('divide-base divide-y', className)}>
      {saves.map((save, index) => {
        const date = new Date(save.occurredAt);
        const day = DAY.format(date);

        return (
          <li key={save.id}>
            <div className="text-paragraph-xsmall text-fg-muted flex flex-wrap items-baseline gap-x-1.5 pl-3.5 pr-3 pt-2.5">
              <span className="text-fg-subtle text-label-xsmall-plus">Save {from + index + 1}</span>
              <span>·</span>
              <span className="font-code text-label-xsmall-plus tracking-[-0.24px]">
                {day === firstDay ? TIME.format(date) : `${day} ${TIME.format(date)}`}
              </span>
              {save.browser && (
                <>
                  <span>·</span>
                  <span>{save.browser}</span>
                </>
              )}
            </div>
            {/* A save shows all its parts: the Saves section has the one "Show more" for all of them. */}
            <AuditChangedFieldLines changes={save.changes} event={event} showAllParts />
          </li>
        );
      })}
    </ol>
  );
}
