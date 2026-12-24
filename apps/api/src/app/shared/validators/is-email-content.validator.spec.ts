import { expect } from 'chai';
import Handlebars from 'handlebars';
import { isEmailContent } from './is-email-content.validator';

describe('isEmailContent', () => {
  const ast = JSON.parse(JSON.stringify(Handlebars.parse('{{name}}')));

  it('should accept strings', () => {
    expect(isEmailContent('<p>{{name}}</p>')).to.equal(true);
    expect(isEmailContent('')).to.equal(true);
  });

  it('should accept valid email blocks', () => {
    expect(
      isEmailContent([
        { type: 'text', content: 'Hello {{name}}', styles: { textAlign: 'center' } },
        { type: 'button', content: 'Open', url: 'https://example.com/{{id}}' },
        { type: 'text', content: 'No url', url: null, styles: null },
      ])
    ).to.equal(true);
    expect(isEmailContent([])).to.equal(true);
  });

  it('should reject a Handlebars AST', () => {
    expect(isEmailContent(ast)).to.equal(false);
  });

  it('should reject a Handlebars AST nested in a block', () => {
    expect(isEmailContent([{ type: 'text', content: ast }])).to.equal(false);
    expect(isEmailContent([{ type: 'button', content: 'Open', url: ast }])).to.equal(false);
  });

  it('should reject non-string, non-array values', () => {
    expect(isEmailContent(undefined)).to.equal(false);
    expect(isEmailContent(null)).to.equal(false);
    expect(isEmailContent(42)).to.equal(false);
    expect(isEmailContent({ content: 'hi' })).to.equal(false);
  });

  it('should reject malformed blocks', () => {
    expect(isEmailContent(['text'])).to.equal(false);
    expect(isEmailContent([null])).to.equal(false);
    expect(isEmailContent([[{ type: 'text', content: 'hi' }]])).to.equal(false);
    expect(isEmailContent([{ type: 'Program', content: 'hi' }])).to.equal(false);
    expect(isEmailContent([{ type: 'text' }])).to.equal(false);
    expect(isEmailContent([{ type: 'text', content: 'hi', styles: { textAlign: 'justify' } }])).to.equal(false);
    expect(isEmailContent([{ type: 'text', content: 'hi', styles: [] }])).to.equal(false);
  });
});
