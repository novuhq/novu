import { ClickHouseService } from '@novu/application-generic';
import { ApiServiceLevelEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { addDays, startOfDay, subDays } from 'date-fns';
import { Types } from 'mongoose';
import { ReportTypeEnum } from '../dtos/shared.dto';

const WORKFLOW_RUN_COUNT_TABLE = 'workflow_run_count';

type CountRow = { date: Date; eventType: string; triggerIdentifier: string; count: number };

describe('Activity - /activity/charts (GET) workflow run charts #novu-v2', () => {
  let session: UserSession;
  let clickHouseService: ClickHouseService;

  const today = startOfDay(new Date());
  const utcDay = (date: Date) => date.toISOString().split('T')[0];

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);
    clickHouseService = session.testServer?.getService(ClickHouseService);
  });

  async function insertCounts(rows: CountRow[]) {
    await clickHouseService.insert(
      WORKFLOW_RUN_COUNT_TABLE,
      rows.map((row) => ({
        date: utcDay(row.date),
        organization_id: session.organization._id,
        environment_id: session.environment._id,
        event_type: row.eventType,
        workflow_run_id: row.triggerIdentifier,
        count: row.count,
        expires_at: utcDay(addDays(today, 100)),
      })),
      { asyncInsert: false }
    );
  }

  async function getCharts(reportTypes: ReportTypeEnum[], extraQuery = '') {
    const createdAtGte = new Date(`${utcDay(subDays(new Date(), 2))}T00:00:00.000Z`).toISOString();
    const reportQuery = reportTypes.map((type) => `reportType=${type}`).join('&');
    const { body } = await session.testAgent
      .get(`/v1/activity/charts?${reportQuery}&createdAtGte=${createdAtGte}${extraQuery}`)
      .expect(200);

    return body.data;
  }

  it('reads every workflow run chart from workflow_run_count', async () => {
    const now = new Date();
    const yesterday = subDays(now, 1);
    const previousPeriodDay = subDays(now, 4);

    await insertCounts([
      { date: now, eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-a', count: 3 },
      { date: yesterday, eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-a', count: 2 },
      { date: yesterday, eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-b', count: 1 },
      { date: yesterday, eventType: 'workflow_run_status_completed', triggerIdentifier: 'wf-a', count: 2 },
      { date: yesterday, eventType: 'workflow_run_status_error', triggerIdentifier: 'wf-b', count: 1 },
      { date: previousPeriodDay, eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-a', count: 4 },
    ]);

    const data = await getCharts([
      ReportTypeEnum.WORKFLOW_RUNS_METRIC,
      ReportTypeEnum.WORKFLOW_RUNS_TREND,
      ReportTypeEnum.WORKFLOW_BY_VOLUME,
      ReportTypeEnum.WORKFLOW_RUNS_COUNT,
    ]);

    expect(data[ReportTypeEnum.WORKFLOW_RUNS_METRIC]).to.deep.equal({ currentPeriod: 6, previousPeriod: 4 });
    expect(data[ReportTypeEnum.WORKFLOW_RUNS_COUNT]).to.deep.equal({ count: 6 });
    expect(data[ReportTypeEnum.WORKFLOW_BY_VOLUME]).to.deep.equal([
      { workflowName: 'wf-a', count: 5 },
      { workflowName: 'wf-b', count: 1 },
    ]);

    const trend = data[ReportTypeEnum.WORKFLOW_RUNS_TREND] as Array<{
      timestamp: string;
      processing: number;
      completed: number;
      error: number;
    }>;
    const trendByDay = new Map(trend.map((point) => [point.timestamp, point]));

    expect(trendByDay.get(utcDay(yesterday))).to.include({ processing: 3, completed: 2, error: 1 });
    expect(trendByDay.get(utcDay(now))).to.include({ processing: 3, completed: 0, error: 0 });
  });

  it('does not count rows of another environment', async () => {
    await clickHouseService.insert(
      WORKFLOW_RUN_COUNT_TABLE,
      [
        {
          date: utcDay(new Date()),
          organization_id: session.organization._id,
          environment_id: 'another-environment',
          event_type: 'workflow_run_status_processing',
          workflow_run_id: 'wf-a',
          count: 7,
          expires_at: utcDay(addDays(today, 100)),
        },
      ],
      { asyncInsert: false }
    );

    const data = await getCharts([ReportTypeEnum.WORKFLOW_RUNS_METRIC, ReportTypeEnum.WORKFLOW_RUNS_COUNT]);

    expect(data[ReportTypeEnum.WORKFLOW_RUNS_METRIC]).to.deep.equal({ currentPeriod: 0, previousPeriod: 0 });
    expect(data[ReportTypeEnum.WORKFLOW_RUNS_COUNT]).to.deep.equal({ count: 0 });
  });

  it("filters the workflow run charts by workflow, through the workflow's trigger identifier", async () => {
    const workflow = await session.createTemplate();
    const triggerIdentifier = workflow.triggers[0].identifier;
    const now = new Date();

    await insertCounts([
      { date: now, eventType: 'workflow_run_status_processing', triggerIdentifier, count: 2 },
      { date: now, eventType: 'workflow_run_status_completed', triggerIdentifier, count: 2 },
      { date: subDays(now, 4), eventType: 'workflow_run_status_processing', triggerIdentifier, count: 1 },
      { date: now, eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-other', count: 5 },
      { date: now, eventType: 'workflow_run_status_completed', triggerIdentifier: 'wf-other', count: 5 },
    ]);

    const data = await getCharts(
      [ReportTypeEnum.WORKFLOW_RUNS_METRIC, ReportTypeEnum.WORKFLOW_RUNS_TREND, ReportTypeEnum.WORKFLOW_BY_VOLUME],
      `&workflowIds[]=${workflow._id}`
    );

    expect(data[ReportTypeEnum.WORKFLOW_RUNS_METRIC]).to.deep.equal({ currentPeriod: 2, previousPeriod: 1 });
    expect(data[ReportTypeEnum.WORKFLOW_BY_VOLUME]).to.deep.equal([{ workflowName: workflow.name, count: 2 }]);

    const trend = data[ReportTypeEnum.WORKFLOW_RUNS_TREND] as Array<{ timestamp: string; completed: number }>;
    expect(trend.find((point) => point.timestamp === utcDay(now))).to.include({ processing: 2, completed: 2 });
  });

  it("keeps a deleted workflow's runs in the charts filtered by it", async () => {
    const workflow = await session.createTemplate();
    const triggerIdentifier = workflow.triggers[0].identifier;

    await insertCounts([
      { date: new Date(), eventType: 'workflow_run_status_processing', triggerIdentifier, count: 3 },
    ]);
    await session.testAgent.delete(`/v2/workflows/${workflow._id}`).expect(204);

    const data = await getCharts(
      [ReportTypeEnum.WORKFLOW_RUNS_METRIC, ReportTypeEnum.WORKFLOW_BY_VOLUME],
      `&workflowIds[]=${workflow._id}`
    );

    expect(data[ReportTypeEnum.WORKFLOW_RUNS_METRIC]).to.deep.equal({ currentPeriod: 3, previousPeriod: 0 });
    expect(data[ReportTypeEnum.WORKFLOW_BY_VOLUME]).to.deep.equal([{ workflowName: triggerIdentifier, count: 3 }]);
  });

  it("shows no workflow runs for a workflow filter that matches none of the environment's workflows", async () => {
    await insertCounts([
      { date: new Date(), eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-a', count: 4 },
    ]);

    const data = await getCharts(
      [ReportTypeEnum.WORKFLOW_RUNS_METRIC, ReportTypeEnum.WORKFLOW_RUNS_TREND, ReportTypeEnum.WORKFLOW_BY_VOLUME],
      `&workflowIds[]=${new Types.ObjectId().toString()}`
    );

    expect(data[ReportTypeEnum.WORKFLOW_RUNS_METRIC]).to.deep.equal({ currentPeriod: 0, previousPeriod: 0 });
    expect(data[ReportTypeEnum.WORKFLOW_BY_VOLUME]).to.deep.equal([]);

    const trend = data[ReportTypeEnum.WORKFLOW_RUNS_TREND] as Array<{ processing: number }>;
    expect(trend.every((point) => point.processing === 0)).to.equal(true);
  });

  it('counts from notifications when a granular filter is set', async () => {
    await insertCounts([
      { date: new Date(), eventType: 'workflow_run_status_processing', triggerIdentifier: 'wf-a', count: 3 },
    ]);

    const data = await getCharts(
      [ReportTypeEnum.WORKFLOW_RUNS_COUNT, ReportTypeEnum.WORKFLOW_RUNS_METRIC],
      '&subscriberIds=nobody-1&subscriberIds=nobody-2'
    );

    expect(data[ReportTypeEnum.WORKFLOW_RUNS_COUNT]).to.deep.equal({ count: 0 });
    expect(data[ReportTypeEnum.WORKFLOW_RUNS_METRIC]).to.deep.equal({ currentPeriod: 3, previousPeriod: 0 });
  });
});
