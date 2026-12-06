import { PermissionsEnum } from '@novu/shared';
import { useState } from 'react';
import { RiAddLine } from 'react-icons/ri';
import { Outlet, useNavigate } from 'react-router-dom';
import { PageMeta } from '@/components/page-meta';
import { PermissionButton } from '@/components/primitives/permission-button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/primitives/tabs';
import { buildRoute, ROUTES } from '@/utils/routes';
import { DashboardLayout } from '../components/dashboard-layout';
import { DataSourcesEmptyState } from '../components/integrations/components/data-sources-empty-state';
import { IntegrationSearchInput } from '../components/integrations/components/integration-search-input';
import { IntegrationsList } from '../components/integrations/components/integrations-list';
import { TableIntegration } from '../components/integrations/types';

const INTEGRATION_STORE_TABS = [
  { value: 'channels', label: 'Channels' },
  { value: 'agents-connectors', label: 'Agents & connectors' },
  { value: 'data-sources', label: 'Data sources' },
] as const;

type IntegrationStoreTab = (typeof INTEGRATION_STORE_TABS)[number]['value'];

// Tabs and content sit 10px in, the content 24px under the tabs, as in the Integration store Figma.
const TAB_CONTENT_CLASS_NAME = 'mt-0! px-2.5 pt-6 pb-2.5';
const TABS_WITH_CONTENT: readonly IntegrationStoreTab[] = ['channels', 'data-sources'];

export function IntegrationsListPage() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<IntegrationStoreTab>('channels');

  const onItemClick = (item: TableIntegration) => {
    navigate(buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId: item.integrationId }));
  };

  const onAddIntegrationClickCallback = () => navigate(ROUTES.INTEGRATIONS_CONNECT);

  return (
    <>
      <PageMeta title="Integration Store" />
      <DashboardLayout
        headerStartItems={
          <h1 className="text-foreground-950 flex items-center gap-1">
            <span>Integration Store</span>
          </h1>
        }
      >
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as IntegrationStoreTab)}
          className="-mx-2 -mt-2"
        >
          <div className="border-stroke-soft flex items-center gap-3 border-b px-2.5">
            <TabsList variant="regular" className="w-auto gap-6 border-0! px-0!">
              {INTEGRATION_STORE_TABS.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value} variant="regular" size="lg" className="px-0! py-3!">
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="ml-auto flex items-center gap-2">
              <IntegrationSearchInput value={searchQuery} onChange={setSearchQuery} />
              <PermissionButton
                permission={PermissionsEnum.INTEGRATION_WRITE}
                size="xs"
                variant="primary"
                mode="gradient"
                leadingIcon={RiAddLine}
                onClick={onAddIntegrationClickCallback}
              >
                Add provider
              </PermissionButton>
            </div>
          </div>
          <TabsContent value="channels" className={TAB_CONTENT_CLASS_NAME}>
            {/* Every channel, Tool last; Tool shows only where the tool channel is turned on. */}
            <IntegrationsList onItemClick={onItemClick} searchQuery={searchQuery} showZeroState />
          </TabsContent>
          <TabsContent value="data-sources" className={TAB_CONTENT_CLASS_NAME}>
            <DataSourcesEmptyState />
          </TabsContent>
          {INTEGRATION_STORE_TABS.filter((tab) => !TABS_WITH_CONTENT.includes(tab.value)).map((tab) => (
            <TabsContent key={tab.value} value={tab.value} className={TAB_CONTENT_CLASS_NAME}>
              <div className="text-text-soft text-paragraph-sm flex min-h-[200px] items-center justify-center">
                {tab.label} are coming soon.
              </div>
            </TabsContent>
          ))}
        </Tabs>
        <Outlet />
      </DashboardLayout>
    </>
  );
}
