import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/primitives/tabs';
import type { RequestLog } from '../../types/logs';
import { ApiTracesContent } from './api-traces-content';

type RequestTracesContentProps = {
  log: RequestLog;
};

/** The request's trace on its own, for requests without workflow runs: inbound email and triggers the API rejected. */
export function RequestTracesContent({ log }: RequestTracesContentProps) {
  return (
    <Tabs defaultValue="trace">
      <TabsList variant="regular" className="bg-bg-weak">
        <TabsTrigger variant="regular" size="md" value="trace" className="h-[36px]">
          Trace
        </TabsTrigger>
      </TabsList>

      <TabsContent value="trace">
        <ApiTracesContent log={log} />
      </TabsContent>
    </Tabs>
  );
}
