import { ReactNode } from 'react';
import { useEnvironment } from '@/context/environment/hooks';
import { useFetchEnvironmentVariables } from '@/hooks/use-fetch-environment-variables';
import { useIsRestrictedInProduction } from '@/hooks/use-is-restricted-in-production';
import { useTestHttpEndpoint } from '@/hooks/use-test-http-endpoint';
import {
  HttpRequestTestContext,
  type HttpRequestTestContextType,
  mergePreviewPayloadWithEnvironmentVariables,
} from './http-request-test-context';

export function HttpRequestTestProvider({ children }: { children: ReactNode }) {
  const { triggerTest: trigger, isTestPending, testError, testResult, resetTest } = useTestHttpEndpoint();
  const canTest = !useIsRestrictedInProduction();
  const { currentEnvironment } = useEnvironment();
  const { data: envVariables = [] } = useFetchEnvironmentVariables({ enabled: !!currentEnvironment?._id });

  async function triggerTest(params: Parameters<HttpRequestTestContextType['triggerTest']>[0]) {
    const enrichedPayload = mergePreviewPayloadWithEnvironmentVariables(
      params.previewPayload,
      envVariables,
      currentEnvironment?._id
    );

    return trigger({ ...params, previewPayload: enrichedPayload } as Parameters<typeof trigger>[0]);
  }

  return (
    <HttpRequestTestContext.Provider value={{ testResult, isTestPending, canTest, testError, triggerTest, resetTest }}>
      {children}
    </HttpRequestTestContext.Provider>
  );
}
