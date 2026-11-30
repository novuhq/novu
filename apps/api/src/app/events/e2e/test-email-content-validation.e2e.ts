import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Test email content validation - /v1/events/test/email (POST) #novu-v2', () => {
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  const handlebarsAst = {
    type: 'Program',
    body: [
      {
        type: 'ContentStatement',
        original: 'rendered from ast',
        value: 'rendered from ast',
        loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 17 } },
      },
    ],
    strip: {},
  };

  async function sendTestEmail(content: unknown, contentType = 'customHtml') {
    return session.testAgent.post('/v1/events/test/email').send({
      contentType,
      content,
      payload: {},
      subject: 'subject',
      to: 'test@example.com',
    });
  }

  it('should reject a Handlebars AST as content', async () => {
    const { status, body } = await sendTestEmail(handlebarsAst);

    expect(status).to.equal(422);
    expect(JSON.stringify(body)).to.contain('content must be a string or an array of email blocks');
  });

  it('should reject a Handlebars AST nested in an editor block', async () => {
    const { status, body } = await sendTestEmail([{ type: 'text', content: handlebarsAst }], 'editor');

    expect(status).to.equal(422);
    expect(JSON.stringify(body)).to.contain('content must be a string or an array of email blocks');
  });
});
