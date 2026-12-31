import type { IAuditEvent, IAuditEventChange } from '@novu/shared';
import { Fragment, useId, useMemo, useState } from 'react';
import type { IconType } from 'react-icons';
import {
  RiArrowDownSLine,
  RiDatabase2Line,
  RiInformationLine,
  RiLockLine,
  RiRouteFill,
  RiSettingsLine,
} from 'react-icons/ri';
import { cn } from '@/utils/ui';
import {
  type ChangedFieldGroup,
  type ChangedFieldRow,
  type ChangeValueText,
  changedFieldGroupsOf,
  partsShownOf,
} from './audit-changed-fields';
import { MoreItems } from './audit-show-more';

const GROUP_ICONS: Record<ChangedFieldGroup['kind'], IconType> = {
  workflow: RiInformationLine,
  step: RiRouteFill,
  preferences: RiSettingsLine,
  payloadSchema: RiDatabase2Line,
  all: RiInformationLine,
};

type Side = 'before' | 'after';

// The value before reads on red, the value after on green, as a diff does; the text stays readable on both.
const CHIP_TONE: Record<Side, string> = {
  before: 'bg-error-lighter text-fg-subtle',
  after: 'bg-success-lighter text-fg-base',
};

/**
 * What changed, field by field. A workflow's changes come in parts (the workflow, each step, preferences, the payload
 * schema), each one folding away, and two of them show before "Show N more"; any other event's changes are one plain
 * list.
 */
export function AuditChangedFieldLines({
  changes,
  event,
  showAllParts = false,
}: {
  changes: IAuditEventChange[];
  event: Pick<IAuditEvent, 'resource' | 'details'>;
  /** A save shows all its parts: the Saves section has the one "Show more" for all of them. */
  showAllParts?: boolean;
}) {
  const groups = useMemo(() => changedFieldGroupsOf(changes, event), [changes, event]);
  // Any part but the workflow's own is headed even when nothing else changed: "Email" alone wouldn't say what it is.
  const hasParts = groups.some(({ kind }) => kind !== 'workflow' && kind !== 'all');

  if (!hasParts) {
    return <ChangedFieldRows rows={groups[0]?.rows ?? []} />;
  }

  const { shown, rest, restFields } = partsShownOf(groups, showAllParts);

  return (
    <div className="flex flex-col">
      {/* The first part shows its changes; the others fold to their name and count until opened. */}
      {shown.map((group, index) => (
        <ChangedFieldPart key={group.key} group={group} isFirst={index === 0} defaultOpen={index === 0} />
      ))}
      {rest.length > 0 && (
        <MoreItems
          label={
            <>
              Show {rest.length} more{' '}
              <span className="text-fg-muted">
                · {restFields} {restFields === 1 ? 'field' : 'fields'}
              </span>
            </>
          }
        >
          {rest.map((group) => (
            <ChangedFieldPart key={group.key} group={group} isFirst={false} defaultOpen={false} />
          ))}
        </MoreItems>
      )}
    </div>
  );
}

function ChangedFieldPart({
  group,
  isFirst,
  defaultOpen,
}: {
  group: ChangedFieldGroup;
  isFirst: boolean;
  defaultOpen: boolean;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const regionId = useId();
  const Icon = GROUP_ICONS[group.kind];
  // Every step ends with its type, written as the workflow's code writes it: `chat`, `email`, `in-app`.
  const stepTypeTag = group.kind === 'step' && group.stepType ? group.stepType.replace(/_/g, '-') : undefined;

  return (
    <div className={cn(!isFirst && 'border-base border-t')}>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        aria-controls={regionId}
        className="bg-subtle/70 hover:bg-subtle flex min-h-8 w-full items-center gap-1.5 py-1.5 pl-2.5 pr-3 text-left transition-colors duration-150 ease-out motion-reduce:transition-none"
      >
        <RiArrowDownSLine
          aria-hidden
          className={cn(
            'text-fg-muted size-4 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none',
            !isOpen && '-rotate-90'
          )}
        />
        <Icon aria-hidden className="text-fg-muted size-3.5 shrink-0" />
        {group.kind === 'step' && <span className="text-fg-muted text-label-xsmall-plus shrink-0">Step</span>}
        <span className="text-fg-base text-label-xsmall-plus truncate">{group.title}</span>
        {stepTypeTag && (
          <span className="font-code text-fg-muted border-base bg-base text-label-xsmall-plus shrink-0 rounded-[4px] border px-1 tracking-[-0.24px]">
            {stepTypeTag}
          </span>
        )}
        {group.status && (
          <span
            className={cn(
              'text-label-xsmall-plus shrink-0 rounded-full px-1.5 py-px',
              group.status === 'removed' ? 'bg-error-lighter text-error-base' : 'bg-success-lighter text-success-base'
            )}
          >
            {group.status === 'removed' ? 'Removed' : 'Added'}
          </span>
        )}
        <span className="text-fg-muted text-paragraph-xsmall ml-auto shrink-0 tabular-nums">{group.rows.length}</span>
      </button>
      {/* Folds by its own height, so the parts below slide up rather than jump. The grid clips the lines, not their
          row: mid-animation Chrome sizes the row shorter than the grid, and clipping at the row would show an empty
          band above the next part. */}
      <div
        className={cn(
          'grid overflow-hidden transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none',
          isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        )}
      >
        {/* A folded part takes no focus and is hidden from screen readers, as if it weren't there. */}
        <div id={regionId} className="min-h-0" inert={!isOpen}>
          <ChangedFieldRows rows={group.rows} />
        </div>
      </div>
    </div>
  );
}

function ChangedFieldRows({ rows }: { rows: ChangedFieldRow[] }) {
  return (
    <ul className="divide-neutral-100 divide-y">
      {rows.map((row) => (
        <ChangedFieldRowView key={row.field} row={row} />
      ))}
    </ul>
  );
}

function ChangedFieldRowView({ row }: { row: ChangedFieldRow }) {
  const hasValues = !row.isSecret && !row.isOmitted;
  const isStacked = hasValues && (isLongValue(row.before) || isLongValue(row.after));

  return (
    <li className="grid min-h-9 grid-cols-[148px_minmax(0,1fr)] items-baseline gap-x-3 py-2 pl-3.5 pr-3">
      <span className="text-fg-muted text-paragraph-xsmall break-words">
        {row.name}
        {row.path && (
          <>
            {' '}
            <FieldPath path={row.path} />
          </>
        )}
      </span>
      <div className="min-w-0">
        {row.isSecret && <SecretChanged />}
        {row.isOmitted && <OmittedChange />}
        {hasValues && !isStacked && <InlineChange row={row} />}
        {isStacked && <StackedChange row={row} />}
      </div>
    </li>
  );
}

/** A field's path, which wraps after a dot rather than inside a key: `customer.` then `address.city`. */
function FieldPath({ path }: { path: string }) {
  const parts = path.split('.');

  return (
    <span className="font-code text-label-xsmall-plus tracking-[-0.24px]">
      {parts.map((part, index) => (
        // A path's parts can repeat, so each is keyed by its place.
        <Fragment key={index}>
          {part}
          {index < parts.length - 1 && (
            <>
              .<wbr />
            </>
          )}
        </Fragment>
      ))}
    </span>
  );
}

function SecretChanged() {
  return (
    <span className="text-fg-subtle text-paragraph-xsmall inline-flex items-baseline gap-1">
      <RiLockLine aria-hidden className="text-fg-muted mt-px size-3.5 shrink-0 self-start" />
      <span>
        changed <span className="text-fg-muted">· values are never kept</span>
      </span>
    </span>
  );
}

/** A field a save kept only by name: the save changed more than its values can hold. */
function OmittedChange() {
  return (
    <span className="text-fg-subtle text-paragraph-xsmall">
      changed <span className="text-fg-muted">· values not kept, the save was too large</span>
    </span>
  );
}

function InlineChange({ row }: { row: ChangedFieldRow }) {
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1">
      <ChangeValue value={row.before} items={row.beforeItems} side="before" />
      <span className="text-fg-disabled">
        <span aria-hidden>→</span>
        <span className="sr-only">changed to</span>
      </span>
      <ChangeValue value={row.after} items={row.afterItems} side="after" />
      {row.isCut && <CutMark />}
    </span>
  );
}

function ChangeValue({ value, items, side }: { value: ChangeValueText; items?: string[]; side: Side }) {
  if (value.text === undefined) {
    return <span className="text-fg-disabled text-paragraph-xsmall">—</span>;
  }

  if (items?.length === 0) {
    return <span className="text-fg-muted text-paragraph-xsmall italic">empty list</span>;
  }

  if (items) {
    return (
      <span className="inline-flex flex-wrap gap-1">
        {items.map((item, index) => (
          <Chip key={`${item}-${index}`} side={side}>
            {item}
          </Chip>
        ))}
      </span>
    );
  }

  return <Chip side={side}>{value.text === '' ? '""' : value.text}</Chip>;
}

function Chip({ side, children }: { side: Side; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'font-code text-label-xsmall-plus rounded-[4px] px-1 py-px tracking-[-0.24px] wrap-anywhere [box-decoration-break:clone]',
        CHIP_TONE[side]
      )}
    >
      {children}
    </span>
  );
}

/** A long or many-line change: the value before, then the value after, each from its start until "Show more". */
function StackedChange({ row }: { row: ChangedFieldRow }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ValueBlock value={row.before} side="before" />
      <ValueBlock value={row.after} side="after" />
      {row.isCut && <CutMark />}
    </div>
  );
}

function ValueBlock({ value, side }: { value: ChangeValueText; side: Side }) {
  const [isExpanded, setIsExpanded] = useState(false);

  if (value.text === undefined) {
    return <span className="text-fg-disabled text-paragraph-xsmall">—</span>;
  }

  const isLong = value.preview !== undefined;
  const shown = isLong && !isExpanded ? `${value.preview}…` : value.text;

  return (
    <div
      className={cn(
        'font-code text-label-xsmall-plus min-w-0 whitespace-pre-wrap rounded-[6px] px-2 py-1.5 tracking-[-0.24px] wrap-anywhere',
        CHIP_TONE[side]
      )}
    >
      <span key={String(isExpanded)} className="animate-in fade-in-0 duration-150 ease-out motion-reduce:animate-none">
        {shown === '' ? '""' : shown}
      </span>
      {isLong && (
        <button
          type="button"
          onClick={() => setIsExpanded((expanded) => !expanded)}
          aria-expanded={isExpanded}
          className="text-fg-muted hover:text-fg-subtle text-label-xsmall-plus ml-1.5 font-sans tracking-normal underline decoration-transparent underline-offset-[3px] transition duration-150 ease-out hover:decoration-current motion-reduce:transition-none"
        >
          {isExpanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/** A change whose long value the log cut, as every value past 4,000 characters is. */
function CutMark() {
  return (
    <span
      className="text-fg-muted text-paragraph-xsmall font-sans"
      title="The log keeps only the start of a long value."
    >
      (cut)
    </span>
  );
}

function isLongValue(value: ChangeValueText): boolean {
  return value.preview !== undefined || Boolean(value.text?.includes('\n'));
}
