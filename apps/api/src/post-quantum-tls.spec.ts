import { AddressInfo } from 'node:net';
import tls from 'node:tls';
import { expect } from 'chai';

/**
 * Guards the runtime's TLS against harvest-now-decrypt-later: Node's bundled OpenSSL must be 3.5+
 * so that TLS 1.3 offers and accepts the hybrid X25519MLKEM768 key exchange by default.
 * A Node or base image downgrade that drops it fails here.
 */
const HYBRID_GROUP = 'X25519MLKEM768';
const PSK = Buffer.alloc(32, 7);
const TLS13_OPTIONS = { minVersion: 'TLSv1.3', ciphers: 'TLS_AES_128_GCM_SHA256' } as const;

function handshake(serverGroups: string | undefined, clientGroups: string | undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = tls.createServer(
      { ...TLS13_OPTIONS, ecdhCurve: serverGroups, pskCallback: () => PSK, pskIdentityHint: 'novu' },
      (socket) => socket.end('ok')
    );
    server.on('tlsClientError', reject);
    server.listen(0, '127.0.0.1', () => {
      const client = tls.connect({
        ...TLS13_OPTIONS,
        host: '127.0.0.1',
        port: (server.address() as AddressInfo).port,
        ecdhCurve: clientGroups,
        checkServerIdentity: () => undefined,
        pskCallback: () => ({ psk: PSK, identity: 'novu' }),
      });
      client.on('data', (data) => {
        client.end();
        server.close();
        resolve(data.toString());
      });
      client.on('error', (error) => {
        server.close();
        reject(error);
      });
    });
  });
}

describe('Post-quantum TLS key exchange', () => {
  it('runs on a bundled OpenSSL 3.5 or newer', () => {
    const [major, minor] = process.versions.openssl.split('.').map(Number);

    expect(major > 3 || (major === 3 && minor >= 5), `OpenSSL ${process.versions.openssl}`).to.equal(true);
  });

  it('offers hybrid ML-KEM by default as a TLS client', async () => {
    expect(await handshake(HYBRID_GROUP, undefined)).to.equal('ok');
  });

  it('accepts hybrid ML-KEM by default as a TLS server', async () => {
    expect(await handshake(undefined, HYBRID_GROUP)).to.equal('ok');
  });
});
