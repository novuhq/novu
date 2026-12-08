/**
 * partysocket re-dispatches every socket message as `new MessageEvent(...)` on React Native, whose Hermes engine has
 * no `MessageEvent`, so without this no live event arrives (cloudflare/partykit#401).
 */
export function installMessageEventPolyfill(): void {
  if (typeof globalThis.MessageEvent !== 'undefined') {
    return;
  }

  class MessageEventPolyfill<T = unknown> extends Event {
    readonly data: T | undefined;
    readonly origin: string;
    readonly lastEventId: string;

    constructor(type: string, init: { data?: T; origin?: string; lastEventId?: string } = {}) {
      super(type);
      this.data = init.data;
      this.origin = init.origin ?? '';
      this.lastEventId = init.lastEventId ?? '';
    }
  }

  Object.defineProperty(globalThis, 'MessageEvent', {
    value: MessageEventPolyfill,
    writable: true,
    configurable: true,
  });
}
