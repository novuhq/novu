import { RiKey2Line } from 'react-icons/ri';
import { TableCell, TableRow } from '@/components/primitives/table';
import { TimeDisplayHoverCard } from '@/components/time-display-hover-card';
import TruncatedText from '@/components/truncated-text';
import { formatDateSimple } from '@/utils/format-date';
import { RequestLog } from '../../types/logs';
import { formatApiKeyEnding } from './api-key-ending';
import { HttpStatusBadge } from './http-status-badge';
import { MethodBadge } from './method-badge';

type LogsTableRowProps = {
  log: RequestLog;
  onClick?: (log: RequestLog) => void;
  isSelected?: boolean;
};

export function LogsTableRow({ log, onClick, isSelected }: LogsTableRowProps) {
  const apiKeyEnding = formatApiKeyEnding(log.apiKeyLast4);

  return (
    <TableRow
      className={`cursor-pointer hover:bg-neutral-50 ${isSelected ? 'bg-subtle' : ''}`}
      onClick={() => onClick?.(log)}
    >
      <TableCell className="px-2 py-1.5">
        <div className="flex items-center gap-2">
          <HttpStatusBadge statusCode={log.statusCode} className="block min-w-0 truncate leading-5" />
          <MethodBadge method={log.method} className="shrink-0" />
          {/* The path fills the free width. The status label shrinks only when the path is at its minimum width. */}
          <TruncatedText className="text-fg-subtle font-code text-label-xsmall-plus min-w-16 flex-1 basis-16">
            {log.path}
          </TruncatedText>
          {apiKeyEnding && (
            <span
              className="text-fg-muted font-code text-label-xsmall-plus ml-auto flex shrink-0 items-center gap-1"
              title={`Secret key ending in ${apiKeyEnding}`}
            >
              <RiKey2Line className="size-3" />
              {apiKeyEnding}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell className="text-fg-muted text-label-xsmall-plus font-code w-[200px] px-2 py-1.5">
        <TimeDisplayHoverCard date={new Date(log.createdAt)} className="block w-full text-right">
          {formatDateSimple(log.createdAt, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          })}
        </TimeDisplayHoverCard>
      </TableCell>
    </TableRow>
  );
}
