import { randomBytes } from 'node:crypto';
import { ModuleRef } from '@nestjs/core';
import {
  AuditEvent,
  AuditEventEntity,
  AuditEventRepository,
  CommunityUserRepository,
  EnvironmentRepository,
} from '@novu/dal';
import {
  ApiServiceLevelEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditActorSummary,
  type IAuditEvent,
  type IAuditEventActor,
  type IAuditEventSummary,
  type IAuditEventsPage,
  MemberRoleEnum,
  PermissionsEnum,
  StepTypeEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const MINUTE = 60 * 1000;

/**
 * The test server can't reach Clerk, so the members repositories get a Clerk that holds these Clerk users as the
 * organization's members, for the list's "Former member", and these accounts of people with no Novu user here, as the
 * Novu id each keeps to its Clerk id.
 */
function useClerkMembers(memberClerkIds: string[] | Error, accounts: Record<string, string> = {}) {
  const getOrganizationMembershipList = sinon.stub().callsFake(async (params: { userId?: string[] }) => {
    if (memberClerkIds instanceof Error) {
      throw memberClerkIds;
    }

    return {
      data: (params.userId ?? [])
        .filter((userId) => memberClerkIds.includes(userId))
        .map((userId) => ({ publicUserData: { userId } })),
    };
  });
  const getUserList = sinon.stub().callsFake(async (params: { externalId: string[] }) => {
    if (memberClerkIds instanceof Error) {
      throw memberClerkIds;
    }

    return {
      data: params.externalId
        .filter((novuId) => novuId in accounts)
        .map((novuId) => ({ id: accounts[novuId], externalId: novuId })),
    };
  });
  const moduleRef: ModuleRef = testServer.getService(ModuleRef);

  for (const repository of new Set(moduleRef.get('MEMBER_REPOSITORY', { strict: false, each: true }))) {
    if (repository && typeof repository === 'object' && 'clerkClient' in repository) {
      sinon.replace(
        // biome-ignore lint/plugin: the repository keeps its Clerk client private, so the test swaps it in place
        repository as unknown as { clerkClient: unknown },
        'clerkClient',
        { organizations: { getOrganizationMembershipList }, users: { getUserList } }
      );
    }
  }

  return getOrganizationMembershipList;
}

describe('Reading the audit log #novu-v2', () => {
  const auditEventRepository = new AuditEventRepository();
  const environmentRepository = new EnvironmentRepository();
  const savedEnv = {
    flag: process.env.IS_AUDIT_LOGS_ENABLED,
    rbac: process.env.IS_RBAC_ENABLED,
    selfHosted: process.env.IS_SELF_HOSTED,
  };
  const now = Date.now();
  const keyCreatedByEmma: IAuditEventActor = {
    type: AuditActorTypeEnum.SECRET_KEY,
    id: 'key-hash-1',
    keyLast4: 'a1b2',
    createdBy: { id: 'user-emma', name: 'Emma Wright', email: 'emma@acme.com' },
  };
  let session: UserSession;
  let member: IAuditEventActor;
  let productionId: string;
  let events: Record<'wfUpdated' | 'keyRegenerated' | 'roleChanged' | 'wfDeleted' | 'integration', AuditEventEntity>;
  let otherOrganizationEvent: AuditEventEntity;

  before(() => {
    process.env.IS_AUDIT_LOGS_ENABLED = 'true';
  });

  after(() => {
    restore('IS_AUDIT_LOGS_ENABLED', savedEnv.flag);
    restore('IS_RBAC_ENABLED', savedEnv.rbac);
    restore('IS_SELF_HOSTED', savedEnv.selfHosted);
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);

    const production = await environmentRepository.findOne(
      { _organizationId: session.organization._id, name: 'Production' },
      '_id'
    );
    productionId = production?._id as string;
    const developmentId = session.environment._id;
    // The session's person is still a member of the organization, as Clerk says.
    useClerkMembers([session.user.externalId as string]);
    member = {
      type: AuditActorTypeEnum.MEMBER,
      id: session.user._id,
      name: 'Emma Wright',
      role: MemberRoleEnum.ADMIN,
      imageUrl: 'https://img.example.com/emma.png',
    };

    // Created oldest first, so their ids follow their times as real events' do.
    events = {
      wfUpdated: await seed({
        _environmentId: developmentId,
        environmentName: 'Development',
        action: AuditActionEnum.WORKFLOW_UPDATED,
        actor: member,
        source: AuditSourceEnum.DASHBOARD,
        resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-old', identifier: 'payment-failed', name: 'Paid' },
        changes: [{ field: 'name', before: 'Payment', after: 'Paid' }],
        run: { id: 'run-1', saves: 3, firstSaveAt: at(60), lastSaveAt: at(50) },
        ip: '192.0.2.10',
        occurredAt: at(50),
      }),
      keyRegenerated: await seed({
        _environmentId: productionId,
        environmentName: 'Production',
        action: AuditActionEnum.API_KEY_REGENERATED,
        actor: keyCreatedByEmma,
        source: AuditSourceEnum.API,
        resource: { type: AuditResourceTypeEnum.API_KEY, id: 'key-1', name: '…a1b2' },
        ip: '203.0.113.42',
        occurredAt: at(40),
      }),
      roleChanged: await seed({
        action: AuditActionEnum.MEMBER_ROLE_CHANGED,
        actor: { type: AuditActorTypeEnum.UNKNOWN },
        source: AuditSourceEnum.DASHBOARD,
        resource: { type: AuditResourceTypeEnum.MEMBER, id: 'user-2', name: 'Liam Chen' },
        changes: [{ field: 'role', after: 'admin' }],
        ip: '198.51.100.7',
        occurredAt: at(30),
      }),
      wfDeleted: await seed({
        _environmentId: developmentId,
        environmentName: 'Development',
        action: AuditActionEnum.WORKFLOW_DELETED,
        actor: { type: AuditActorTypeEnum.SECRET_KEY, id: 'key-hash-2', keyLast4: 'f2a9' },
        source: AuditSourceEnum.CLI,
        resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-new', identifier: 'payment-failed', name: 'Paid' },
        ip: '203.0.113.42',
        occurredAt: at(20),
      }),
      integration: await seed({
        _environmentId: productionId,
        environmentName: 'Production',
        action: AuditActionEnum.INTEGRATION_CREATED,
        actor: member,
        source: AuditSourceEnum.COPILOT,
        resource: { type: AuditResourceTypeEnum.INTEGRATION, id: 'int-1', name: 'SendGrid' },
        occurredAt: at(10),
      }),
    };

    // Another organization's event that matches every filter below.
    otherOrganizationEvent = await seed({
      _organizationId: AuditEventRepository.createObjectId(),
      action: AuditActionEnum.WORKFLOW_DELETED,
      actor: { type: AuditActorTypeEnum.SECRET_KEY, id: 'key-hash-1', keyLast4: 'a1b2' },
      source: AuditSourceEnum.CLI,
      resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-old', identifier: 'payment-failed' },
      ip: '203.0.113.42',
      occurredAt: at(5),
    });
  });

  afterEach(() => {
    restore('IS_RBAC_ENABLED', savedEnv.rbac);
    restore('IS_SELF_HOSTED', savedEnv.selfHosted);
    process.env.IS_AUDIT_LOGS_ENABLED = 'true';
  });

  function at(minutesAgo: number): Date {
    return new Date(now - minutesAgo * MINUTE);
  }

  async function seed(event: Partial<AuditEventEntity> & { occurredAt: Date }): Promise<AuditEventEntity> {
    return auditEventRepository.create({
      _organizationId: session.organization._id,
      changes: [],
      expireAt: new Date(event.occurredAt.getTime() + 365 * 24 * 60 * MINUTE),
      ...event,
    } as AuditEventEntity);
  }

  function list(query = '', authorization = session.token) {
    return session.testAgent.get(`/v2/audit-logs${query}`).set('Authorization', authorization);
  }

  function readWith(path: string, authorization: string) {
    return session.testAgent.get(`/v2/audit-logs${path}`).set('Authorization', authorization);
  }

  /** The read routes besides the list: the Actor filter's list, one event and a resource's card. */
  function readRoutesOtherThanTheList(): string[] {
    return ['/actors', `/${events.integration._id}`, '/resources/int-1'];
  }

  async function idsOf(query = ''): Promise<string[]> {
    const { body, statusCode } = await list(query);

    expect(statusCode, JSON.stringify(body)).to.equal(200);

    return (body as IAuditEventsPage).data.map((event) => event.id);
  }

  function idsFor(...names: Array<keyof typeof events>): string[] {
    return names.map((name) => events[name]._id);
  }

  it("lists every environment's and the organization's own events, newest first, and no other organization's", async () => {
    const { body } = await list();

    expect((body as IAuditEventsPage).data.map((event) => event.id)).to.deep.equal(
      idsFor('integration', 'wfDeleted', 'roleChanged', 'keyRegenerated', 'wfUpdated')
    );
    expect(body.next).to.equal(null);
    expect(body.previous).to.equal(null);
    expect(body.data.map((event: IAuditEvent) => event.id)).to.not.include(otherOrganizationEvent._id);
  });

  it('lists each event as a summary: its environment, actor, resource and run, without its changes', async () => {
    const { body } = await list();
    const byId = new Map<string, IAuditEventSummary>(
      (body as IAuditEventsPage).data.map((event): [string, IAuditEventSummary] => [event.id, event])
    );
    const updated = byId.get(events.wfUpdated._id);

    expect(updated).to.deep.include({
      action: AuditActionEnum.WORKFLOW_UPDATED,
      organizationId: session.organization._id,
      environment: { id: session.environment._id, name: 'Development' },
      source: AuditSourceEnum.DASHBOARD,
      ip: '192.0.2.10',
      occurredAt: at(50).toISOString(),
    });
    expect(updated?.actor).to.deep.equal({ ...member, isFormerMember: false });
    expect(byId.get(events.keyRegenerated._id)?.actor).to.deep.equal(keyCreatedByEmma);
    expect(updated?.run).to.deep.equal({
      id: 'run-1',
      saves: 3,
      firstSaveAt: at(60).toISOString(),
      lastSaveAt: at(50).toISOString(),
    });
    expect(byId.get(events.roleChanged._id)?.environment).to.equal(null);

    for (const event of byId.values()) {
      expect(event, event.id).to.not.have.property('changes');
    }
  });

  it("reads a list page without the changes and a run's saves, so MongoDB never sends them", async () => {
    const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');

    try {
      await idsOf();

      expect(find.lastCall.args[1]).to.deep.equal({ changes: 0, saves: 0 });
    } finally {
      find.restore();
    }
  });

  it('returns one event whole, with the changes the list leaves out', async () => {
    const { body, statusCode } = await session.testAgent.get(`/v2/audit-logs/${events.wfUpdated._id}`);
    const event = body.data as IAuditEvent;

    expect(statusCode).to.equal(200);
    expect(event.changes).to.deep.equal([{ field: 'name', before: 'Payment', after: 'Paid' }]);
    expect(event.run).to.deep.equal({
      id: 'run-1',
      saves: 3,
      firstSaveAt: at(60).toISOString(),
      lastSaveAt: at(50).toISOString(),
    });
    expect(event).to.deep.include({ id: events.wfUpdated._id, ip: '192.0.2.10', occurredAt: at(50).toISOString() });
  });

  it('pages back and forth with the next and previous cursors', async () => {
    const first = (await list('?limit=2')).body as IAuditEventsPage;
    const second = (await list(`?limit=2&cursor=${first.next}`)).body as IAuditEventsPage;
    const third = (await list(`?limit=2&cursor=${second.next}`)).body as IAuditEventsPage;
    const backToFirst = (await list(`?limit=2&cursor=${second.previous}`)).body as IAuditEventsPage;

    expect(first.data.map((event) => event.id)).to.deep.equal(idsFor('integration', 'wfDeleted'));
    expect(first.previous).to.equal(null);
    expect(second.data.map((event) => event.id)).to.deep.equal(idsFor('roleChanged', 'keyRegenerated'));
    expect(third.data.map((event) => event.id)).to.deep.equal(idsFor('wfUpdated'));
    expect(third.next).to.equal(null);
    expect(third.previous).to.be.a('string');
    expect(backToFirst.data.map((event) => event.id)).to.deep.equal(idsFor('integration', 'wfDeleted'));
    expect(backToFirst.previous).to.equal(null);
  });

  it('counts the events that match the filters, the same on every page, leaving out other organizations', async () => {
    const first = (await list('?limit=2')).body as IAuditEventsPage;
    const second = (await list(`?limit=2&cursor=${first.next}`)).body as IAuditEventsPage;
    const backToFirst = (await list(`?limit=2&cursor=${second.previous}`)).body as IAuditEventsPage;

    for (const page of [first, second, backToFirst]) {
      expect(page).to.deep.include({ totalCount: 5, totalCountCapped: false });
    }

    for (const [query, totalCount] of [
      ['actions=workflow.*', 2],
      [`environmentIds=${productionId}`, 2],
      [`environmentIds=${productionId}&organizationWide=true`, 3],
      ['resourceId=payment-failed', 2],
      ['ip=203.0', 2],
      [`occurredGte=${at(35).toISOString()}`, 3],
      [`sources=${AuditSourceEnum.CLI}&ip=192.0.2.10`, 0],
    ] as const) {
      const { body } = await list(`?limit=1&${query}`);

      expect(body, query).to.deep.include({ totalCount, totalCountCapped: false });
    }
  });

  describe('rows that share a time', () => {
    let shared: AuditEventEntity[];

    beforeEach(async () => {
      shared = [];

      // Seven rows in one millisecond, between two other rows, told apart only by their ids.
      for (let index = 0; index < 7; index += 1) {
        shared.push(
          await seed({
            action: AuditActionEnum.MEMBER_ROLE_CHANGED,
            actor: { type: AuditActorTypeEnum.UNKNOWN },
            source: AuditSourceEnum.DASHBOARD,
            resource: { type: AuditResourceTypeEnum.MEMBER, id: `user-shared-${index}`, name: `Shared ${index}` },
            occurredAt: at(25),
          })
        );
      }
    });

    /** Every page from the newest to the oldest, then every page back again by the previous cursors. */
    async function walk(query: string): Promise<{ older: string[]; newer: string[] }> {
      const read = async (cursor?: string) =>
        (await list(`?limit=3${query}${cursor ? `&cursor=${cursor}` : ''}`)).body as IAuditEventsPage;
      const pages = [await read()];

      while (pages[pages.length - 1].next && pages.length < 20) {
        pages.push(await read(pages[pages.length - 1].next ?? undefined));
      }

      const pagesBack = [pages[pages.length - 1]];

      while (pagesBack[0].previous && pagesBack.length < 20) {
        pagesBack.unshift(await read(pagesBack[0].previous ?? undefined));
      }

      return {
        older: pages.flatMap((page) => page.data.map((event) => event.id)),
        newer: pagesBack.flatMap((page) => page.data.map((event) => event.id)),
      };
    }

    it('lists every row once, in order, paging to older rows and back', async () => {
      const sharedNewestFirst = [...shared].reverse().map((event) => event._id);
      const everyRow = [
        ...idsFor('integration', 'wfDeleted'),
        ...sharedNewestFirst,
        ...idsFor('roleChanged', 'keyRegenerated', 'wfUpdated'),
      ];

      expect(await walk('')).to.deep.equal({ older: everyRow, newer: everyRow });

      const range = `&occurredGte=${at(45).toISOString()}&occurredLte=${at(15).toISOString()}`;
      const inRange = [...idsFor('wfDeleted'), ...sharedNewestFirst, ...idsFor('roleChanged', 'keyRegenerated')];

      expect(await walk(range)).to.deep.equal({ older: inRange, newer: inRange });
    });

    it('starts a deeper page at its cursor, without sorting in memory', async () => {
      const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');
      const first = (await list('?limit=3')).body as IAuditEventsPage;

      await list(`?limit=3&cursor=${first.next}`);

      const pageFilter = find.lastCall.args[0];
      const explained = JSON.stringify(
        await AuditEvent.find(pageFilter).sort({ occurredAt: -1, _id: -1 }).limit(4).explain('queryPlanner')
      );
      // The plan Mongo runs, without the ones it weighed and turned down.
      const winningPlan = explained.slice(explained.indexOf('"winningPlan"'), explained.indexOf('"rejectedPlans"'));

      expect(JSON.stringify(pageFilter)).to.include('"occurredAt":{"$lte"');
      expect(winningPlan).to.include('"stage":"IXSCAN"');
      expect(winningPlan).not.to.include('"stage":"SORT"');
    });
  });

  it('keeps a merged update at its first save while its run goes on, and counts its last save as its last change', async () => {
    const firstPage = (await list('?limit=4')).body as IAuditEventsPage;

    await auditEventRepository.update(
      { _id: events.wfUpdated._id, _organizationId: session.organization._id },
      { $set: { 'run.lastSaveAt': at(1), 'run.saves': 4 } }
    );

    // A client paging on from before the save still finds the row on the next page, and nowhere else.
    const nextPage = (await list(`?limit=4&cursor=${firstPage.next}`)).body as IAuditEventsPage;
    expect(nextPage.data.map((event) => event.id)).to.deep.equal(idsFor('wfUpdated'));
    expect((await idsOf()).at(-1)).to.equal(events.wfUpdated._id);

    const { body } = await session.testAgent.get('/v2/audit-logs/resources/wf-old');
    expect(body.data.lastChangedAt).to.equal(at(1).toISOString());
  });

  it('filters by event, source, actor, environment, IP and time', async () => {
    expect(
      await idsOf(`?actions=${AuditActionEnum.API_KEY_REGENERATED}&actions=${AuditActionEnum.MEMBER_ROLE_CHANGED}`)
    ).to.deep.equal(idsFor('roleChanged', 'keyRegenerated'));
    expect(await idsOf(`?sources=${AuditSourceEnum.CLI}`)).to.deep.equal(idsFor('wfDeleted'));
    expect(await idsOf('?actorIds=key-hash-1')).to.deep.equal(idsFor('keyRegenerated'));
    expect(await idsOf(`?actorIds=${session.user._id}`)).to.deep.equal(idsFor('integration', 'wfUpdated'));
    expect(await idsOf(`?actorTypes=${AuditActorTypeEnum.UNKNOWN}`)).to.deep.equal(idsFor('roleChanged'));
    expect(await idsOf(`?environmentIds=${productionId}`)).to.deep.equal(idsFor('integration', 'keyRegenerated'));
    expect(await idsOf('?ip=203.0.113.42')).to.deep.equal(idsFor('wfDeleted', 'keyRegenerated'));
    expect(await idsOf(`?occurredGte=${at(35).toISOString()}&occurredLte=${at(15).toISOString()}`)).to.deep.equal(
      idsFor('wfDeleted', 'roleChanged')
    );
    expect(await idsOf(`?sources=${AuditSourceEnum.CLI}&ip=192.0.2.10`)).to.deep.equal([]);
  });

  describe('deleted resources and former members', () => {
    async function createWorkflow(workflowId: string): Promise<{ _id: string }> {
      const { body } = await session.testAgent
        .post('/v2/workflows')
        .send({
          name: workflowId,
          workflowId,
          source: WorkflowCreationSourceEnum.EDITOR,
          active: true,
          steps: [{ name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: 'Hello' } }],
        })
        .expect(201);

      return body.data;
    }

    it('marks a workflow deleted since as deleted, and one still there as not, in the list and in one event', async () => {
      const kept = await createWorkflow('kept-workflow');
      const gone = await createWorkflow('gone-workflow');
      await session.testAgent.delete(`/v2/workflows/${gone._id}`).expect(204);

      const { body } = await list(`?actions=${AuditActionEnum.WORKFLOW_CREATED}`).expect(200);
      const createdFor = (workflow: { _id: string }) =>
        (body.data as IAuditEvent[]).find((event) => event.resource.id === workflow._id);

      expect(createdFor(kept)?.resource.isDeleted).to.equal(false);
      expect(createdFor(gone)?.resource.isDeleted).to.equal(true);

      const one = await session.testAgent.get(`/v2/audit-logs/${createdFor(gone)?.id}`).expect(200);

      expect(one.body.data.resource.isDeleted).to.equal(true);
    });

    it('marks a secret key deleted since by its hash, and one still there as not', async () => {
      const savedFlag = process.env.IS_MULTIPLE_SECRET_KEYS_ALLOWED;
      process.env.IS_MULTIPLE_SECRET_KEYS_ALLOWED = 'true';
      const known = new Set([session.apiKey]);

      async function createKey(): Promise<{ key: string; hash: string }> {
        const { body } = await session.testAgent.post('/v1/environments/api-keys').send({}).expect(201);
        const created = (body.data as Array<{ key: string; hash: string }>).find((apiKey) => !known.has(apiKey.key));
        known.add(created?.key as string);

        return created as { key: string; hash: string };
      }

      try {
        // An environment holds two keys at most: the session's and one more.
        const gone = await createKey();
        await session.testAgent.delete(`/v1/environments/api-keys/${gone.hash}`).expect(204);
        const kept = await createKey();

        const { body } = await list(`?actions=${AuditActionEnum.API_KEY_CREATED}`).expect(200);
        const createdFor = (hash: string) =>
          (body.data as IAuditEvent[]).find((event) => event.resource.id === hash)?.resource;

        expect(createdFor(kept.hash)?.isDeleted).to.equal(false);
        expect(createdFor(gone.hash)?.isDeleted).to.equal(true);
      } finally {
        restore('IS_MULTIPLE_SECRET_KEYS_ALLOWED', savedFlag);
      }
    });

    it('leaves a resource it has no way to look up unmarked', async () => {
      const { body } = await list();

      expect(
        (body.data as IAuditEvent[]).find((event) => event.id === events.keyRegenerated._id)?.resource
      ).to.deep.equal({ type: AuditResourceTypeEnum.API_KEY, id: 'key-1', name: '…a1b2' });
    });

    it('marks a person who left the organization as a former member, asking Clerk on every read, keeping nothing', async () => {
      sinon.restore();
      const membershipList = useClerkMembers([]);

      const first = await list();
      const second = await list();

      expect(
        (first.body.data as IAuditEvent[]).find((event) => event.id === events.wfUpdated._id)?.actor.isFormerMember
      ).to.equal(true);
      expect(second.statusCode).to.equal(200);
      expect(membershipList.callCount).to.equal(2);
    });

    it('tells a deleted account from a member from another region, and leaves an invite unmarked', async () => {
      // Deleting a Clerk account deletes the person's Novu user, so their id is no longer any user's.
      const deletedPerson = AuditEventRepository.createObjectId();
      // Clerk keeps the Novu id from the region a person started in, so a member can act here with no Novu user here.
      const movedPerson = AuditEventRepository.createObjectId();
      // Better Auth names an invite by an ObjectId, as Novu names a person.
      const invite = AuditEventRepository.createObjectId();
      sinon.restore();
      useClerkMembers([session.user.externalId as string, 'user_clerk_moved'], { [movedPerson]: 'user_clerk_moved' });
      const removed = await seed({
        action: AuditActionEnum.MEMBER_REMOVED,
        actor: { type: AuditActorTypeEnum.MEMBER, id: deletedPerson, name: 'Dana Former' },
        source: AuditSourceEnum.DASHBOARD,
        resource: { type: AuditResourceTypeEnum.MEMBER, id: deletedPerson, name: 'Dana Former' },
        occurredAt: at(2),
      });
      const invited = await seed({
        action: AuditActionEnum.MEMBER_INVITED,
        actor: member,
        source: AuditSourceEnum.DASHBOARD,
        resource: { type: AuditResourceTypeEnum.MEMBER, id: invite, name: 'ivy@acme.com' },
        occurredAt: at(1),
      });
      const joined = await seed({
        action: AuditActionEnum.MEMBER_JOINED,
        actor: { type: AuditActorTypeEnum.MEMBER, id: movedPerson, name: 'Mo Moved' },
        source: AuditSourceEnum.DASHBOARD,
        resource: { type: AuditResourceTypeEnum.MEMBER, id: movedPerson, name: 'Mo Moved' },
        occurredAt: at(3),
      });

      const { body } = await list();
      const read = (seeded: AuditEventEntity) => (body.data as IAuditEvent[]).find((event) => event.id === seeded._id);

      expect(read(removed)?.actor.isFormerMember).to.equal(true);
      expect(read(removed)?.resource.isDeleted).to.equal(true);
      expect(read(joined)?.actor.isFormerMember).to.equal(false);
      expect(read(joined)?.resource.isDeleted).to.equal(false);
      expect(read(invited)?.actor.isFormerMember).to.equal(false);
      expect(read(invited)?.resource).not.to.have.property('isDeleted');
    });

    it("answers without the marks when Clerk can't be asked, never failing the list", async () => {
      sinon.restore();
      useClerkMembers(new Error('Clerk is down'));

      const { body, statusCode } = await list();
      const updated = (body.data as IAuditEvent[]).find((event) => event.id === events.wfUpdated._id);

      expect(statusCode).to.equal(200);
      expect(updated?.actor).to.deep.equal(member);
    });
  });

  describe('organization-wide events', () => {
    let variableInProduction: AuditEventEntity;
    let variableWithoutValues: AuditEventEntity;

    beforeEach(async () => {
      variableInProduction = await seed({
        action: AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED,
        actor: member,
        source: AuditSourceEnum.DASHBOARD,
        resource: { type: AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, id: 'var-1', name: 'API_URL' },
        environmentIds: [productionId],
        occurredAt: at(25),
      });
      variableWithoutValues = await seed({
        action: AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED,
        actor: keyCreatedByEmma,
        source: AuditSourceEnum.API,
        resource: { type: AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, id: 'var-2', name: 'EMPTY' },
        occurredAt: at(15),
      });
    });

    it('lists only the events that happened in no environment and touched none', async () => {
      expect(await idsOf('?organizationWide=true')).to.deep.equal([variableWithoutValues._id, events.roleChanged._id]);
      expect(await idsOf('?organizationWide=false')).to.have.length(7);
    });

    it('adds them to the chosen environments, which keep their own meaning without it', async () => {
      expect(await idsOf(`?environmentIds=${productionId}&organizationWide=true`)).to.deep.equal([
        events.integration._id,
        variableWithoutValues._id,
        variableInProduction._id,
        events.roleChanged._id,
        events.keyRegenerated._id,
      ]);
      expect(await idsOf(`?environmentIds=${productionId}`)).to.deep.equal([
        events.integration._id,
        variableInProduction._id,
        events.keyRegenerated._id,
      ]);
    });

    it('lists the actors of organization-wide events for the Actor filter', async () => {
      const { body } = await session.testAgent.get('/v2/audit-logs/actors?organizationWide=true').expect(200);

      expect((body.data as IAuditActorSummary[]).map((actor) => actor.type)).to.deep.equal([
        AuditActorTypeEnum.SECRET_KEY,
        AuditActorTypeEnum.UNKNOWN,
      ]);
    });

    it('reads them in order from an index, without an in-memory sort', async () => {
      const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');

      await list(`?environmentIds=${productionId}&organizationWide=true`);

      const explained = JSON.stringify(
        await AuditEvent.find(find.lastCall.args[0]).sort({ occurredAt: -1, _id: -1 }).limit(51).explain('queryPlanner')
      );
      const winningPlan = explained.slice(explained.indexOf('"winningPlan"'), explained.indexOf('"rejectedPlans"'));

      expect(winningPlan).to.include('"stage":"IXSCAN"');
      expect(winningPlan).not.to.include('"stage":"SORT"');
    });
  });

  it('filters by every event of a kind, such as workflow.*, next to single events', async () => {
    expect(await idsOf('?actions=workflow.*')).to.deep.equal(idsFor('wfDeleted', 'wfUpdated'));
    // The Integrations group of the Event filter, as the dashboard asks for it.
    expect(await idsOf('?actions=integration.*&actions=vercel.*')).to.deep.equal(idsFor('integration'));
    expect(await idsOf(`?actions=workflow.*&actions=${AuditActionEnum.MEMBER_ROLE_CHANGED}`)).to.deep.equal(
      idsFor('wfDeleted', 'roleChanged', 'wfUpdated')
    );
  });

  it('finds the addresses that hold part of one anywhere, and a whole address only exactly', async () => {
    expect(await idsOf('?ip=203.0')).to.deep.equal(idsFor('wfDeleted', 'keyRegenerated'));
    expect(await idsOf('?ip=113.4')).to.deep.equal(idsFor('wfDeleted', 'keyRegenerated'));
    expect(await idsOf('?ip=.42')).to.deep.equal(idsFor('wfDeleted', 'keyRegenerated'));
    expect(await idsOf('?ip=2.10')).to.deep.equal(idsFor('wfUpdated'));
    expect(await idsOf('?ip=19')).to.deep.equal(idsFor('roleChanged', 'wfUpdated'));
    // 192.0.2.10 holds this whole address, which matches only itself.
    expect(await idsOf('?ip=192.0.2.1')).to.deep.equal([]);
    // A dot is only a dot: 198.51.100.7 doesn't hold this.
    expect(await idsOf('?ip=1.8')).to.deep.equal([]);
  });

  it('finds an IPv4 address whether it was recorded plain or the IPv6 way, without an in-memory sort', async () => {
    const organizationChange = {
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      actor: member,
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: session.organization._id, name: 'Acme' },
    };
    const mapped = await seed({ ...organizationChange, ip: '::ffff:10.0.18.86', occurredAt: at(4) });
    const plain = await seed({ ...organizationChange, ip: '10.0.18.86', occurredAt: at(3) });
    const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');

    expect(await idsOf('?ip=10.0.18.86')).to.deep.equal([plain._id, mapped._id]);

    const explained = JSON.stringify(
      await AuditEvent.find(find.lastCall.args[0]).sort({ occurredAt: -1, _id: -1 }).limit(51).explain('queryPlanner')
    );
    const winningPlan = explained.slice(explained.indexOf('"winningPlan"'), explained.indexOf('"rejectedPlans"'));

    expect(winningPlan).to.include('"indexName":"_organizationId_1_ip_1_occurredAt_-1__id_-1"');
    expect(winningPlan).not.to.include('"stage":"SORT"');

    expect(await idsOf('?ip=::ffff:10.0.18.86')).to.deep.equal([plain._id, mapped._id]);
    expect(await idsOf('?ip=::FFFF:10.0.18.86')).to.deep.equal([plain._id, mapped._id]);
    expect(await idsOf('?ip=18.86')).to.deep.equal([plain._id, mapped._id]);
    // A whole address still matches only itself.
    expect(await idsOf('?ip=10.0.18.8')).to.deep.equal([]);
  });

  it('takes up to 100 values in each list filter, however the query repeats them, and refuses 101', async () => {
    // Past 20 values the query parser hands a repeated key over as an object keyed by position.
    const repeat = (key: string, values: string[], count: number) =>
      Array.from({ length: count }, (_, index) => `${key}=${encodeURIComponent(values[index % values.length])}`).join(
        '&'
      );
    const listed = [
      AuditActionEnum.WORKFLOW_UPDATED,
      AuditActionEnum.API_KEY_REGENERATED,
      AuditActionEnum.MEMBER_ROLE_CHANGED,
    ];
    const actions = [
      ...listed,
      ...Object.values(AuditActionEnum).filter(
        (action) =>
          !listed.includes(action) &&
          action !== AuditActionEnum.WORKFLOW_DELETED &&
          action !== AuditActionEnum.INTEGRATION_CREATED
      ),
    ];
    const environmentIds = [productionId, ...Array.from({ length: 30 }, () => randomBytes(12).toString('hex'))];

    for (const count of [21, 100]) {
      expect(await idsOf(`?${repeat('actions', actions, count)}`), `${count} actions`).to.have.members(
        idsFor('roleChanged', 'keyRegenerated', 'wfUpdated')
      );
      expect(
        await idsOf(`?${repeat('sources', Object.values(AuditSourceEnum), count)}`),
        `${count} sources`
      ).to.have.members(idsFor('integration', 'wfDeleted', 'roleChanged', 'keyRegenerated', 'wfUpdated'));
      expect(
        await idsOf(`?${repeat('environmentIds', environmentIds, count)}`),
        `${count} environments`
      ).to.have.members(idsFor('integration', 'keyRegenerated'));
      expect(
        await idsOf(`?${repeat('actorIds', [session.user._id, 'key-hash-1'], count)}`),
        `${count} actors`
      ).to.have.members(idsFor('integration', 'keyRegenerated', 'wfUpdated'));

      const actors = await session.testAgent.get(
        `/v2/audit-logs/actors?${repeat('environmentIds', environmentIds, count)}`
      );
      expect(actors.statusCode, `${count} environments for the Actor filter`).to.equal(200);
    }

    for (const [key, values] of [
      ['actions', actions],
      ['sources', Object.values(AuditSourceEnum)],
      ['environmentIds', environmentIds],
      ['actorIds', [session.user._id]],
    ] as const) {
      const { statusCode, body } = await list(`?${repeat(key, [...values], 101)}`);

      expect(statusCode, `101 ${key}`).to.equal(422);
      expect(JSON.stringify(body), `101 ${key}`).to.include(`${key} must contain no more than 100 elements`);
    }

    const actors = await session.testAgent.get(
      `/v2/audit-logs/actors?${repeat('environmentIds', environmentIds, 101)}`
    );
    expect(actors.statusCode).to.equal(422);

    // An object that isn't a list by position stays one value, which the filter refuses.
    expect((await list('?actions[foo]=workflow.updated')).statusCode).to.equal(422);
  });

  it('finds a resource by its id, and a workflow by its identifier across the workflows that had it', async () => {
    expect(await idsOf('?resourceId=wf-new')).to.deep.equal(idsFor('wfDeleted'));
    expect(await idsOf('?resourceId=payment-failed')).to.deep.equal(idsFor('wfDeleted', 'wfUpdated'));
    expect(await idsOf('?resourceId=int-1')).to.deep.equal(idsFor('integration'));
  });

  it('finds an event by a resource it took in, such as a publish by its workflows, without an in-memory sort', async () => {
    const publish = await seed({
      _environmentId: productionId,
      environmentName: 'Production',
      action: AuditActionEnum.ENVIRONMENT_PUBLISHED,
      actor: member,
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.ENVIRONMENT, id: productionId, name: 'Production' },
      relatedResourceIds: ['wf-prod', 'payment-failed', 'layout-prod'],
      occurredAt: at(3),
    });
    const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');

    expect(await idsOf('?resourceId=payment-failed')).to.deep.equal([publish._id, ...idsFor('wfDeleted', 'wfUpdated')]);

    const explained = JSON.stringify(
      await AuditEvent.find(find.lastCall.args[0]).sort({ occurredAt: -1, _id: -1 }).limit(51).explain('queryPlanner')
    );
    const winningPlan = explained.slice(explained.indexOf('"winningPlan"'), explained.indexOf('"rejectedPlans"'));

    expect(winningPlan).to.include('"stage":"IXSCAN"');
    expect(winningPlan).not.to.include('"stage":"SORT"');

    expect(await idsOf('?resourceId=layout-prod')).to.deep.equal([publish._id]);
    expect(await idsOf('?resourceId=wf-prod')).to.deep.equal([publish._id]);
    expect(await idsOf('?resourceId=int-1')).to.deep.equal(idsFor('integration'));

    const { body } = await list('?resourceId=payment-failed');
    expect((body as IAuditEventsPage).data[0]).not.to.have.property('relatedResourceIds');
  });

  it("returns one event, and treats another organization's event as missing", async () => {
    const { body, statusCode } = await session.testAgent.get(`/v2/audit-logs/${events.keyRegenerated._id}`);

    expect(statusCode).to.equal(200);
    expect(body.data).to.deep.include({
      id: events.keyRegenerated._id,
      action: AuditActionEnum.API_KEY_REGENERATED,
      environment: { id: productionId, name: 'Production' },
      actor: keyCreatedByEmma,
    });

    expect((await session.testAgent.get(`/v2/audit-logs/${otherOrganizationEvent._id}`)).statusCode).to.equal(404);
    expect((await session.testAgent.get('/v2/audit-logs/not-an-id')).statusCode).to.equal(404);
  });

  it("reads the Actor filter's kinds, such as Unknown, through an index of their own", async () => {
    const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');

    expect(await idsOf(`?actorTypes=${AuditActorTypeEnum.UNKNOWN}`)).to.deep.equal(idsFor('roleChanged'));

    const explained = JSON.stringify(
      await AuditEvent.find(find.lastCall.args[0]).sort({ occurredAt: -1, _id: -1 }).limit(51).explain('queryPlanner')
    );
    const winningPlan = explained.slice(explained.indexOf('"winningPlan"'), explained.indexOf('"rejectedPlans"'));

    expect(winningPlan).to.include('"indexName":"_organizationId_1_actor.type_1_occurredAt_-1__id_-1"');
    expect(winningPlan).not.to.include('"stage":"SORT"');
  });

  it("finds a member's history by Novu's id, in the list and on the resource card", async () => {
    const person = await new CommunityUserRepository().create({
      email: `ben-${randomBytes(6).toString('hex')}@acme.com`,
      firstName: 'Ben',
      lastName: 'Carter',
      externalId: `user_clerk_${randomBytes(6).toString('hex')}`,
    });
    const novuId = String(person._id);
    const joined = await seed({
      action: AuditActionEnum.MEMBER_JOINED,
      actor: { type: AuditActorTypeEnum.MEMBER, id: novuId, name: 'Ben Carter' },
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.MEMBER, id: novuId, name: 'Ben Carter' },
      occurredAt: at(45),
    });
    const roleChanged = await seed({
      action: AuditActionEnum.MEMBER_ROLE_CHANGED,
      actor: member,
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.MEMBER, id: novuId, name: 'Ben Carter' },
      occurredAt: at(35),
    });

    expect(await idsOf(`?resourceId=${novuId}`)).to.deep.equal([roleChanged._id, joined._id]);

    const { body, statusCode } = await session.testAgent.get(`/v2/audit-logs/resources/${novuId}`);
    expect(statusCode).to.equal(200);
    expect(body.data).to.deep.equal({ environments: [], lastChangedAt: at(35).toISOString(), isDeleted: false });

    // The sign-in provider's id is not an id the log knows them by.
    expect(await idsOf(`?resourceId=${person.externalId}`)).to.deep.equal([]);
  });

  it('sums up a resource for its card: where its changes were made, its newest change, and whether it is gone', async () => {
    async function summary(resourceId: string) {
      const { body, statusCode } = await session.testAgent.get(`/v2/audit-logs/resources/${resourceId}`);
      expect(statusCode).to.equal(200);

      return body.data;
    }

    // The workflow with the same identifier in Production counts too; the other organization's newer event doesn't.
    await seed({
      _environmentId: productionId,
      environmentName: 'Production',
      action: AuditActionEnum.WORKFLOW_UPDATED,
      actor: member,
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-prod', identifier: 'payment-failed', name: 'Paid' },
      occurredAt: at(15),
    });

    expect(await summary('wf-old')).to.deep.equal({
      environments: [
        { id: productionId, name: 'Production' },
        { id: session.environment._id, name: 'Development' },
      ],
      lastChangedAt: at(15).toISOString(),
      isDeleted: false,
    });
    expect((await summary('wf-new')).isDeleted).to.equal(true);
    expect(await summary('int-1')).to.deep.equal({
      environments: [{ id: productionId, name: 'Production' }],
      lastChangedAt: at(10).toISOString(),
      isDeleted: false,
    });
    expect((await summary('user-2')).environments).to.deep.equal([]);
    expect((await session.testAgent.get('/v2/audit-logs/resources/nothing-here')).statusCode).to.equal(404);
  });

  it('lists the actors of the log for the Actor filter, most recently active first', async () => {
    const { body, statusCode } = await session.testAgent.get('/v2/audit-logs/actors');

    expect(statusCode).to.equal(200);
    expect(body.data.map(({ type, id }) => ({ type, id }))).to.deep.equal([
      { type: AuditActorTypeEnum.MEMBER, id: session.user._id },
      { type: AuditActorTypeEnum.SECRET_KEY, id: 'key-hash-2' },
      { type: AuditActorTypeEnum.UNKNOWN, id: undefined },
      { type: AuditActorTypeEnum.SECRET_KEY, id: 'key-hash-1' },
    ]);
    expect(body.data[0]).to.deep.include({ name: 'Emma Wright', lastSeenAt: at(10).toISOString() });
  });

  it("lists a member once in the Actor filter, by Novu's id, named as in their latest row", async () => {
    const created = await seed({
      _environmentId: productionId,
      environmentName: 'Production',
      action: AuditActionEnum.WORKFLOW_CREATED,
      actor: { type: AuditActorTypeEnum.MEMBER, id: 'novu-user-anna', name: 'Anna' },
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-anna', name: 'Welcome' },
      occurredAt: at(4),
    });
    const updated = await seed({
      _environmentId: productionId,
      environmentName: 'Production',
      action: AuditActionEnum.WORKFLOW_UPDATED,
      actor: { type: AuditActorTypeEnum.MEMBER, id: 'novu-user-anna', name: 'Anna Lee' },
      source: AuditSourceEnum.DASHBOARD,
      resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-anna', name: 'Welcome' },
      occurredAt: at(3),
    });

    const { body } = await session.testAgent.get('/v2/audit-logs/actors');
    const annas = body.data.filter((actor: IAuditActorSummary) => actor.id === 'novu-user-anna');

    expect(annas).to.have.length(1);
    expect(annas[0]).to.deep.include({ name: 'Anna Lee', lastSeenAt: at(3).toISOString() });
    expect(await idsOf('?actorIds=novu-user-anna')).to.deep.equal([updated._id, created._id]);
  });

  it("filters by actor on the index of the actor's id, without an in-memory sort", async () => {
    const find: sinon.SinonSpy = sinon.spy(AuditEvent, 'find');

    expect(await idsOf(`?actorIds=${session.user._id}`)).to.deep.equal(idsFor('integration', 'wfUpdated'));

    const explained = JSON.stringify(
      await AuditEvent.find(find.lastCall.args[0]).sort({ occurredAt: -1, _id: -1 }).limit(51).explain('queryPlanner')
    );
    const winningPlan = explained.slice(explained.indexOf('"winningPlan"'), explained.indexOf('"rejectedPlans"'));

    expect(winningPlan).to.include('"indexName":"_organizationId_1_actor.id_1_occurredAt_-1__id_-1"');
    expect(winningPlan).not.to.include('"stage":"SORT"');
  });

  it('turns a secret key away on Novu Cloud, on every read route', async () => {
    const key = `ApiKey ${session.apiKey}`;
    const refused = await list('', key);

    expect(refused.statusCode).to.equal(403);
    expect(refused.body.message).to.include('signed in to the dashboard');

    for (const path of readRoutesOtherThanTheList()) {
      expect((await readWith(path, key)).statusCode, path).to.equal(403);
    }

    // The owner's signed-in session still reads it.
    expect((await list()).statusCode).to.equal(200);
  });

  it("lets any of the organization's secret keys read the whole log on a self-hosted install", async () => {
    process.env.IS_SELF_HOSTED = 'true';
    const key = `ApiKey ${session.apiKey}`;

    // The session's key belongs to Development, yet it reads Production's and the organization-wide events too.
    const { body, statusCode } = await list('', key);

    expect(statusCode).to.equal(200);
    expect(body.data).to.have.length(5);

    for (const path of readRoutesOtherThanTheList()) {
      expect((await readWith(path, key)).statusCode, path).to.equal(200);
    }
  });

  it('lets only owners and admins read it and set up its webhooks, whether roles are on or not', async () => {
    // On Cloud a viewer holds org:settings:read, so the role decides, not the permission.
    const viewer = { org_role: MemberRoleEnum.VIEWER, org_permissions: [PermissionsEnum.ORG_SETTINGS_READ] };
    await session.updateEETokenClaims(viewer);

    const refused = await list();
    expect(refused.statusCode).to.equal(403);
    expect(refused.body.message).to.include('Only owners and admins');
    expect((await session.testAgent.get('/v2/audit-logs/actors')).statusCode).to.equal(403);
    expect((await session.testAgent.get(`/v2/audit-logs/${events.integration._id}`)).statusCode).to.equal(403);
    expect((await session.testAgent.get('/v2/audit-logs/resources/int-1')).statusCode).to.equal(403);
    expect((await session.testAgent.post('/v2/audit-logs/webhooks')).statusCode).to.equal(403);

    process.env.IS_RBAC_ENABLED = 'true';
    expect((await list()).statusCode).to.equal(403);

    await session.updateEETokenClaims({ ...viewer, org_role: MemberRoleEnum.AUTHOR });
    expect((await list()).statusCode).to.equal(403);

    await session.updateEETokenClaims({ ...viewer, org_role: MemberRoleEnum.ADMIN });
    expect((await list()).statusCode).to.equal(200);

    await session.updateEETokenClaims({
      org_role: MemberRoleEnum.ADMIN,
      org_permissions: [PermissionsEnum.WORKFLOW_READ],
    });
    const withoutPermission = await list();
    expect(withoutPermission.statusCode).to.equal(403);
    expect(withoutPermission.body.message).to.include('Insufficient permissions');
  });

  it('answers 402 below Enterprise, and 403 while audit logs are turned off', async () => {
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    expect((await list()).statusCode).to.equal(402);

    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
    process.env.IS_AUDIT_LOGS_ENABLED = 'false';

    expect((await list()).statusCode).to.equal(403);
  });

  it('lists the actors of the last 30 days when no start is given, and refuses a start after the end', async () => {
    await seed({
      action: AuditActionEnum.MEMBER_REMOVED,
      actor: { type: AuditActorTypeEnum.SECRET_KEY, id: 'key-hash-old', keyLast4: 'old1' },
      source: AuditSourceEnum.API,
      resource: { type: AuditResourceTypeEnum.MEMBER, id: 'user-9' },
      occurredAt: at(45 * 24 * 60),
    });

    const { body } = await session.testAgent.get('/v2/audit-logs/actors');

    expect(body.data.map(({ id }) => id)).to.not.include('key-hash-old');
    expect((await list('?resourceId=user-9')).body.data).to.have.length(1);

    const reversed = `?occurredGte=${at(10).toISOString()}&occurredLte=${at(20).toISOString()}`;

    expect((await list(reversed)).statusCode).to.equal(422);
    expect((await session.testAgent.get(`/v2/audit-logs/actors${reversed}`)).statusCode).to.equal(422);
  });

  it('turns away a forged cursor and malformed filters', async () => {
    const forged = Buffer.from(JSON.stringify({ d: 'older', t: 'now', i: { $gt: '' } })).toString('base64url');

    expect((await list(`?cursor=${forged}`)).statusCode).to.equal(400);

    for (const query of [
      '?actions=workflow.exploded',
      '?actions=workflows.*',
      '?actions=*',
      '?organizationWide=yes',
      '?ip=not-an-ip',
      '?ip[$ne]=1',
      '?resourceId[$ne]=x',
      '?environmentIds=production',
      '?limit=1000',
      // ISO 8601 forms JavaScript can't read, and a day that doesn't exist.
      '?occurredGte=2026-W49-5',
      '?occurredLte=20261204T100000Z',
      '?occurredGte=2026-02-30',
    ]) {
      expect((await list(query)).statusCode, query).to.equal(422);
    }

    expect((await session.testAgent.get('/v2/audit-logs/actors?occurredGte=2026-W49-5')).statusCode).to.equal(422);
  });
});

function restore(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}
