import { when } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';

/** A step's raw results, a JSON string, follow Payloads as step data. An empty one has nothing to hide, so it stays. */
export function stepDataJson<P>() {
  return when<string | null | undefined, P>((raw) => raw !== '', { block: DataClassEnum.STEP_DATA, json: true });
}
