import { CopilotPageEnum, ISubscriberResponseDto, isHiddenValue, PermissionsEnum } from '@novu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ComponentProps, useRef, useState } from 'react';
import { RiDeleteBin2Line, RiFileCopyLine, RiMore2Fill, RiPulseFill } from 'react-icons/ri';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ExternalToast } from 'sonner';
import { ConfirmationModal } from '@/components/confirmation-modal';
import { useActiveCopilotPage, useCopilotEntry } from '@/components/copilot-web-chat';
import { HiddenAvatar } from '@/components/data-privacy/hidden-avatar';
import { isSubscriberProfileHidden } from '@/components/data-privacy/hidden-subscriber';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { BroomSparkle } from '@/components/icons/broom-sparkle';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/primitives/avatar';
import { Badge } from '@/components/primitives/badge';
import { CompactButton } from '@/components/primitives/button-compact';
import { CopyButton } from '@/components/primitives/copy-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/primitives/dropdown-menu';
import { Skeleton } from '@/components/primitives/skeleton';
import { ToastIcon } from '@/components/primitives/sonner';
import { showToast } from '@/components/primitives/sonner-helpers';
import { TableCell, TableRow } from '@/components/primitives/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { useSubscribersNavigate } from '@/components/subscribers/hooks/use-subscribers-navigate';
import { getSubscriberTitle, isAgentAutoProvisionedSubscriber } from '@/components/subscribers/utils';
import { TimeDisplayHoverCard } from '@/components/time-display-hover-card';
import TruncatedText from '@/components/truncated-text';
import { useEnvironment } from '@/context/environment/hooks';
import { useDeleteSubscriber } from '@/hooks/use-delete-subscriber';
import { formatDateSimple } from '@/utils/format-date';
import { Protect } from '@/utils/protect';
import { QueryKeys } from '@/utils/query-keys';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { useSubscribersUrlState } from './hooks/use-subscribers-url-state';
import { SUBSCRIBER_REACHABILITY_QUESTION } from './subscribers-copilot';

const toastOptions: ExternalToast = {
  position: 'bottom-right',
  classNames: {
    toast: 'mb-4 right-0',
  },
};

type SubscriberRowProps = {
  subscriber: ISubscriberResponseDto;
  subscribersCount: number;
  firstTwoSubscribersInternalIds: string[];
};

type SubscriberLinkTableCellProps = ComponentProps<typeof TableCell> & {
  to?: string;
};

const SubscriberTableCell = (props: SubscriberLinkTableCellProps) => {
  const { children, className, to, ...rest } = props;

  return (
    <TableCell className={cn('group-hover:bg-neutral-alpha-50 text-text-sub relative', className)} {...rest}>
      {to && (
        <Link to={to} className="absolute inset-0" tabIndex={-1}>
          <span className="sr-only">Edit subscriber</span>
        </Link>
      )}
      {children}
    </TableCell>
  );
};

export const SubscriberRow = ({ subscriber, subscribersCount, firstTwoSubscribersInternalIds }: SubscriberRowProps) => {
  const { currentEnvironment } = useEnvironment();
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const subscriberTitle = getSubscriberTitle(subscriber);
  const isProfileHidden = isSubscriberProfileHidden(subscriber);
  const isAutoCreated = isAgentAutoProvisionedSubscriber(subscriber);
  const queryClient = useQueryClient();
  const location = useLocation();
  const { navigateToSubscribersFirstPage } = useSubscribersNavigate();
  const { handleNavigationAfterDelete } = useSubscribersUrlState();
  const navigate = useNavigate();
  const isSubscribersCopilotShown = useActiveCopilotPage() === CopilotPageEnum.SUBSCRIBERS;
  const copilotEntry = useCopilotEntry();
  const openCopilot = isSubscribersCopilotShown ? copilotEntry : undefined;

  const subscriberLink = `${buildRoute(ROUTES.EDIT_SUBSCRIBER, {
    environmentSlug: currentEnvironment?.slug ?? '',
    subscriberId: encodeURIComponent(subscriber.subscriberId),
  })}${location.search}`;

  // Ask Copilot opens the drawer once the menu has closed, as the ⌘K palette does. Opened from the click, the menu then
  // handed the focus back to its trigger, outside the drawer, which closed as for a click outside it.
  const isAskingCopilotRef = useRef(false);
  const handleMenuCloseAutoFocus = (event: Event) => {
    if (!isAskingCopilotRef.current || !openCopilot) return;

    isAskingCopilotRef.current = false;
    event.preventDefault();
    // The drawer attaches the subscriber to the Copilot, as it registers them with it.
    void navigate(subscriberLink);
    openCopilot({ prefill: SUBSCRIBER_REACHABILITY_QUESTION });
  };

  const { deleteSubscriber, isPending: isDeleteSubscriberPending } = useDeleteSubscriber({
    onSuccess: () => {
      showToast({
        children: () => (
          <>
            <ToastIcon variant="success" />
            <span className="text-sm">
              Deleted subscriber <span className="font-bold">{subscriberTitle}</span>.
            </span>
          </>
        ),
        options: toastOptions,
      });
    },
    onError: () => {
      showToast({
        children: () => (
          <>
            <ToastIcon variant="error" />
            <span className="text-sm">
              Failed to delete subscriber <span className="font-bold">{subscriberTitle}</span>.
            </span>
          </>
        ),
        options: toastOptions,
      });
    },
  });

  const stopPropagation = (e: React.MouseEvent) => {
    // don't propagate the click event to the row
    e.stopPropagation();
  };

  const handleDeletion = async () => {
    await deleteSubscriber({ subscriberId: subscriber.subscriberId });
    setIsDeleteModalOpen(false);

    const hasSingleSubscriber = subscribersCount === 1;

    if (hasSingleSubscriber) {
      queryClient.invalidateQueries({
        queryKey: [QueryKeys.fetchSubscribers],
      });
      navigateToSubscribersFirstPage();

      return;
    }

    const hasTwoSubscribersInternalIds = firstTwoSubscribersInternalIds.length === 2 && !hasSingleSubscriber;
    const firstSubscriberInternalId = firstTwoSubscribersInternalIds[0];
    const isFirstSubscriberBeingDeleted = subscriber._id === firstSubscriberInternalId;
    let afterCursor = firstSubscriberInternalId;

    /**
     * If the first subscriber is being deleted and there are more than one subscribers on the list then
     * fetch the list from the second subscriber onwards.
     */
    if (isFirstSubscriberBeingDeleted && hasTwoSubscribersInternalIds) {
      afterCursor = firstTwoSubscribersInternalIds[1];
    }

    handleNavigationAfterDelete(afterCursor);
  };

  return (
    <>
      <TableRow key={subscriber.subscriberId} className="group relative isolate cursor-pointer">
        <SubscriberTableCell to={subscriberLink}>
          <div className="flex items-center gap-3">
            {isProfileHidden ? (
              <HiddenAvatar size={40} />
            ) : (
              <Avatar>
                <AvatarImage src={subscriber.avatar || undefined} />
                <AvatarFallback>{subscriberTitle[0]}</AvatarFallback>
              </Avatar>
            )}
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                {isProfileHidden ? (
                  <HiddenValue className="relative z-10" />
                ) : (
                  <TruncatedText className="text-text-strong max-w-[36ch] font-medium">{subscriberTitle}</TruncatedText>
                )}
                {isAutoCreated ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Badge variant="lighter" color="gray" size="sm" className="z-10 shrink-0">
                        Auto-created
                      </Badge>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">
                      Created automatically from an inbound message to an agent (e.g. an open-access email agent). It
                      merges into a matching subscriber if one signs up with the same email.
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
              <div className="flex items-center gap-1 transition-opacity duration-200">
                <TruncatedText className="text-text-soft font-code block max-w-[40ch] text-xs">
                  {subscriber.subscriberId}
                </TruncatedText>
                <CopyButton
                  className="z-10 flex size-2 p-0 px-1 opacity-0 group-hover:opacity-100"
                  valueToCopy={subscriber.subscriberId}
                  size="2xs"
                />
              </div>
            </div>
          </div>
        </SubscriberTableCell>
        <SubscriberTableCell to={subscriberLink}>
          {isHiddenValue(subscriber.email) ? (
            <HiddenValue className="relative z-10" />
          ) : (
            <TruncatedText className="relative z-10 max-w-[28ch]">{subscriber.email || '-'}</TruncatedText>
          )}
        </SubscriberTableCell>
        <SubscriberTableCell to={subscriberLink}>
          {isHiddenValue(subscriber.phone) ? <HiddenValue className="relative z-10" /> : subscriber.phone || '-'}
        </SubscriberTableCell>
        <SubscriberTableCell to={subscriberLink}>
          <TimeDisplayHoverCard date={new Date(subscriber.createdAt)}>
            {formatDateSimple(subscriber.createdAt)}
          </TimeDisplayHoverCard>
        </SubscriberTableCell>
        <SubscriberTableCell to={subscriberLink}>
          <TimeDisplayHoverCard date={new Date(subscriber.updatedAt)}>
            {formatDateSimple(subscriber.updatedAt)}
          </TimeDisplayHoverCard>
        </SubscriberTableCell>
        <SubscriberTableCell className="w-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <CompactButton icon={RiMore2Fill} variant="ghost" className="z-10 h-8 w-8 p-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56" onClick={stopPropagation} onCloseAutoFocus={handleMenuCloseAutoFocus}>
              <DropdownMenuGroup>
                {openCopilot && (
                  <DropdownMenuItem
                    className="cursor-pointer"
                    onClick={() => {
                      isAskingCopilotRef.current = true;
                    }}
                  >
                    <BroomSparkle />
                    Ask Copilot
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className="cursor-pointer"
                  onClick={() => {
                    navigator.clipboard.writeText(subscriber.subscriberId);
                  }}
                >
                  <RiFileCopyLine />
                  Copy identifier
                </DropdownMenuItem>
                <Protect permission={PermissionsEnum.NOTIFICATION_READ}>
                  <DropdownMenuItem asChild className="cursor-pointer">
                    <Link
                      to={
                        buildRoute(ROUTES.ACTIVITY_FEED, {
                          environmentSlug: currentEnvironment?.slug ?? '',
                        }) +
                        '?' +
                        new URLSearchParams({ subscriberId: subscriber.subscriberId }).toString()
                      }
                    >
                      <RiPulseFill />
                      View activity
                    </Link>
                  </DropdownMenuItem>
                </Protect>
                <Protect permission={PermissionsEnum.SUBSCRIBER_WRITE}>
                  <DropdownMenuItem
                    className="text-destructive cursor-pointer"
                    onClick={() => {
                      setTimeout(() => setIsDeleteModalOpen(true), 0);
                    }}
                  >
                    <RiDeleteBin2Line />
                    Delete subscriber
                  </DropdownMenuItem>
                </Protect>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </SubscriberTableCell>
      </TableRow>
      <ConfirmationModal
        open={isDeleteModalOpen}
        onOpenChange={setIsDeleteModalOpen}
        onConfirm={handleDeletion}
        title={`Delete subscriber`}
        description={
          <span>
            Are you sure you want to delete subscriber{' '}
            <TruncatedText className="max-w-[20ch] font-bold">{subscriberTitle}</TruncatedText>? This action cannot be
            undone.
          </span>
        }
        confirmButtonText="Delete subscriber"
        isLoading={isDeleteSubscriberPending}
      />
    </>
  );
};

export const SubscriberRowSkeleton = () => {
  return (
    <TableRow className="group relative isolate">
      <TableCell className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="space-y-1">
          <Skeleton className="h-5 w-[20ch]" />
          <Skeleton className="h-3 w-[15ch] rounded-full" />
        </div>
      </TableCell>
      <TableCell>
        <Skeleton className="h-5 w-[6ch] rounded-full" />
      </TableCell>
      <TableCell>
        <Skeleton className="h-5 w-[8ch] rounded-full" />
      </TableCell>
      <TableCell>
        <Skeleton className="h-5 w-[7ch] rounded-full" />
      </TableCell>
      <TableCell>
        <Skeleton className="h-5 w-[14ch] rounded-full" />
      </TableCell>
      <TableCell className="w-1">
        <RiMore2Fill className="size-4 opacity-50" />
      </TableCell>
    </TableRow>
  );
};
