import { Show } from 'solid-js';
import { TOKEN_SHARED_CONTEXT_ADVICE } from '../../helpers/useConnectContext';
import type { SignedInIdentity } from '../../helpers/useSignedInIdentity';

export const MissingSharedContextHint = (props: { component: string; kind: SignedInIdentity['kind'] }) => (
  <Show
    when={props.kind === 'token'}
    fallback={
      <>
        Missing context — provide a <code>context</code> prop on <code>{props.component}</code> or{' '}
        <code>NovuProvider</code> when using <code>connectionMode="shared"</code>
      </>
    }
  >
    Missing context. {TOKEN_SHARED_CONTEXT_ADVICE}
  </Show>
);
