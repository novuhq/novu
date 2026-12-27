import { type ContentPart, MessageRole } from '@novu/thalamus';
import { expect } from 'chai';
import type { StoredAttachment } from '../conversation-runtime/conversation/agent-attachment-storage.service';
import {
  applyUserContentToLatestUserTurn,
  buildUserMessageContent,
  isBlankTurn,
  preserveMediaThroughThalamusPacking,
} from './build-user-message-content';

function attachment(overrides: Partial<StoredAttachment> = {}): StoredAttachment {
  return {
    type: 'image',
    name: 'photo.png',
    mimeType: 'image/png',
    size: 1024,
    storageKey: 'org/env/agents/conv/msg/0-photo.png',
    ...overrides,
  };
}

describe('buildUserMessageContent', () => {
  const getBytes = async () => Buffer.from('hello');

  it('returns the plain text when there are no attachments', async () => {
    const content = await buildUserMessageContent({ userMessageText: 'hi', getBytes });

    expect(content).to.equal('hi');
  });

  it('returns the plain text when the attachment list is empty', async () => {
    const content = await buildUserMessageContent({ userMessageText: 'hi', attachments: [], getBytes });

    expect(content).to.equal('hi');
  });

  it('emits an image part before the text part for a whitelisted image', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'what is this?',
      attachments: [attachment()],
      getBytes,
    });

    expect(content).to.deep.equal([
      { type: 'image', data: Buffer.from('hello').toString('base64'), mediaType: 'image/png' },
      { type: 'text', text: 'what is this?' },
    ]);
  });

  it('emits a file part with the name for a PDF', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'summarize',
      attachments: [attachment({ type: 'file', name: 'report.pdf', mimeType: 'application/pdf' })],
      getBytes,
    });

    expect(content).to.deep.equal([
      {
        type: 'file',
        data: Buffer.from('hello').toString('base64'),
        mediaType: 'application/pdf',
        name: 'report.pdf',
      },
      { type: 'text', text: 'summarize' },
    ]);
  });

  it('normalizes media types with charset parameters and casing', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'look',
      attachments: [attachment({ mimeType: 'IMAGE/JPEG; charset=binary' })],
      getBytes,
    });

    expect(content).to.deep.equal([
      { type: 'image', data: Buffer.from('hello').toString('base64'), mediaType: 'image/jpeg' },
      { type: 'text', text: 'look' },
    ]);
  });

  it('orders multiple files before the single text part', async () => {
    const content = (await buildUserMessageContent({
      userMessageText: 'compare',
      attachments: [
        attachment({ name: 'a.png', mimeType: 'image/png' }),
        attachment({ type: 'file', name: 'b.pdf', mimeType: 'application/pdf' }),
      ],
      getBytes,
    })) as ContentPart[];

    expect(content.map((part) => part.type)).to.deep.equal(['image', 'file', 'text']);
  });

  it('inlines text/plain attachment contents into the user turn', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'summarize this',
      attachments: [attachment({ type: 'file', name: 'notes.txt', mimeType: 'text/plain' })],
      getBytes,
    });

    expect(content).to.equal('Attached file "notes.txt":\nhello\n\nsummarize this');
  });

  it('normalizes text/plain charset parameters', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'read this',
      attachments: [attachment({ type: 'file', name: 'notes.txt', mimeType: 'TEXT/PLAIN; charset=utf-8' })],
      getBytes,
    });

    expect(content).to.equal('Attached file "notes.txt":\nhello\n\nread this');
  });

  it('returns only the inlined text when the user sent a txt file with no message', async () => {
    const content = await buildUserMessageContent({
      userMessageText: '   ',
      attachments: [attachment({ type: 'file', name: 'notes.txt', mimeType: 'text/plain' })],
      getBytes,
    });

    expect(content).to.equal('Attached file "notes.txt":\nhello');
  });

  it('notes an unsupported attachment ahead of the user text', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'here is a file',
      attachments: [attachment({ type: 'file', name: 'archive.zip', mimeType: 'application/zip' })],
      getBytes,
    });

    expect(content).to.equal(
      '[Attached file "archive.zip" (application/zip) could not be read: unsupported file type]\n\nhere is a file'
    );
  });

  it('returns a non-empty turn when an unsupported file is sent with no message', async () => {
    const content = await buildUserMessageContent({
      userMessageText: '',
      attachments: [attachment({ type: 'audio', name: 'Audio Message.caf', mimeType: 'audio/x-caf' })],
      getBytes,
    });

    expect(content).to.equal(
      '[Attached file "Audio Message.caf" (audio/x-caf) could not be read: unsupported file type]'
    );
  });

  for (const [name, mimeType] of [
    ['export.csv', 'text/csv'],
    ['readme.md', 'text/markdown'],
    ['data.json', 'application/json'],
  ]) {
    it(`inlines ${mimeType} contents when sent with no message`, async () => {
      const content = await buildUserMessageContent({
        userMessageText: '',
        attachments: [attachment({ type: 'file', name, mimeType })],
        getBytes,
      });

      expect(content).to.equal(`Attached file "${name}":\nhello`);
    });
  }

  it('notes received attachments that were never stored', async () => {
    const content = await buildUserMessageContent({
      userMessageText: '',
      attachments: [],
      receivedAttachmentCount: 2,
      getBytes,
    });

    expect(content).to.equal('[2 attached file(s) could not be read: file could not be loaded]');
  });

  it('skips unsupported attachments but keeps whitelisted ones', async () => {
    const content = (await buildUserMessageContent({
      userMessageText: 'mixed',
      attachments: [
        attachment({ type: 'file', name: 'archive.zip', mimeType: 'application/zip' }),
        attachment({ name: 'photo.png', mimeType: 'image/png' }),
      ],
      getBytes,
    })) as ContentPart[];

    expect(content.map((part) => part.type)).to.deep.equal(['image', 'text']);
  });

  it('prepends inlined text/plain contents to the text part when mixed with an image', async () => {
    const content = (await buildUserMessageContent({
      userMessageText: 'compare',
      attachments: [
        attachment({ type: 'file', name: 'notes.txt', mimeType: 'text/plain' }),
        attachment({ name: 'photo.png', mimeType: 'image/png' }),
      ],
      getBytes,
    })) as ContentPart[];

    expect(content).to.deep.equal([
      { type: 'image', data: Buffer.from('hello').toString('base64'), mediaType: 'image/png' },
      { type: 'text', text: 'Attached file "notes.txt":\nhello\n\ncompare' },
    ]);
  });

  it('skips an empty text/plain attachment', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'hi',
      attachments: [attachment({ type: 'file', name: 'empty.txt', mimeType: 'text/plain' })],
      getBytes: async () => Buffer.from('   '),
    });

    expect(content).to.equal(
      '[Attached file "empty.txt" (text/plain) could not be read: file is empty or not readable as text]\n\nhi'
    );
  });

  it('skips a text/plain file whose known size exceeds the text cap without reading bytes', async () => {
    let called = false;
    const content = await buildUserMessageContent({
      userMessageText: 'big',
      attachments: [attachment({ type: 'file', name: 'notes.txt', mimeType: 'text/plain', size: 257 * 1024 })],
      getBytes: async () => {
        called = true;

        return Buffer.from('hello');
      },
    });

    expect(called).to.equal(false);
    expect(content).to.equal('[Attached file "notes.txt" (text/plain) could not be read: file is too large]\n\nbig');
  });

  it('skips a file whose known size exceeds the per-file cap without reading bytes', async () => {
    let called = false;
    const content = await buildUserMessageContent({
      userMessageText: 'big',
      attachments: [attachment({ size: 11 * 1024 * 1024 })],
      getBytes: async () => {
        called = true;

        return Buffer.from('hello');
      },
    });

    expect(called).to.equal(false);
    expect(content).to.equal('[Attached file "photo.png" (image/png) could not be read: file is too large]\n\nbig');
  });

  it('skips an attachment that is missing from storage', async () => {
    const content = await buildUserMessageContent({
      userMessageText: 'gone',
      attachments: [attachment()],
      getBytes: async () => null,
    });

    expect(content).to.equal(
      '[Attached file "photo.png" (image/png) could not be read: file could not be loaded]\n\ngone'
    );
  });

  it('omits an empty text part when the user sent only a file', async () => {
    const content = await buildUserMessageContent({
      userMessageText: '   ',
      attachments: [attachment()],
      getBytes,
    });

    expect(content).to.deep.equal([
      { type: 'image', data: Buffer.from('hello').toString('base64'), mediaType: 'image/png' },
    ]);
  });
});

describe('applyUserContentToLatestUserTurn', () => {
  it('replaces the latest user row for a plain-string body', () => {
    const messages = [
      { role: MessageRole.ASSISTANT, content: 'prior' },
      { role: MessageRole.USER, content: 'hi' },
    ];

    const result = applyUserContentToLatestUserTurn(messages, 'Attached file "notes.txt":\nhello\n\nhi');

    expect(result).to.equal(messages);
    expect(result[0].content).to.equal('prior');
    expect(result[1].content).to.equal('Attached file "notes.txt":\nhello\n\nhi');
  });

  it('replaces only the latest user row content with parts', () => {
    const parts: ContentPart[] = [{ type: 'text', text: 'hi' }];
    const messages = [
      { role: MessageRole.USER, content: 'older' },
      { role: MessageRole.ASSISTANT, content: 'prior' },
      { role: MessageRole.USER, content: 'hi' },
    ];

    const result = applyUserContentToLatestUserTurn(messages, parts);

    expect(result[0].content).to.equal('older');
    expect(result[2].content).to.equal(parts);
  });
});

describe('preserveMediaThroughThalamusPacking', () => {
  it('leaves a lone user turn unchanged', () => {
    const parts: ContentPart[] = [
      { type: 'image', data: 'AAAA', mediaType: 'image/png' },
      { type: 'text', text: 'what is this?' },
    ];
    const messages = [{ role: MessageRole.USER, content: parts }];

    expect(preserveMediaThroughThalamusPacking(messages)).to.equal(messages);
  });

  it('leaves text-only history with a preceding assistant row unchanged', () => {
    const messages = [
      { role: MessageRole.ASSISTANT, content: 'Prior conversation' },
      { role: MessageRole.USER, content: 'hi' },
    ];

    expect(preserveMediaThroughThalamusPacking(messages)).to.equal(messages);
  });

  it('folds preceding assistant text into the user turn so image parts survive packing', () => {
    const parts: ContentPart[] = [
      { type: 'image', data: 'AAAA', mediaType: 'image/png' },
      { type: 'text', text: 'what is this?' },
    ];
    const messages = [
      { role: MessageRole.ASSISTANT, content: 'Prior conversation on this thread' },
      { role: MessageRole.USER, content: parts },
    ];

    expect(preserveMediaThroughThalamusPacking(messages)).to.deep.equal([
      {
        role: MessageRole.USER,
        content: [
          { type: 'image', data: 'AAAA', mediaType: 'image/png' },
          { type: 'text', text: 'Prior conversation on this thread\n\nwhat is this?' },
        ],
      },
    ]);
  });
});

describe('isBlankTurn', () => {
  it('is true when the only row is an empty user message', () => {
    expect(isBlankTurn([{ role: MessageRole.USER, content: '  ' }])).to.equal(true);
  });

  it('is false when a media part or context row carries content', () => {
    expect(
      isBlankTurn([{ role: MessageRole.USER, content: [{ type: 'image', data: 'AAAA', mediaType: 'image/png' }] }])
    ).to.equal(false);
    expect(
      isBlankTurn([
        { role: MessageRole.ASSISTANT, content: 'Thread messages' },
        { role: MessageRole.USER, content: '' },
      ])
    ).to.equal(false);
  });
});
