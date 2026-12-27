import { BadRequestException } from '@nestjs/common';
import {
  ChatProviderIdEnum,
  type ICredentials,
  isMaskedSecret,
  restoreMaskedConfigurations,
  restoreMaskedCredentials,
} from '@novu/shared';
import { normalizeOutboundHttpUrl } from '@novu/shared/utils/ssrf-url-validation';
import { assertNoMasksForNewUrl } from '../../shared/services/credentials-view.service';

/** Chat providers that send their stored secret to the server saved as `baseUrl`, and nowhere else. */
const PINNED_SERVER_PROVIDERS: readonly string[] = [ChatProviderIdEnum.RocketChat, ChatProviderIdEnum.GetStream];

function serverOrigin(credentials: object | undefined): string | undefined {
  const url = normalizeOutboundHttpUrl((credentials as ICredentials | undefined)?.baseUrl ?? '');

  return url ? new URL(url).origin : undefined;
}

/**
 * Whoever only sees a secret's mask must not be able to have the secret sent to a server they choose, by changing the
 * saved server or by removing it. An integration without one isn't pinned yet, so adding the first server is fine.
 */
function assertServerKeptForMasks(providerId: string, credentials: object, storedCredentials?: object): void {
  if (!PINNED_SERVER_PROVIDERS.includes(providerId)) {
    return;
  }

  const isPinned = Boolean((storedCredentials as ICredentials | undefined)?.baseUrl?.trim());
  const origin = serverOrigin(credentials);
  if (!isPinned || (origin && origin === serverOrigin(storedCredentials))) {
    return;
  }

  assertNoMasksForNewUrl(
    Object.entries(credentials)
      .filter(([, value]) => isMaskedSecret(value))
      .map(([key]) => key)
  );
}

function assertAllRestored(kind: 'credentials' | 'configurations', unresolvedKeys: string[]): void {
  if (unresolvedKeys.length > 0) {
    throw new BadRequestException(
      `Masked values can't be saved as ${kind}: ${unresolvedKeys.join(', ')}. Send the full secret instead.`
    );
  }
}

/**
 * Clients only ever see a secret as its mask, and send the mask back to keep the secret as it is.
 * Returns the credentials to save, with the stored secret in place of each mask.
 */
export function restoreMaskedIntegrationCredentials<T extends object>(
  providerId: string,
  credentials: T,
  storedCredentials: object | undefined
): T {
  const restored = restoreMaskedCredentials(providerId, credentials, storedCredentials);
  assertAllRestored('credentials', restored.unresolvedKeys);
  assertServerKeptForMasks(providerId, credentials, storedCredentials);

  return restored.credentials;
}

/** The same for settings, whose secret is the inbound webhook signing key. */
export function restoreMaskedIntegrationConfigurations<T extends object>(
  configurations: T,
  storedConfigurations: object | undefined
): T {
  const restored = restoreMaskedConfigurations(configurations, storedConfigurations);
  assertAllRestored('configurations', restored.unresolvedKeys);

  return restored.configurations;
}
