import { CredentialsKeyEnum, type IConfigCredential } from '@novu/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiInformationFill } from 'react-icons/ri';
import { type ListMailgunDomainsResult, listMailgunDomains, type MailgunDomain } from '@/api/integrations';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/primitives/form/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { useEnvironment } from '@/context/environment/hooks';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/utils/ui';
import type { IntegrationFormData } from '../types';
import { CredentialSection } from './credential-section';
import { SetupSegmentedControl } from './provider-setup-layout';

type MailgunRegion = MailgunDomain['region'];

const DOMAIN_FIELD = `credentials.${CredentialsKeyEnum.Domain}` as const;
const BASE_URL_FIELD = `credentials.${CredentialsKeyEnum.BaseUrl}` as const;
/** The US API is the one Mailgun is sent to without a base URL, so only the EU one is stored. */
const EU_BASE_URL = 'https://api.eu.mailgun.net';
/** Mailgun keys are far longer; anything shorter is still being typed. */
const MIN_API_KEY_LENGTH = 20;
const LOOKUP_DELAY_MS = 500;
/** The option that switches from the list to typing the domain. */
const TYPE_DOMAIN_VALUE = '__type_domain__';

const REGION_OPTIONS: { value: MailgunRegion; label: string }[] = [
  { value: 'us', label: 'US' },
  { value: 'eu', label: 'EU' },
];

type Lookup = { state: 'idle' } | { state: 'loading' } | ({ state: 'done' } & ListMailgunDomainsResult);

function describeDomain(domain: MailgunDomain) {
  const notes = [
    domain.region === 'eu' ? 'EU' : undefined,
    domain.isSandbox ? 'sandbox' : undefined,
    domain.state === 'active' ? undefined : domain.state,
  ].filter(Boolean);

  return notes.length > 0 ? `${domain.name} · ${notes.join(' · ')}` : domain.name;
}

type Answer = { key: string } & ListMailgunDomainsResult;

/**
 * Looks up the domains of the API key in the form, once it stops changing. An answer counts only for the key it
 * was asked with: as soon as the key in the form differs, the lookup reads as loading again.
 */
function useMailgunDomains(apiKey: string | undefined, isEnabled: boolean): Lookup {
  const { currentEnvironment } = useEnvironment();
  const [answer, setAnswer] = useState<Answer>();
  const liveKey = apiKey?.trim() ?? '';
  const settledKey = useDebouncedValue(liveKey, LOOKUP_DELAY_MS);

  useEffect(() => {
    if (!isEnabled || !currentEnvironment || settledKey.length < MIN_API_KEY_LENGTH) return;

    const controller = new AbortController();
    listMailgunDomains(settledKey, currentEnvironment, controller.signal)
      .then((result) => setAnswer({ key: settledKey, ...result }))
      .catch(() => {
        // A newer key replaced this one; its own lookup reports.
        if (!controller.signal.aborted) setAnswer({ key: settledKey, status: 'unreachable', domains: [] });
      });

    return () => controller.abort();
  }, [settledKey, isEnabled, currentEnvironment]);

  return useMemo<Lookup>(() => {
    if (!isEnabled || liveKey.length < MIN_API_KEY_LENGTH) return { state: 'idle' };
    if (answer?.key !== liveKey) return { state: 'loading' };

    return { state: 'done', status: answer.status, domains: answer.domains };
  }, [answer, liveKey, isEnabled]);
}

function getLookupNote(lookup: Lookup, hasTypedDomain: boolean): string | undefined {
  if (lookup.state === 'idle') return hasTypedDomain ? undefined : 'Paste the API key and Novu lists your domains.';
  if (lookup.state === 'loading') return 'Looking up your domains…';
  if (lookup.status === 'unauthorized') {
    return 'Mailgun wouldn’t list domains with this key. If it is a domain’s sending key, enter that domain and its region.';
  }
  if (lookup.status === 'unreachable') {
    return 'Couldn’t reach Mailgun to list your domains. Enter the domain and its region.';
  }
  if (lookup.domains.length === 0) return 'This Mailgun account has no sending domains yet. Add one in Mailgun first.';

  return undefined;
}

type MailgunDomainFieldsProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  domainCredential: IConfigCredential;
  /** Mailgun's API user, which is "api" for every account; shown only when asked for. */
  userCredential?: IConfigCredential;
  isReadOnly?: boolean;
};

/**
 * Mailgun's domain, region and API user. With an account API key in the form, Novu lists the account's domains
 * and picking one sets its region too. A key that can't list them (a domain's sending key) leaves the domain and
 * region to type and pick.
 */
export function MailgunDomainFields({
  control,
  setValue,
  domainCredential,
  userCredential,
  isReadOnly,
}: MailgunDomainFieldsProps) {
  const regionLabelId = useId();
  const apiKey = useWatch({ control, name: `credentials.${CredentialsKeyEnum.ApiKey}` });
  const domain = useWatch({ control, name: DOMAIN_FIELD });
  const baseUrl = useWatch({ control, name: BASE_URL_FIELD });
  const [typesDomain, setTypesDomain] = useState(false);
  const [showsUser, setShowsUser] = useState(false);
  const lookup = useMailgunDomains(apiKey, !isReadOnly);
  /** The domain Novu picked on its own, which belongs to the key it was picked for. */
  const autoPickedRef = useRef<string | undefined>(undefined);

  const domains = lookup.state === 'done' ? lookup.domains : [];
  const hasList = domains.length > 0;
  const region: MailgunRegion = baseUrl?.includes('api.eu.') ? 'eu' : 'us';
  const selected = domains.find((candidate) => candidate.name === domain);
  // A domain that isn't in the list was typed, so it stays in the text field.
  const showsList = hasList && !typesDomain && (!domain || !!selected);

  const setRegion = (next: MailgunRegion) =>
    setValue(BASE_URL_FIELD, next === 'eu' ? EU_BASE_URL : '', { shouldDirty: true, shouldValidate: true });

  const selectDomain = (name: string) => {
    const picked = domains.find((candidate) => candidate.name === name);
    if (!picked) return;

    setValue(DOMAIN_FIELD, picked.name, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
    setRegion(picked.region);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a lookup answers, not when the domain changes
  useEffect(() => {
    if (lookup.state !== 'done') return;

    let current = domain?.trim() ?? '';
    const isListed = (name: string) => domains.some((candidate) => candidate.name === name);
    // A domain Novu picked for an earlier key isn't this key's to send from.
    if (current && current === autoPickedRef.current && !isListed(current)) {
      setValue(DOMAIN_FIELD, '', { shouldDirty: true, shouldValidate: true });
      setRegion('us');
      current = '';
    }
    autoPickedRef.current = undefined;

    // A domain typed while the lookup ran takes its region from the list, which then replaces the region choice.
    const typed = domains.find((candidate) => candidate.name === current);
    if (typed) {
      setRegion(typed.region);

      return;
    }
    if (current || typesDomain) return;

    // An account with one domain of its own has nothing to choose.
    const own = domains.filter((candidate) => !candidate.isSandbox && candidate.state === 'active');
    if (own.length === 1) {
      autoPickedRef.current = own[0].name;
      selectDomain(own[0].name);
    }
  }, [lookup]);

  const note = getLookupNote(lookup, !!domain?.trim());

  return (
    <>
      {showsList ? (
        <FormField
          control={control}
          name={DOMAIN_FIELD}
          rules={{ required: `${domainCredential.displayName} is required` }}
          render={({ field, fieldState }) => (
            <FormItem className="mb-2">
              <FormLabel required>{domainCredential.displayName}</FormLabel>
              <Select
                value={selected?.name ?? ''}
                onValueChange={(value) => {
                  if (value === TYPE_DOMAIN_VALUE) setTypesDomain(true);
                  else selectDomain(value);
                  field.onBlur();
                }}
                disabled={isReadOnly}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a domain" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {domains.map((candidate) => (
                    <SelectItem key={`${candidate.region}:${candidate.name}`} value={candidate.name}>
                      {describeDomain(candidate)}
                    </SelectItem>
                  ))}
                  <SelectItem value={TYPE_DOMAIN_VALUE}>Enter another domain…</SelectItem>
                </SelectContent>
              </Select>
              {fieldState.error?.message && <FormMessage>{fieldState.error.message}</FormMessage>}
              {selected && selected.state !== 'active' && (
                <p className="text-paragraph-xsmall text-warning-base">
                  Mailgun hasn’t verified this domain yet, so it can’t send until its DNS records are in place.
                </p>
              )}
            </FormItem>
          )}
        />
      ) : (
        <>
          <CredentialSection
            credential={{ ...domainCredential, placeholder: 'mg.acme.com' }}
            control={control}
            isReadOnly={isReadOnly}
          />
          <div className="mb-2 flex flex-col gap-1">
            <span id={regionLabelId} className="text-label-xsmall-plus text-fg-subtle">
              Region
            </span>
            <SetupSegmentedControl
              aria-labelledby={regionLabelId}
              value={region}
              onValueChange={setRegion}
              options={REGION_OPTIONS}
              disabled={isReadOnly}
            />
          </div>
        </>
      )}
      {note && (
        <p className="text-paragraph-xsmall text-fg-subtle flex items-start gap-1" aria-live="polite">
          <RiInformationFill className="text-fg-muted size-4 shrink-0" />
          {note}
        </p>
      )}
      <div className={cn('text-paragraph-xsmall text-fg-muted flex flex-wrap gap-x-3 gap-y-1', isReadOnly && 'hidden')}>
        {hasList && !showsList && (
          <button
            type="button"
            className="hover:text-fg-base underline"
            onClick={() => {
              setTypesDomain(false);
              // The list holds only the account's domains, so a typed one makes way for a pick.
              if (!selected) setValue(DOMAIN_FIELD, '', { shouldDirty: true, shouldValidate: true });
            }}
          >
            Pick from my domains
          </button>
        )}
        {userCredential && !showsUser && (
          <button type="button" className="hover:text-fg-base underline" onClick={() => setShowsUser(true)}>
            Change the API user name
          </button>
        )}
      </div>
      {userCredential && showsUser && (
        <CredentialSection credential={userCredential} control={control} isReadOnly={isReadOnly} />
      )}
    </>
  );
}
