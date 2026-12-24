import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const CANARY = '__novuPreviewEmailAstInjection';
const CONTENT_VALIDATION_MESSAGE = 'content must be a string or an array of email blocks';

/*
 * Shape of the 2026-11-19 incident payload: a Handlebars Program AST sent as `content`.
 * The NumberLiteral value is emitted verbatim into the compiled template function by vulnerable
 * handlebars versions, so the canary flips only if the AST ever reaches `handlebars.compile()`.
 */
function buildIncidentAst() {
  return {
    type: 'Program',
    body: [
      {
        type: 'MustacheStatement',
        escaped: true,
        path: 0,
        params: [{ type: 'NumberLiteral', value: `(globalThis.${CANARY} = true)`, original: 1 }],
        hash: undefined,
        strip: { open: false, close: false },
        loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
      },
    ],
    strip: {},
  };
}

function buildRenderableAst() {
  return {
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
}

describe('Preview email - /v1/content-templates/preview/email (POST) #novu-v0', () => {
  let session: UserSession;
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  it('should generate preview html email', async () => {
    const {
      body: {
        data: { html, subject },
      },
    } = await session.testAgent.post(`/v1/content-templates/preview/email`).send({
      contentType: 'editor',
      content: [{ type: 'text', content: 'test {{test}} test' }],
      payload: { test: 'test' },
      subject: 'test {{test}} test',
    });

    expect(html).to.contain('test test test');
    expect(subject).to.contain('test test test');
  });
});

describe('Preview email content validation - /v1/content-templates/preview/email (POST) #novu-v2', () => {
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    delete (globalThis as Record<string, unknown>)[CANARY];
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[CANARY];
  });

  async function previewEmail(body: Record<string, unknown>) {
    return session.testAgent.post(`/v1/content-templates/preview/email`).send({
      payload: {},
      subject: 'subject',
      ...body,
    });
  }

  it('should render custom html string content', async () => {
    const { status, body } = await previewEmail({
      contentType: 'customHtml',
      content: '<p>Hello {{name}}</p>',
      payload: { name: 'Ada' },
    });

    expect(status).to.equal(201);
    expect(body.data.html).to.contain('<p>Hello Ada</p>');
  });

  it('should reject the incident Handlebars AST payload as content with 400', async () => {
    const { status, body } = await previewEmail({
      contentType: 'customHtml',
      content: buildIncidentAst(),
    });

    expect(status).to.equal(400);
    expect(body.message).to.equal(CONTENT_VALIDATION_MESSAGE);
    expect((globalThis as Record<string, unknown>)[CANARY]).to.equal(undefined);
  });

  it('should reject a renderable Handlebars AST as content with 400', async () => {
    const { status, body } = await previewEmail({
      contentType: 'customHtml',
      content: buildRenderableAst(),
    });

    expect(status).to.equal(400);
    expect(body.message).to.equal(CONTENT_VALIDATION_MESSAGE);
    expect(JSON.stringify(body)).not.to.contain('rendered from ast');
  });

  it('should reject a Handlebars AST nested in an editor block with 400', async () => {
    const { status, body } = await previewEmail({
      contentType: 'editor',
      content: [{ type: 'text', content: buildIncidentAst() }],
    });

    expect(status).to.equal(400);
    expect(body.message).to.equal(CONTENT_VALIDATION_MESSAGE);
    expect((globalThis as Record<string, unknown>)[CANARY]).to.equal(undefined);
  });

  it('should reject a Handlebars AST as an editor block url with 400', async () => {
    const { status, body } = await previewEmail({
      contentType: 'editor',
      content: [{ type: 'button', content: 'Click', url: buildIncidentAst() }],
    });

    expect(status).to.equal(400);
    expect(body.message).to.equal(CONTENT_VALIDATION_MESSAGE);
    expect((globalThis as Record<string, unknown>)[CANARY]).to.equal(undefined);
  });

  it('should reject editor blocks with an unknown type with 400', async () => {
    const { status, body } = await previewEmail({
      contentType: 'editor',
      content: [{ type: 'Program', content: 'text' }],
    });

    expect(status).to.equal(400);
    expect(body.message).to.equal(CONTENT_VALIDATION_MESSAGE);
  });

  it('should reject a missing content with 400', async () => {
    const { status, body } = await previewEmail({ contentType: 'customHtml' });

    expect(status).to.equal(400);
    expect(body.message).to.equal(CONTENT_VALIDATION_MESSAGE);
  });

  it('should reject a Handlebars AST as subject before compiling it', async () => {
    const { status } = await previewEmail({
      contentType: 'customHtml',
      content: '<p>hi</p>',
      subject: buildIncidentAst(),
    });

    expect(status).to.equal(422);
    expect((globalThis as Record<string, unknown>)[CANARY]).to.equal(undefined);
  });

  it('should reject an unknown contentType with 400', async () => {
    const { status } = await previewEmail({
      contentType: 'ast',
      content: '<p>hi</p>',
    });

    expect(status).to.equal(400);
  });
});
