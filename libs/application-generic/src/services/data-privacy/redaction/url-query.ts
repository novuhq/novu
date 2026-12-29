import { HIDDEN_VALUE } from '@novu/shared';

/**
 * The URL with `••••••` as the value of each query parameter `hides` returns true for, by its decoded name. A parameter
 * without `=` may itself be a value, so it's hidden whole. An empty value stays.
 */
export function hideQueryValues(url: string, hides: (name: string) => boolean): string {
  const queryStart = url.indexOf('?');

  if (queryStart < 0) {
    return url;
  }

  const parameters = url
    .slice(queryStart + 1)
    .split('&')
    .map((parameter) => {
      const [name, value] = splitOnce(parameter, '=');

      if (parameter === '' || value === '' || !hides(decodeQueryName(name))) {
        return parameter;
      }

      return value === undefined ? HIDDEN_VALUE : `${name}=${HIDDEN_VALUE}`;
    });

  return `${url.slice(0, queryStart + 1)}${parameters.join('&')}`;
}

/** `email=a=b` → `['email', 'a=b']`; `flag` → `['flag', undefined]`. */
function splitOnce(parameter: string, separator: string): [string, string | undefined] {
  const index = parameter.indexOf(separator);

  return index < 0 ? [parameter, undefined] : [parameter.slice(0, index), parameter.slice(index + 1)];
}

function decodeQueryName(name: string): string {
  try {
    return decodeURIComponent(name.replaceAll('+', ' '));
  } catch {
    return name;
  }
}
