import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { PatchSubscriberRequestDto, SubscriberResponseDto } from '@novu/api/models/components';
import { HIDDEN_VALUE, isHiddenValue } from '@novu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { loadLanguage } from '@uiw/codemirror-extensions-langs';
import { type ComponentPropsWithoutRef, forwardRef, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { RiDeleteBin2Line, RiMailLine, RiPhoneLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { ExternalToast } from 'sonner';
import { z } from 'zod';
import { HiddenAvatar } from '@/components/data-privacy/hidden-avatar';
import { HiddenBlock } from '@/components/data-privacy/hidden-block';
import { HIDDEN_VALUE_TOOLTIP } from '@/components/data-privacy/hidden-data-copy';
import { isWholeBlock, type WithRedaction } from '@/components/data-privacy/redaction-note';
import { LocaleSelect } from '@/components/primitives/locale-select';
import { PhoneInput } from '@/components/primitives/phone-input';
import { useIsSubscriberProfileHidden } from '@/components/subscribers/hooks/use-is-subscriber-profile-hidden';
import { useSubscribersNavigate } from '@/components/subscribers/hooks/use-subscribers-navigate';
import { useSubscribersUrlState } from '@/components/subscribers/hooks/use-subscribers-url-state';
import { useDeleteSubscriber } from '@/hooks/use-delete-subscriber';
import { useFetchSubscribers } from '@/hooks/use-fetch-subscribers';
import { usePatchSubscriber } from '@/hooks/use-patch-subscriber';
import { useTelemetry } from '@/hooks/use-telemetry';
import { formatDateSimple } from '@/utils/format-date';
import { QueryKeys } from '@/utils/query-keys';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';
import { ConfirmationModal } from '../confirmation-modal';
import { Avatar, AvatarFallback, AvatarImage } from '../primitives/avatar';
import { Button } from '../primitives/button';
import { CopyButton } from '../primitives/copy-button';
import { Editor } from '../primitives/editor';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormRoot } from '../primitives/form/form';
import { Input, InputRoot } from '../primitives/input';
import { Separator } from '../primitives/separator';
import { showErrorToast, showSuccessToast } from '../primitives/sonner-helpers';
import { Tooltip, TooltipContent, TooltipTrigger } from '../primitives/tooltip';
import { SubscriberFormSchema } from './schema';
import { TimezoneSelect } from './timezone-select';
import { getSubscriberTitle, isSubscriberProfileHidden } from './utils';

const extensions = [loadLanguage('json')?.extension ?? []];
const basicSetup = { lineNumbers: true, defaultKeymap: true };
const toastOptions: ExternalToast = {
  position: 'bottom-right',
  classNames: {
    toast: 'mb-4 right-0 pointer-events-none',
  },
};

type SubscriberOverviewFormProps = {
  subscriber: WithRedaction<SubscriberResponseDto>;
  readOnly?: boolean;
  onCloseDrawer?: () => void;
  closeOnSave?: boolean;
  /** When set, the matching field is focused once the form mounts (e.g. "Edit in overview"). */
  focusField?: 'email' | 'phone';
  onFocusHandled?: () => void;
};

/** A profile value Hide hid, in its input's place: `••••••` in code type, never editable, with no lock or tooltip. */
const HiddenProfileInput = forwardRef<
  HTMLInputElement,
  Omit<ComponentPropsWithoutRef<typeof Input>, 'value' | 'size' | 'readOnly' | 'disabled'>
>(({ className, ...props }, ref) => (
  <Input
    ref={ref}
    {...props}
    value={HIDDEN_VALUE}
    size="xs"
    className={cn('font-code disabled:text-text-soft', className)}
    readOnly
    disabled
  />
));
HiddenProfileInput.displayName = 'HiddenProfileInput';

const createDefaultSubscriberValues = (subscriber: SubscriberResponseDto) => ({
  avatar: subscriber?.avatar ?? '',
  email: subscriber.email || null,
  phone: subscriber.phone ?? '',
  firstName: subscriber.firstName ?? '',
  lastName: subscriber.lastName ?? '',
  locale: subscriber.locale ?? null,
  timezone: subscriber.timezone ?? null,
  data: JSON.stringify(subscriber.data, null, 2) ?? '',
});

export function SubscriberOverviewForm(props: SubscriberOverviewFormProps) {
  const { subscriber, readOnly = false, onCloseDrawer, closeOnSave = false, focusField, onFocusHandled } = props;
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const isProfileHiddenFromMember = useIsSubscriberProfileHidden();
  const isProfileHidden = isSubscriberProfileHidden(subscriber);
  const isDataHidden = isWholeBlock(subscriber.redaction, 'data');
  // The response decides too, as the member's settings may still be loading: a masked value is never sent back.
  const isProfileReadOnly = isProfileHiddenFromMember || isProfileHidden || isDataHidden;
  const isFieldReadOnly = readOnly || isProfileReadOnly;
  const track = useTelemetry();
  const queryClient = useQueryClient();

  const { navigateToSubscribersFirstPage, navigateToSubscribersCurrentPage } = useSubscribersNavigate();
  const { filterValues, handleNavigationAfterDelete } = useSubscribersUrlState();
  const { data } = useFetchSubscribers(filterValues, {
    meta: { errorMessage: 'Issue fetching subscribers' },
  });

  const { deleteSubscriber, isPending: isDeleteSubscriberPending } = useDeleteSubscriber({
    onSuccess: () => {
      showSuccessToast(`Deleted subscriber: ${getSubscriberTitle(subscriber)}`, undefined, toastOptions);
      track(TelemetryEvent.SUBSCRIBER_DELETED);
      const isLastSubscriber = data?.data.length === 1;

      if (onCloseDrawer) {
        onCloseDrawer();
      }

      // let the delete modal close animation complete
      setTimeout(() => {
        if (isLastSubscriber) {
          queryClient.invalidateQueries({
            queryKey: [QueryKeys.fetchSubscribers],
          });
          navigateToSubscribersFirstPage();
        } else {
          const firstTwoSubscribersInternalIds = data?.data.slice(0, 2).map((s) => s._id as string) || [];
          const subscribersCount = data?.data.length || 0;

          const hasTwoSubscribersInternalIds = firstTwoSubscribersInternalIds.length === 2 && subscribersCount > 1;
          const firstSubscriberInternalId = firstTwoSubscribersInternalIds[0] || '';
          const isFirstSubscriberBeingDeleted =
            (subscriber as SubscriberResponseDto & { _id?: string })._id === firstSubscriberInternalId;
          let afterCursor = firstSubscriberInternalId;

          /**
           * If the first subscriber is being deleted and there are more than one subscribers on the list then
           * fetch the list from the second subscriber onwards.
           */
          if (isFirstSubscriberBeingDeleted && hasTwoSubscribersInternalIds) {
            afterCursor = firstTwoSubscribersInternalIds[1];
          }

          if (afterCursor) {
            handleNavigationAfterDelete(afterCursor);
          } else {
            navigateToSubscribersCurrentPage();
          }
        }
      }, 250);
    },
    onError: () => {
      showErrorToast('Failed to delete subscriber', undefined, toastOptions);
    },
  });

  const form = useForm({
    defaultValues: createDefaultSubscriberValues(subscriber),
    resolver: standardSchemaResolver(SubscriberFormSchema),
    shouldFocusError: false,
  });

  const { patchSubscriber, isPending } = usePatchSubscriber({
    onSuccess: (data) => {
      showSuccessToast(`Updated subscriber: ${getSubscriberTitle(data)}`, undefined, toastOptions);
      form.reset(createDefaultSubscriberValues(data));
      track(TelemetryEvent.SUBSCRIBER_EDITED);

      if (closeOnSave && onCloseDrawer) {
        onCloseDrawer();
      }
    },
    onError: () => {
      showErrorToast('Failed to update subscriber', undefined, toastOptions);
    },
  });

  /**
   * Fixes the issue where you update the form,
   * then close the drawer and re-open it,
   * the form shows the stale data.
   */
  useEffect(() => {
    if (subscriber) {
      form.reset(createDefaultSubscriberValues(subscriber));
    }
  }, [subscriber, form]);

  /**
   * Focuses the requested field once the form is mounted. The form only renders after the
   * subscriber has loaded, so a single attempt is deterministic (no polling required).
   */
  useEffect(() => {
    if (!focusField) {
      return;
    }

    const element = document.getElementById(focusField);
    element?.focus();
    element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    onFocusHandled?.();
  }, [focusField, onFocusHandled]);

  const onSubmit = async (formData: z.infer<typeof SubscriberFormSchema>) => {
    if (isProfileReadOnly) {
      return;
    }

    const dirtyFields = form.formState.dirtyFields;

    const dirtyPayload = Object.keys(dirtyFields).reduce<Partial<PatchSubscriberRequestDto>>((acc, key) => {
      const typedKey = key as keyof typeof formData;

      if (typedKey === 'data') {
        const data = formData.data ? JSON.parse(formData.data) : {};

        return { ...acc, data: data && Object.keys(data).length > 0 ? data : {} };
      }

      return { ...acc, [typedKey]: formData[typedKey] === null ? null : formData[typedKey]?.trim() };
    }, {});

    if (!Object.keys(dirtyPayload).length) {
      return;
    }

    await patchSubscriber({ subscriberId: subscriber.subscriberId, subscriber: dirtyPayload });
  };

  const firstNameChar = form.getValues('firstName')?.charAt(0) || '';
  const lastNameChar = form.getValues('lastName')?.charAt(0) || '';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Form {...form}>
        <FormRoot
          autoComplete="off"
          noValidate
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex h-full min-h-0 flex-col"
        >
          <div className="flex min-h-0 flex-1 flex-col items-stretch overflow-y-auto">
            <div className="flex flex-col items-stretch gap-6 p-5">
              <div className="flex items-center gap-3">
                {isProfileHidden ? (
                  <HiddenAvatar size={60} />
                ) : (
                  <Tooltip>
                    <TooltipTrigger
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                    >
                      <Avatar className="size-15 cursor-default">
                        <AvatarImage
                          src={subscriber?.avatar ?? (firstNameChar || lastNameChar ? '' : '/images/avatar.svg')}
                        />
                        <AvatarFallback>
                          {firstNameChar || lastNameChar ? firstNameChar + lastNameChar : null}
                        </AvatarFallback>
                      </Avatar>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-56">
                      Subscriber profile Image can only be updated via API
                    </TooltipContent>
                  </Tooltip>
                )}
                <div className="grid flex-1 grid-cols-2 gap-2.5">
                  <FormField
                    control={form.control}
                    name="firstName"
                    render={({ field, fieldState }) => (
                      <FormItem>
                        <FormLabel>First Name</FormLabel>
                        <FormControl>
                          {isHiddenValue(field.value) ? (
                            <HiddenProfileInput id={field.name} />
                          ) : (
                            <Input
                              {...field}
                              readOnly={isFieldReadOnly}
                              placeholder="John"
                              id={field.name}
                              value={field.value}
                              onChange={field.onChange}
                              hasError={!!fieldState.error}
                              size="xs"
                            />
                          )}
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="lastName"
                    render={({ field, fieldState }) => (
                      <FormItem>
                        <FormLabel>Last Name</FormLabel>
                        <FormControl>
                          {isHiddenValue(field.value) ? (
                            <HiddenProfileInput id={field.name} />
                          ) : (
                            <Input
                              {...field}
                              readOnly={isFieldReadOnly}
                              placeholder="Doe"
                              id={field.name}
                              value={field.value}
                              onChange={field.onChange}
                              hasError={!!fieldState.error}
                              size="xs"
                            />
                          )}
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>
              <div>
                <FormItem className="w-full">
                  <div className="flex items-center">
                    <FormLabel
                      tooltip="Provide a unique ID for the user as the subscriberId (e.g., your app's internal user ID)."
                      className="gap-1"
                    >
                      SubscriberId
                    </FormLabel>
                    <span className="ml-auto">
                      <Link
                        to="https://docs.novu.co/platform/concepts/subscribers"
                        className="text-xs font-medium text-neutral-600 hover:underline"
                        target="_blank"
                      >
                        How it works?
                      </Link>
                    </span>
                  </div>
                  <Input
                    value={subscriber.subscriberId}
                    size="xs"
                    className="disabled:text-neutral-900"
                    trailingNode={
                      <CopyButton
                        valueToCopy={subscriber.subscriberId}
                        className="group-has-[input:focus]:border-l-stroke-strong"
                      />
                    }
                    readOnly
                    disabled
                  />
                </FormItem>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field, fieldState }) => (
                    <FormItem>
                      <FormLabel>Email address</FormLabel>
                      <FormControl>
                        {isHiddenValue(field.value) ? (
                          <HiddenProfileInput id={field.name} leadingIcon={RiMailLine} />
                        ) : (
                          <Input
                            {...field}
                            readOnly={isFieldReadOnly}
                            type="email"
                            placeholder="hello@novu.co"
                            id={field.name}
                            value={field.value || undefined}
                            onChange={(event) => {
                              const { value } = event.target;
                              const finalValue = value === '' ? null : value;
                              field.onChange(finalValue);
                            }}
                            hasError={!!fieldState.error}
                            size="xs"
                            leadingIcon={RiMailLine}
                          />
                        )}
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Phone number</FormLabel>
                      <FormControl>
                        {/* The phone input reads only a valid number, so a hidden one would show empty. */}
                        {isHiddenValue(field.value) ? (
                          <HiddenProfileInput id={field.name} leadingIcon={RiPhoneLine} />
                        ) : (
                          <PhoneInput
                            {...field}
                            readOnly={isFieldReadOnly}
                            placeholder="+1234567890"
                            id={field.name}
                            value={field.value || ''}
                          />
                        )}
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <Separator />

              <div className="grid grid-cols-[1fr_1fr] gap-2.5">
                <FormField
                  control={form.control}
                  name="locale"
                  render={({ field }) => (
                    <FormItem className="">
                      <FormLabel>Locale</FormLabel>
                      <FormControl>
                        <LocaleSelect
                          value={field.value ?? undefined}
                          onChange={(val) => {
                            const finalValue = field.value === val ? null : val;
                            field.onChange(finalValue);
                          }}
                          readOnly={isFieldReadOnly}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="timezone"
                  render={({ field }) => (
                    <FormItem className="flex flex-col gap-1.5 space-y-0 grow-0 overflow-hidden">
                      <FormLabel>Timezone</FormLabel>
                      <FormControl>
                        <TimezoneSelect
                          value={field.value ?? undefined}
                          onChange={(val) => {
                            const finalValue = field.value === val ? null : val;
                            field.onChange(finalValue);
                          }}
                          readOnly={isFieldReadOnly}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              {isDataHidden ? (
                <FormItem className="w-full">
                  <FormLabel tooltip="Store additional user info as key-value pairs, like address, height, or nationality, in the data field.">
                    Custom data (JSON)
                  </FormLabel>
                  <HiddenBlock title="Custom data hidden" body={HIDDEN_VALUE_TOOLTIP} />
                </FormItem>
              ) : (
                <FormField
                  control={form.control}
                  name="data"
                  render={({ field, fieldState }) => (
                    <FormItem className="w-full">
                      <FormLabel tooltip="Store additional user info as key-value pairs, like address, height, or nationality, in the data field.">
                        Custom data (JSON)
                      </FormLabel>
                      <FormControl>
                        <InputRoot hasError={!!fieldState.error} className="h-32 p-1 py-2">
                          <Editor
                            readOnly={isFieldReadOnly}
                            lang="json"
                            className="h-full overflow-y-auto overflow-x-hidden [&_.cm-content]:max-w-[calc(100%-2rem)]"
                            extensions={extensions}
                            basicSetup={basicSetup}
                            placeholder="{}"
                            height="100%"
                            multiline
                            foldGutter
                            {...field}
                            value={field.value ?? ''}
                            onChange={(val) => {
                              field.onChange(val);
                              form.trigger(field.name);
                            }}
                          />
                        </InputRoot>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </div>
            <Separator />
            {subscriber.updatedAt && (
              <span className="text-2xs px-5 py-2 text-right text-neutral-400" key={subscriber.updatedAt}>
                Updated at{' '}
                {formatDateSimple(subscriber.updatedAt, {
                  month: 'short',
                  day: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                  timeZone: 'UTC',
                })}{' '}
                UTC
              </span>
            )}
          </div>

          {!readOnly && (
            <div className="mt-auto shrink-0">
              <Separator />
              <div className="flex justify-between gap-3 p-3.5">
                <Button
                  variant="primary"
                  mode="ghost"
                  leadingIcon={RiDeleteBin2Line}
                  onClick={() => setIsDeleteModalOpen(true)}
                >
                  Delete subscriber
                </Button>
                {!isProfileReadOnly && (
                  <Button variant="secondary" type="submit" disabled={!form.formState.isDirty} isLoading={isPending}>
                    Save changes
                  </Button>
                )}
              </div>
            </div>
          )}
        </FormRoot>
      </Form>
      <ConfirmationModal
        open={isDeleteModalOpen}
        onOpenChange={setIsDeleteModalOpen}
        onConfirm={async () => {
          await deleteSubscriber({ subscriberId: subscriber.subscriberId });
          setIsDeleteModalOpen(false);
        }}
        title="Delete subscriber"
        description={
          <span>
            Are you sure you want to delete subscriber{' '}
            <span className="font-bold">{getSubscriberTitle(subscriber)}</span>? This action cannot be undone.
          </span>
        }
        confirmButtonText="Delete subscriber"
        isLoading={isDeleteSubscriberPending}
      />
    </div>
  );
}
