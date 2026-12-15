import { Match, Switch } from 'solid-js';
import { MissingSharedContextHint } from '../components/shared/MissingSharedContextHint';
import { SubscriberTokenRequiredTooltip } from '../components/shared/SubscriberTokenRequiredHint';
import type { ConnectBlock } from './useConnectContext';
import type { SignedInIdentity } from './useSignedInIdentity';

export const ConnectBlockHint = (props: { block: ConnectBlock; component: string; kind: SignedInIdentity['kind'] }) => (
  <Switch>
    <Match when={props.block === 'subscriberTokenRequired'}>
      <SubscriberTokenRequiredTooltip />
    </Match>
    <Match when={props.block === 'missingSharedContext'}>
      <MissingSharedContextHint component={props.component} kind={props.kind} />
    </Match>
  </Switch>
);
