import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Preview sms - /v1/content-templates/preview/sms (POST) #novu-v0', () => {
  let session: UserSession;
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  it('should generate preview sms content', async () => {
    const {
      body: {
        data: { content },
      },
    } = await session.testAgent.post(`/v1/content-templates/preview/sms`).send({
      content: 'Hello {{test}}',
      payload: { test: 'sms payload' },
      subject: 'test {{test}} test',
    });

    expect(content.includes('Hello sms payload')).true;
  });
});

describe('Preview chat - /v1/content-templates/preview/chat (POST)', () => {
  let session: UserSession;
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  it('should generate preview chat content', async () => {
    const {
      body: {
        data: { content },
      },
    } = await session.testAgent.post(`/v1/content-templates/preview/chat`).send({
      content: 'Hello {{test}}',
      payload: { test: 'chat payload' },
      subject: 'test {{test}} test',
    });

    expect(content.includes('Hello chat payload')).true;
  });
});

describe('Preview push - /v1/content-templates/preview/push (POST)', () => {
  let session: UserSession;
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  it('should generate preview push content', async () => {
    const {
      body: {
        data: { content },
      },
    } = await session.testAgent.post(`/v1/content-templates/preview/push`).send({
      content: 'Hello {{test}}',
      payload: { test: 'push payload' },
      subject: 'test {{test}} test',
    });

    expect(content.includes('Hello push payload')).true;
  });
});

const EMAIL_PREVIEW_BODY = {
  contentType: 'customHtml',
  content: '<p>Hello {{test}}</p>',
  payload: { test: 'email payload' },
  subject: 'Subject {{test}}',
};

describe('Preview v1 templates disabled - /v1/content-templates/preview/* (POST)', () => {
  const FLAG = 'IS_V1_CONTENT_TEMPLATES_PREVIEW_DISABLED';
  const savedFlag = process.env[FLAG];
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  afterEach(() => {
    if (savedFlag === undefined) {
      delete process.env[FLAG];
    } else {
      process.env[FLAG] = savedFlag;
    }
  });

  it('should reject v1 previews when the flag is on for the organization', async () => {
    process.env[FLAG] = 'true';

    for (const channel of ['sms', 'chat', 'push', 'in-app']) {
      const { status, body } = await session.testAgent.post(`/v1/content-templates/preview/${channel}`).send({
        content: 'Hello {{test}}',
        payload: { test: 'payload' },
      });

      expect(status, channel).to.equal(403);
      expect(body.message).to.include('Legacy (v1) template previews are disabled');
    }

    const { status, body } = await session.testAgent
      .post(`/v1/content-templates/preview/email`)
      .send(EMAIL_PREVIEW_BODY);

    expect(status, 'email').to.equal(403);
    expect(body.message).to.include('Legacy (v1) template previews are disabled');
  });

  it('should keep v1 previews working when the flag is off', async () => {
    process.env[FLAG] = 'false';

    const {
      body: {
        data: { content },
      },
    } = await session.testAgent.post(`/v1/content-templates/preview/sms`).send({
      content: 'Hello {{test}}',
      payload: { test: 'sms payload' },
    });

    expect(content).to.include('Hello sms payload');

    const {
      body: {
        data: { html, subject },
      },
    } = await session.testAgent.post(`/v1/content-templates/preview/email`).send(EMAIL_PREVIEW_BODY);

    expect(html).to.include('Hello email payload');
    expect(subject).to.equal('Subject email payload');
  });
});
