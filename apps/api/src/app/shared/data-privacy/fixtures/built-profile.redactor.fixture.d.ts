import type { RedactionNoteDto } from '@novu/application-generic';

/*
 * What a build of `@novu/application-generic` declares for a redactor exported without a `Redactor<T>` annotation:
 * the type is written inline as `import("…").Redactor<T>`. For the route check's fixtures.
 */

export declare class FixtureBuiltProfileDto {
  subscriberId: string;
  email?: string;
  redaction?: RedactionNoteDto;
}

export declare const FixtureBuiltProfileRedactor: import('@novu/application-generic').Redactor<FixtureBuiltProfileDto>;
