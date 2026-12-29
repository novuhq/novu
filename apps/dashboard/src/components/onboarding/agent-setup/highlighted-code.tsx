import { Highlight, type PrismTheme } from 'prism-react-renderer';
import { languageOfFile, splitAtFilledValues } from './manual-setup-frameworks';

const TEXT_COLOR = '#f9fafb';

// The colors of the dark theme in `primitives/code-block.tsx`.
const DARK_CODE_THEME: PrismTheme = {
  plain: { color: TEXT_COLOR },
  styles: [
    { types: ['punctuation', 'operator'], style: { color: '#ffffffb8' } },
    { types: ['keyword'], style: { color: '#bb9af7' } },
    { types: ['string', 'attr-value'], style: { color: '#49d18a' } },
    { types: ['attr-name', 'property'], style: { color: '#9cdcfe' } },
    { types: ['function', 'tag'], style: { color: '#1bc6f2' } },
    { types: ['class-name', 'maybe-class-name', 'builtin'], style: { color: '#ffcb6b' } },
    { types: ['number', 'boolean'], style: { color: '#f7d025' } },
    { types: ['comment'], style: { color: '#8b949e' } },
    // Code inside a tag, as in `routerPush={...}`, is not part of the tag.
    { types: ['script'], style: { color: TEXT_COLOR } },
  ],
};

/** The code of a file in color. The values Novu filled in stand out in white. */
export function HighlightedCode({
  fileName,
  code,
  filledValues,
}: {
  fileName: string;
  code: string;
  filledValues: string[];
}) {
  return (
    <Highlight code={code} language={languageOfFile(fileName)} theme={DARK_CODE_THEME}>
      {({ tokens: lines, getTokenProps }) => (
        <pre className="font-code min-w-0 flex-1 whitespace-pre" style={DARK_CODE_THEME.plain}>
          {lines.map((line, lineIndex) => (
            // The lines and the tokens of a file are never reordered.
            <span key={lineIndex}>
              {lineIndex > 0 ? '\n' : null}
              {line.map((token, tokenIndex) => (
                <span key={tokenIndex} style={getTokenProps({ token }).style}>
                  {splitAtFilledValues(token.empty ? '' : token.content, filledValues).map((segment, index) =>
                    segment.isFilled ? (
                      <span key={index} className="font-medium text-white">
                        {segment.text}
                      </span>
                    ) : (
                      segment.text
                    )
                  )}
                </span>
              ))}
            </span>
          ))}
        </pre>
      )}
    </Highlight>
  );
}
