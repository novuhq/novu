/**
 * @vitest-environment jsdom
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HighlightedCode } from './highlighted-code';
import { buildInboxSnippet, type InboxSnippetInput, MANUAL_SETUP_FRAMEWORKS } from './manual-setup-frameworks';

const input: InboxSnippetInput = {
  applicationIdentifier: 'cGY4FPjq5VtT',
  subscriberId: '6838227ab3',
  identity: {
    kind: 'subscriberId',
    jsxProp: (subscriberId) => `subscriberId="${subscriberId}"`,
    objectProp: "subscriber: 'YOUR_SUBSCRIBER_ID',",
  },
};

describe('HighlightedCode', () => {
  it.each(MANUAL_SETUP_FRAMEWORKS)('colors the $label code and makes the filled-in keys stand out', (framework) => {
    const { code, filledValues } = buildInboxSnippet(framework.id, input);
    const html = renderToStaticMarkup(
      <HighlightedCode fileName={framework.fileName} code={code} filledValues={filledValues} />
    );
    const element = document.createElement('div');
    element.innerHTML = html;
    const colors = new Set([...html.matchAll(/color:(#\w+)/g)].map(([, color]) => color));

    // The text is the exact code, so it can also be selected and copied by hand.
    expect(element.textContent).toBe(code);
    expect(colors.size).toBeGreaterThanOrEqual(5);

    for (const value of filledValues) {
      expect(html).toContain(`<span class="font-medium text-white">${value}</span>`);
    }
  });
});
