import { BadRequestException } from '@nestjs/common';
import { ChatProviderIdEnum, maskSecret } from '@novu/shared';
import { expect } from 'chai';
import { restoreMaskedIntegrationCredentials } from './restore-masked-integration-credentials';

const TOKEN = 'rocket-chat-integration-token';
const SERVER = 'https://chat.example.com';
const stored = { token: TOKEN, user: 'user-id', baseUrl: SERVER };

function restore(credentials: object, storedCredentials: object = stored) {
  return restoreMaskedIntegrationCredentials(ChatProviderIdEnum.RocketChat, credentials, storedCredentials);
}

describe('restoreMaskedIntegrationCredentials - pinned server', () => {
  it('restores a masked token while the server stays the same', () => {
    const saved = restore({ ...stored, token: maskSecret(TOKEN), baseUrl: `${SERVER}/` });

    expect(saved).to.deep.equal({ ...stored, baseUrl: `${SERVER}/` });
  });

  it('rejects a masked token sent with another server', () => {
    expect(() => restore({ ...stored, token: maskSecret(TOKEN), baseUrl: 'https://attacker.example.com' })).to.throw(
      BadRequestException,
      'send token in full'
    );
  });

  it('rejects a masked token when the saved server is removed', () => {
    for (const baseUrl of [undefined, '', ' ']) {
      expect(() => restore({ ...stored, token: maskSecret(TOKEN), baseUrl })).to.throw(
        BadRequestException,
        'send token in full'
      );
    }
  });

  it('restores a masked token when the first server is added', () => {
    const saved = restore({ ...stored, token: maskSecret(TOKEN) }, { token: TOKEN, user: 'user-id' });

    expect(saved).to.deep.equal(stored);
  });

  it('accepts another server with the full token', () => {
    const credentials = { ...stored, token: 'new-token', baseUrl: 'https://new.example.com' };

    expect(restore(credentials)).to.deep.equal(credentials);
  });
});
