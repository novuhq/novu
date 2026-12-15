import { Button } from '../../../button';
import { FilterLoadError as FilterLoadErrorProps } from '../types';

/** In place of a filter's options when they couldn't be loaded, with a way to try again. */
export function FilterLoadError({ message, onRetry }: FilterLoadErrorProps) {
  return (
    <div className="flex flex-col items-center gap-2 p-4" role="alert">
      <span className="text-xs text-neutral-400">{message}</span>
      <Button variant="secondary" mode="outline" size="2xs" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
