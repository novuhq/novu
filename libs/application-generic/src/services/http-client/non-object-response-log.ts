/**
 * The text around the URL in the message of `ACTION_STEP_NON_OBJECT_RESPONSE`. Hide finds the URL to mask by this text
 * (`replaceUrlInMessage`), in the logs stored before too: when it changes, logs with the old one show the URL's values
 * unless the old text stays recognized.
 */
const BEFORE_URL = 'The endpoint at "';
const AFTER_URL = '" returned a non-object response (type: ';

export type NonObjectResponseLog = { message: string; url: string; receivedType: string };

/** What an HTTP request step logs when the endpoint answers with something other than a JSON object. */
export function buildNonObjectResponseLog(url: string, receivedType: string): NonObjectResponseLog {
  return {
    message: `${BEFORE_URL}${url}${AFTER_URL}${receivedType}). Subsequent steps that reference this step's output may fail because the framework expects a JSON object. Configure the endpoint to return a JSON object to avoid this issue.`,
    url,
    receivedType,
  };
}

/** The message with the URL it quotes replaced, or undefined when it isn't the message of a `NonObjectResponseLog`. */
export function replaceUrlInMessage(message: string, replace: (url: string) => string): string | undefined {
  const urlEnd = message.lastIndexOf(AFTER_URL);

  if (!message.startsWith(BEFORE_URL) || urlEnd < BEFORE_URL.length) {
    return undefined;
  }

  return `${BEFORE_URL}${replace(message.slice(BEFORE_URL.length, urlEnd))}${message.slice(urlEnd)}`;
}
