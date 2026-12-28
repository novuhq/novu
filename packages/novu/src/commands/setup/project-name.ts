import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sanitizeCliAuthProjectName } from '@novu/shared';

/**
 * The name of the project in `directory`, for the dashboard's sign-in screens: the `name` of its `package.json`,
 * or the folder's name. Gives nothing when neither is a plain name the dashboard would show.
 */
export function resolveProjectName(directory: string): string | undefined {
  return sanitizeCliAuthProjectName(readPackageName(directory)) ?? sanitizeCliAuthProjectName(basename(directory));
}

function readPackageName(directory: string): string | undefined {
  try {
    const { name } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));

    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined;
  }
}
