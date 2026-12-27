import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ModuleRef } from '@nestjs/core';
import {
  AuditEventEntity,
  AuditEventRepository,
  CommunityOrganizationRepository,
  CommunityUserRepository,
} from '@novu/dal';
import { EEOrganizationRepository, EEUserRepository } from '@novu/ee-auth';
import {
  ApiServiceLevelEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { Webhook } from 'svix';
import { expectMemberFromDashboard } from './audit-e2e.helpers';

const CLIENT_IP = '198.51.100.23';
const EMMA_EMAIL = 'emma.wright@acme.com';
const EMMA_PHOTO = 'https://img.clerk.com/emma.png';
const BROWSER = 'Mozilla/5.0 (Macintosh) Chrome/158.0.0.0';
const DAY = 24 * 60 * 60 * 1000;

/**
 * Access changes Clerk reports through its webhook, recorded in the organizations they belong to. The payloads follow
 * the ones the development Clerk instance sent on 2026-12-01; Clerk's own API is faked, as the test server can't reach
 * it.
 */
describe('Recording access changes reported by Clerk #novu-v2', () => {
  const auditEventRepository = new AuditEventRepository();
  const organizationRepository = new CommunityOrganizationRepository();
  const userRepository = new CommunityUserRepository();
  const webhookSecret = `whsec_${randomBytes(24).toString('base64')}`;
  const saved = {
    flag: process.env.IS_AUDIT_LOGS_ENABLED,
    secret: process.env.CLERK_WEBHOOK_SECRET,
  };

  let session: UserSession;
  let clerkUserId: string;
  /** Three organizations the account belongs to: two on Enterprise, one on a plan without audit logs. */
  let enterprise: { id: string; clerkId: string };
  let secondEnterprise: { id: string; clerkId: string };
  let free: { id: string; clerkId: string };
  let clerk: {
    users: {
      getOrganizationMembershipList: sinon.SinonStub;
      getUser: sinon.SinonStub;
      updateUser: sinon.SinonStub;
      updateUserMetadata: sinon.SinonStub;
    };
  };

  beforeEach(async () => {
    process.env.IS_AUDIT_LOGS_ENABLED = 'true';
    process.env.CLERK_WEBHOOK_SECRET = webhookSecret;

    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);

    clerkUserId = session.user.externalId as string;
    // Novu keeps a copy of each Clerk account's email, as it does when it links a real account.
    await userRepository.update({ _id: session.user._id }, { $set: { email: EMMA_EMAIL } });
    enterprise = { id: session.organization._id, clerkId: session.organization.externalId as string };
    secondEnterprise = await createOrganization(ApiServiceLevelEnum.ENTERPRISE);
    free = await createOrganization(ApiServiceLevelEnum.FREE);

    clerk = {
      users: {
        getOrganizationMembershipList: sinon.stub().resolves({
          data: [
            membershipOf(enterprise),
            membershipOf(secondEnterprise),
            membershipOf(free),
            // An organization of another region: its Novu id isn't in this region's database.
            membershipOf({ id: '5f1d7f5e9d3e2a1b2c3d4e5f', clerkId: 'org_of_another_region' }),
            // An organization Clerk has but Novu hasn't linked yet.
            { organization: { id: 'org_unlinked', publicMetadata: {} } },
          ],
          totalCount: 5,
        }),
        getUser: sinon.stub().resolves({
          id: clerkUserId,
          externalId: session.user._id,
          firstName: 'Emma',
          lastName: 'Wright',
          primaryEmailAddress: { emailAddress: EMMA_EMAIL },
          imageUrl: '',
          createdAt: Date.now() - 30 * DAY,
          passwordEnabled: true,
          publicMetadata: {},
        }),
        // Novu's sign-up sync writes its id and support hash back to a Clerk account it makes a copy of.
        updateUser: sinon.stub().resolves({}),
        updateUserMetadata: sinon.stub().resolves({}),
      },
    };

    // The test server can't reach Clerk, so every repository that asks it gets a fake Clerk: several enterprise
    // modules have their own instances.
    const moduleRef: ModuleRef = testServer.getService(ModuleRef);
    const repositories = new Set([
      ...moduleRef.get(EEOrganizationRepository, { strict: false, each: true }),
      ...moduleRef.get(EEUserRepository, { strict: false, each: true }),
    ]);

    for (const repository of repositories) {
      sinon.replace(
        // biome-ignore lint/plugin: the repositories keep their Clerk client private, so the test swaps it in place
        repository as unknown as { clerkClient: unknown },
        'clerkClient',
        clerk
      );
    }
  });

  afterEach(() => {
    sinon.restore();
    restoreEnv('IS_AUDIT_LOGS_ENABLED', saved.flag);
    restoreEnv('CLERK_WEBHOOK_SECRET', saved.secret);
  });

  async function createOrganization(apiServiceLevel: ApiServiceLevelEnum) {
    const clerkId = `org_${randomUUID().replace(/-/g, '')}`;
    const organization = await organizationRepository.create({
      name: `Org ${clerkId}`,
      externalId: clerkId,
      apiServiceLevel,
    });

    return { id: organization._id, clerkId };
  }

  /** Emma's membership as Clerk's API lists it: she is an admin in each organization. */
  function membershipOf({ id, clerkId }: { id: string; clerkId: string }) {
    return {
      role: 'org:admin',
      organization: { id: clerkId, publicMetadata: { externalOrgId: id } },
      publicUserData: { userId: clerkUserId, imageUrl: EMMA_PHOTO },
    };
  }

  /** The person as Clerk's user object names them, with the dates Clerk keeps for password and MFA changes. */
  function clerkUser(overrides: Record<string, unknown> = {}) {
    return {
      id: clerkUserId,
      object: 'user',
      external_id: session.user._id,
      first_name: 'Emma',
      last_name: 'Wright',
      image_url: EMMA_PHOTO,
      primary_email_address_id: 'idn_primary',
      email_addresses: [{ id: 'idn_primary', object: 'email_address', email_address: EMMA_EMAIL }],
      password_enabled: true,
      password_last_updated_at: null,
      two_factor_enabled: false,
      mfa_enabled_at: null,
      mfa_disabled_at: null,
      created_at: Date.now() - 30 * DAY,
      updated_at: Date.now(),
      ...overrides,
    };
  }

  function publicUserData() {
    return {
      user_id: clerkUserId,
      identifier: EMMA_EMAIL,
      first_name: 'Emma',
      last_name: 'Wright',
      image_url: EMMA_PHOTO,
      has_image: true,
    };
  }

  function sessionData(status: string, overrides: Record<string, unknown> = {}) {
    return {
      id: 'sess_nv9702',
      object: 'session',
      status,
      user_id: clerkUserId,
      client_id: 'client_nv9702',
      actor: null,
      last_active_organization_id: enterprise.clerkId,
      user: clerkUser(),
      ...overrides,
    };
  }

  function membershipData(organization: { id: string; clerkId: string }, role = 'org:viewer') {
    return {
      id: `orgmem_${randomUUID()}`,
      object: 'organization_membership',
      role,
      permissions: [],
      organization: {
        id: organization.clerkId,
        object: 'organization',
        public_metadata: { externalOrgId: organization.id },
      },
      public_user_data: publicUserData(),
    };
  }

  /** Sends a Clerk event to the webhook, signed as Svix signs it, from the browser and IP in its payload. */
  async function sendClerkEvent(
    type: string,
    data: Record<string, unknown>,
    options: { messageId?: string; userAgent?: string } = {}
  ) {
    const messageId = options.messageId ?? `msg_${randomUUID().replace(/-/g, '')}`;
    const payload = JSON.stringify({
      type,
      object: 'event',
      data,
      event_attributes: { http_request: { client_ip: CLIENT_IP, user_agent: options.userAgent ?? BROWSER } },
      instance_id: 'ins_nv9702',
      timestamp: Date.now(),
    });
    const sentAt = new Date();
    const signature = new Webhook(webhookSecret).sign(messageId, sentAt, payload);
    const { port } = testServer.getHttpServer().address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/v1/webhooks/clerk`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'svix-id': messageId,
        'svix-timestamp': String(Math.floor(sentAt.getTime() / 1000)),
        'svix-signature': signature,
      },
      body: payload,
    });

    expect(response.status).to.equal(201);

    return messageId;
  }

  async function eventsOf(action: AuditActionEnum): Promise<AuditEventEntity[]> {
    const organizationIds = [enterprise.id, secondEnterprise.id, free.id];
    const found = await Promise.all(
      organizationIds.map((organizationId) =>
        auditEventRepository.find({ _organizationId: organizationId, action }, '*')
      )
    );

    return found.flat();
  }

  /** Emma as an actor, with her photo from Clerk and her role in the organization the row is for. */
  function person(role: string) {
    return {
      type: AuditActorTypeEnum.MEMBER,
      id: session.user._id,
      name: 'Emma Wright',
      email: EMMA_EMAIL,
      imageUrl: EMMA_PHOTO,
      role,
    };
  }

  function account() {
    return { type: AuditResourceTypeEnum.ACCOUNT, id: session.user._id, name: 'Emma Wright' };
  }

  /** One event in each Enterprise organization, none in the other, each with Clerk's IP and browser. */
  function expectOncePerEnterpriseOrganization(events: AuditEventEntity[]) {
    expect(events.map((event) => String(event._organizationId))).to.have.members([enterprise.id, secondEnterprise.id]);

    for (const event of events) {
      expect(event).to.deep.include({ source: AuditSourceEnum.DASHBOARD, ip: CLIENT_IP, userAgent: BROWSER });
    }
  }

  describe('sign-in and account', () => {
    it('records a sign-in once in every Enterprise organization of the account', async () => {
      await sendClerkEvent('session.created', sessionData('active'));

      const events = await eventsOf(AuditActionEnum.USER_SIGNED_IN);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal(person('org:admin'));
      expect(events[0].resource).to.deep.equal(account());
      expect(events[0].details).to.deep.equal({ sessionId: 'sess_nv9702' });
    });

    it('records a sign-in Clerk delivers twice only once', async () => {
      const messageId = await sendClerkEvent('session.created', sessionData('active'));
      await sendClerkEvent('session.created', sessionData('active'), { messageId });

      expectOncePerEnterpriseOrganization(await eventsOf(AuditActionEnum.USER_SIGNED_IN));
    });

    it('records nothing for a session Novu staff open as the member', async () => {
      await sendClerkEvent('session.created', sessionData('active', { actor: { sub: 'user_novu_staff' } }));
      await sendClerkEvent('session.removed', sessionData('removed', { actor: { sub: 'user_novu_staff' } }));

      expect(await eventsOf(AuditActionEnum.USER_SIGNED_IN)).to.deep.equal([]);
      expect(await eventsOf(AuditActionEnum.USER_SIGNED_OUT)).to.deep.equal([]);
    });

    it('records a sign-out once, even when Clerk reports the session both removed and ended', async () => {
      await sendClerkEvent('session.removed', sessionData('removed'));
      await sendClerkEvent('session.ended', sessionData('ended'));

      const events = await eventsOf(AuditActionEnum.USER_SIGNED_OUT);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal(person('org:admin'));
    });

    it('records a revoked session once in every Enterprise organization of the account', async () => {
      await sendClerkEvent('session.revoked', sessionData('revoked'));

      const events = await eventsOf(AuditActionEnum.USER_SESSION_REVOKED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal(person('org:admin'));
    });

    it('records a new password once, by the date Clerk keeps for it', async () => {
      const changedAt = Date.now() - 10;
      const update = clerkUser({ password_last_updated_at: changedAt, updated_at: changedAt + 10 });

      await sendClerkEvent('user.updated', update);
      // A later update still carries the same password date.
      await sendClerkEvent('user.updated', { ...update, updated_at: changedAt + 5000 });

      const events = await eventsOf(AuditActionEnum.USER_PASSWORD_CHANGED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal(person('org:admin'));
      expect(events[0].resource).to.deep.equal(account());
    });

    it('records nothing for the first password a new account is created with', async () => {
      const createdAt = Date.now() - 2000;

      await sendClerkEvent(
        'user.updated',
        clerkUser({ created_at: createdAt, password_last_updated_at: createdAt, updated_at: Date.now() })
      );

      expect(await eventsOf(AuditActionEnum.USER_PASSWORD_CHANGED)).to.deep.equal([]);
    });

    it('records MFA turned on once in every Enterprise organization of the account', async () => {
      const changedAt = Date.now() - 10;

      await sendClerkEvent(
        'user.updated',
        clerkUser({ two_factor_enabled: true, mfa_enabled_at: changedAt, updated_at: changedAt + 10 })
      );

      const events = await eventsOf(AuditActionEnum.USER_MFA_ENABLED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal(person('org:admin'));
    });

    it('records MFA turned off once in every Enterprise organization of the account', async () => {
      const changedAt = Date.now() - 10;

      await sendClerkEvent(
        'user.updated',
        clerkUser({ mfa_enabled_at: changedAt - 7 * DAY, mfa_disabled_at: changedAt, updated_at: changedAt + 10 })
      );

      const events = await eventsOf(AuditActionEnum.USER_MFA_DISABLED);

      expectOncePerEnterpriseOrganization(events);
      expect(await eventsOf(AuditActionEnum.USER_MFA_ENABLED)).to.deep.equal([]);
    });

    it("records a changed email with the old and new address, and keeps Novu's copy up to date", async () => {
      const previousEmail = EMMA_EMAIL;
      const newEmail = `new-${randomUUID()}@acme.com`;

      await sendClerkEvent(
        'user.updated',
        clerkUser({ email_addresses: [{ id: 'idn_primary', object: 'email_address', email_address: newEmail }] })
      );

      const events = await eventsOf(AuditActionEnum.USER_EMAIL_CHANGED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].changes).to.deep.equal([{ field: 'email', before: previousEmail, after: newEmail }]);
      expect(events[0].actor).to.deep.include({ id: session.user._id, email: newEmail });
      expect((await userRepository.findById(session.user._id))?.email).to.equal(newEmail);
    });

    it('records a deleted account in each organization Clerk removes it from, keeping its name and email', async () => {
      clerk.users.getUser.rejects(Object.assign(new Error('Not Found'), { status: 404 }));

      await sendClerkEvent('organizationMembership.deleted', membershipData(enterprise));
      await sendClerkEvent('organizationMembership.deleted', membershipData(secondEnterprise));
      await sendClerkEvent('organizationMembership.deleted', membershipData(free));

      const events = await eventsOf(AuditActionEnum.USER_DELETED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal(person('org:viewer'));
      expect(events[0].resource).to.deep.equal(account());
      expect(await eventsOf(AuditActionEnum.MEMBER_REMOVED)).to.deep.equal([]);
    });

    it('still records a deleted account by Novu id when Clerk reports the account deleted before its memberships', async () => {
      // An account of its own: every test session shares Emma's Novu user, which other tests still need.
      const leavingClerkUserId = `user_${randomUUID().replace(/-/g, '')}`;
      const leavingEmail = `leo-${randomUUID()}@acme.com`;
      const leaving = await userRepository.create({ externalId: leavingClerkUserId, email: leavingEmail });
      const leavingUserData = {
        user_id: leavingClerkUserId,
        first_name: 'Leo',
        last_name: 'Park',
        identifier: leavingEmail,
      };
      clerk.users.getUser.rejects(Object.assign(new Error('Not Found'), { status: 404 }));

      await sendClerkEvent('user.deleted', { id: leavingClerkUserId, object: 'user', deleted: true });
      expect(await userRepository.findOne({ externalId: leavingClerkUserId }), 'Novu user deleted first').to.equal(
        null
      );

      for (const organization of [enterprise, secondEnterprise, free]) {
        await sendClerkEvent('organizationMembership.deleted', {
          ...membershipData(organization),
          public_user_data: leavingUserData,
        });
      }

      const events = await eventsOf(AuditActionEnum.USER_DELETED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal({
        type: AuditActorTypeEnum.MEMBER,
        id: String(leaving._id),
        name: 'Leo Park',
        email: leavingEmail,
        role: 'org:viewer',
      });
      expect(events[0].resource).to.deep.equal({
        type: AuditResourceTypeEnum.ACCOUNT,
        id: String(leaving._id),
        name: 'Leo Park',
      });
    });

    it('still records a deleted account by the id Clerk keeps for a member another region has', async () => {
      // A member another region has, where regions share one Clerk app: joining here copies them with that region's id.
      const otherRegionClerkUserId = `user_${randomUUID().replace(/-/g, '')}`;
      const otherRegionNovuId = randomBytes(12).toString('hex');
      const email = `ana-${randomUUID()}@acme.com`;
      const otherRegionUserData = {
        user_id: otherRegionClerkUserId,
        first_name: 'Ana',
        last_name: 'Costa',
        identifier: email,
      };
      clerk.users.getUser.withArgs(otherRegionClerkUserId).resolves({
        id: otherRegionClerkUserId,
        externalId: otherRegionNovuId,
        firstName: 'Ana',
        lastName: 'Costa',
        primaryEmailAddress: { emailAddress: email },
        imageUrl: '',
        createdAt: Date.now() - 30 * DAY,
        passwordEnabled: true,
        publicMetadata: {},
      });

      for (const organization of [enterprise, secondEnterprise]) {
        await sendClerkEvent('organizationMembership.created', {
          ...membershipData(organization),
          public_user_data: otherRegionUserData,
        });
      }
      const copy = await userRepository.findOne({ externalId: otherRegionClerkUserId });
      expect(String(copy?._id), 'copied here when they joined').to.equal(otherRegionNovuId);

      clerk.users.getUser
        .withArgs(otherRegionClerkUserId)
        .rejects(Object.assign(new Error('Not Found'), { status: 404 }));
      await sendClerkEvent('user.deleted', { id: otherRegionClerkUserId, object: 'user', deleted: true });
      expect(await userRepository.findOne({ externalId: otherRegionClerkUserId }), 'copy deleted first').to.equal(null);

      for (const organization of [enterprise, secondEnterprise, free]) {
        await sendClerkEvent('organizationMembership.deleted', {
          ...membershipData(organization),
          public_user_data: otherRegionUserData,
        });
      }

      const events = await eventsOf(AuditActionEnum.USER_DELETED);

      expectOncePerEnterpriseOrganization(events);
      expect(events[0].actor).to.deep.equal({
        type: AuditActorTypeEnum.MEMBER,
        id: otherRegionNovuId,
        name: 'Ana Costa',
        email,
        role: 'org:viewer',
      });
      expect(events[0].resource).to.deep.equal({
        type: AuditResourceTypeEnum.ACCOUNT,
        id: otherRegionNovuId,
        name: 'Ana Costa',
      });
    });
  });

  describe('members and invites', () => {
    it('records a removed member once, with an Unknown actor, as Clerk names no one', async () => {
      await sendClerkEvent('organizationMembership.deleted', membershipData(enterprise, 'org:author'));

      const events = await eventsOf(AuditActionEnum.MEMBER_REMOVED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        _organizationId: enterprise.id,
        actor: { type: AuditActorTypeEnum.UNKNOWN },
        resource: { type: AuditResourceTypeEnum.MEMBER, id: session.user._id, name: 'Emma Wright' },
        details: { role: 'org:author' },
        source: AuditSourceEnum.DASHBOARD,
        ip: CLIENT_IP,
        userAgent: BROWSER,
      });
    });

    it('records a member joining once, credited to the member who joined', async () => {
      await sendClerkEvent('organizationMembership.created', membershipData(enterprise, 'org:viewer'));

      const events = await eventsOf(AuditActionEnum.MEMBER_JOINED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        _organizationId: enterprise.id,
        actor: person('org:viewer'),
        resource: { type: AuditResourceTypeEnum.MEMBER, id: session.user._id, name: 'Emma Wright' },
        details: { role: 'org:viewer' },
        ip: CLIENT_IP,
      });
    });

    it("makes a member Novu hasn't synced yet first, then records them joining by Novu's id only", async () => {
      const newClerkUserId = `user_${randomUUID().replace(/-/g, '')}`;
      const newEmail = `nora-${randomUUID()}@acme.com`;
      clerk.users.getUser.withArgs(newClerkUserId).resolves({
        id: newClerkUserId,
        firstName: 'Nora',
        lastName: 'Diaz',
        primaryEmailAddress: { emailAddress: newEmail },
        imageUrl: '',
        createdAt: Date.now(),
        passwordEnabled: true,
        publicMetadata: {},
      });

      expect(await userRepository.findOne({ externalId: newClerkUserId })).to.equal(null);

      await sendClerkEvent('organizationMembership.created', {
        ...membershipData(enterprise, 'org:viewer'),
        public_user_data: { user_id: newClerkUserId, first_name: 'Nora', last_name: 'Diaz', identifier: newEmail },
      });

      const novuUser = await userRepository.findOne({ externalId: newClerkUserId });
      const events = await eventsOf(AuditActionEnum.MEMBER_JOINED);

      expect(novuUser, 'made in Novu').to.exist;
      const linked = clerk.users.updateUser.getCalls().find((call) => call.args[0] === newClerkUserId);
      expect(String(linked?.args[1].externalId), "Novu's id written back to Clerk").to.equal(String(novuUser?._id));
      expect(events).to.have.length(1);
      expect(events[0].actor).to.deep.equal({
        type: AuditActorTypeEnum.MEMBER,
        id: String(novuUser?._id),
        name: 'Nora Diaz',
        email: newEmail,
        role: 'org:viewer',
      });
      expect(events[0].resource).to.deep.equal({
        type: AuditResourceTypeEnum.MEMBER,
        id: String(novuUser?._id),
        name: 'Nora Diaz',
      });
    });

    it('copies a member another region has here with the id Clerk keeps, and records them by it', async () => {
      const otherRegionClerkUserId = `user_${randomUUID().replace(/-/g, '')}`;
      // The id the member's first region gave them, which Clerk keeps where regions share one Clerk app.
      const otherRegionNovuId = randomBytes(12).toString('hex');
      const email = `ines-${randomUUID()}@acme.com`;
      clerk.users.getUser.withArgs(otherRegionClerkUserId).resolves({
        id: otherRegionClerkUserId,
        externalId: otherRegionNovuId,
        firstName: 'Ines',
        lastName: 'Silva',
        primaryEmailAddress: { emailAddress: email },
        imageUrl: '',
        createdAt: Date.now() - 30 * DAY,
        passwordEnabled: true,
        publicMetadata: {},
      });

      await sendClerkEvent('organizationMembership.created', {
        ...membershipData(enterprise, 'org:viewer'),
        public_user_data: {
          user_id: otherRegionClerkUserId,
          first_name: 'Ines',
          last_name: 'Silva',
          identifier: email,
        },
      });

      const events = await eventsOf(AuditActionEnum.MEMBER_JOINED);
      const copy = await userRepository.findOne({ externalId: otherRegionClerkUserId });

      expect(events).to.have.length(1);
      expect(events[0].actor).to.deep.include({ id: otherRegionNovuId, email });
      expect(events[0].resource).to.deep.include({ id: otherRegionNovuId, name: 'Ines Silva' });
      expect(String(copy?._id), 'copied here with the id Clerk keeps').to.equal(otherRegionNovuId);
      expect(copy?.email).to.equal(email);
      expect(clerk.users.updateUser.calledWith(otherRegionClerkUserId), "Clerk's id left as it was").to.equal(false);
    });

    it('records a changed role once, keeping only the new role Clerk reports', async () => {
      await sendClerkEvent('organizationMembership.updated', membershipData(enterprise, 'org:admin'));

      const events = await eventsOf(AuditActionEnum.MEMBER_ROLE_CHANGED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        _organizationId: enterprise.id,
        actor: { type: AuditActorTypeEnum.UNKNOWN },
        changes: [{ field: 'role', after: 'org:admin' }],
        ip: CLIENT_IP,
      });
    });

    it('records an invite once, named by its email, keeping its role and crediting the inviter Clerk names', async () => {
      await sendClerkEvent('organizationInvitation.created', {
        id: 'orginv_nv9702',
        object: 'organization_invitation',
        email_address: 'carla@acme.com',
        role: 'org:viewer',
        organization_id: enterprise.clerkId,
        status: 'pending',
        inviter_id: clerkUserId,
        public_inviter_data: { user_id: clerkUserId, first_name: 'Emma', last_name: 'Wright', identifier: EMMA_EMAIL },
      });

      const events = await eventsOf(AuditActionEnum.MEMBER_INVITED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        _organizationId: enterprise.id,
        actor: person('org:admin'),
        resource: { type: AuditResourceTypeEnum.MEMBER, id: 'orginv_nv9702', name: 'carla@acme.com' },
        details: { role: 'org:viewer' },
        source: AuditSourceEnum.DASHBOARD,
        ip: CLIENT_IP,
      });
    });

    it("still records an invite when Clerk can't say the inviter's role, without the role", async () => {
      clerk.users.getOrganizationMembershipList.rejects(new Error('Clerk is not answering'));

      await sendClerkEvent('organizationInvitation.created', {
        id: 'orginv_nv9700',
        object: 'organization_invitation',
        email_address: 'dan@acme.com',
        role: 'org:viewer',
        organization_id: enterprise.clerkId,
        status: 'pending',
        inviter_id: clerkUserId,
        public_inviter_data: { user_id: clerkUserId, first_name: 'Emma', last_name: 'Wright', identifier: EMMA_EMAIL },
      });

      const events = await eventsOf(AuditActionEnum.MEMBER_INVITED);

      expect(events).to.have.length(1);
      expect(events[0].actor).to.deep.equal({
        type: AuditActorTypeEnum.MEMBER,
        id: session.user._id,
        name: 'Emma Wright',
        email: EMMA_EMAIL,
      });
    });

    it('records a revoked invite once, with an Unknown actor, as Clerk names no one', async () => {
      await sendClerkEvent('organizationInvitation.revoked', {
        id: 'orginv_nv9702',
        object: 'organization_invitation',
        email_address: 'carla@acme.com',
        role: 'org:viewer',
        organization_id: enterprise.clerkId,
        status: 'revoked',
        inviter_id: null,
        url: 'https://example.clerk.accounts.dev/v1/tickets/accept?ticket=secret-ticket',
      });

      const events = await eventsOf(AuditActionEnum.MEMBER_INVITE_REVOKED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        _organizationId: enterprise.id,
        actor: { type: AuditActorTypeEnum.UNKNOWN },
        resource: { type: AuditResourceTypeEnum.MEMBER, id: 'orginv_nv9702', name: 'carla@acme.com' },
      });
      expect(JSON.stringify(events[0])).not.to.include('secret-ticket');
    });
  });

  describe('organization settings', () => {
    function organizationData(name: string) {
      return {
        id: enterprise.clerkId,
        object: 'organization',
        name,
        slug: 'acme',
        public_metadata: { externalOrgId: enterprise.id },
      };
    }

    it("records a rename made in Clerk's screens, against Novu's copy of the name, and updates that copy", async () => {
      const previousName = (await organizationRepository.findById(enterprise.id))?.name;

      await sendClerkEvent('organization.updated', organizationData('Acme Renamed'));

      const events = await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        _organizationId: enterprise.id,
        actor: { type: AuditActorTypeEnum.UNKNOWN },
        resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: enterprise.id, name: 'Acme Renamed' },
        changes: [{ field: 'name', before: previousName, after: 'Acme Renamed' }],
        ip: CLIENT_IP,
      });
      expect((await organizationRepository.findById(enterprise.id))?.name).to.equal('Acme Renamed');
    });

    it('records a change that keeps the name as an organization change, not a rename', async () => {
      const name = (await organizationRepository.findById(enterprise.id))?.name as string;

      await sendClerkEvent('organization.updated', { ...organizationData(name), has_image: true });

      const events = await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({
        actor: { type: AuditActorTypeEnum.UNKNOWN },
        resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: enterprise.id, name },
        details: { slug: 'acme', hasLogo: true },
        ip: CLIENT_IP,
      });
      expect(events[0].changes ?? []).to.deep.equal([]);
    });

    it("records nothing for a change Novu's own server made, but still updates the copy of the name", async () => {
      await sendClerkEvent('organization.updated', organizationData('Acme By Novu'), {
        userAgent: '@clerk/express@2.1.19',
      });

      expect(await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED)).to.deep.equal([]);
      expect((await organizationRepository.findById(enterprise.id))?.name).to.equal('Acme By Novu');
    });

    it('records a settings change made in the dashboard once, credited to the member', async () => {
      await session.testAgent
        .patch('/v1/organizations/settings')
        .send({ removeNovuBranding: true, targetLocales: ['de_DE'] })
        .expect(200);

      const events = await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED);

      expect(events).to.have.length(1);
      expect(events[0]).to.deep.include({ _organizationId: enterprise.id });
      expectMemberFromDashboard(events[0], session);
      expect(events[0].changes).to.deep.equal([
        { field: 'removeNovuBranding', before: false, after: true },
        { field: 'targetLocales', before: [], after: ['de_DE'] },
      ]);
    });

    it('records a new default locale as a translation change, apart from the other settings', async () => {
      await session.testAgent.patch('/v1/organizations/settings').send({ defaultLocale: 'fr_FR' }).expect(200);

      const events = await eventsOf(AuditActionEnum.TRANSLATION_DEFAULT_LOCALE_CHANGED);

      expect(events).to.have.length(1);
      expect(events[0].changes).to.deep.equal([{ field: 'defaultLocale', before: 'en_US', after: 'fr_FR' }]);
      expect(await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED)).to.deep.equal([]);
    });

    it('records a Copilot switch turned on once, credited to the member', async () => {
      await session.testAgent.patch('/v1/organizations/settings/copilot').send({ slackEnabled: true }).expect(200);

      const events = await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED);

      expect(events).to.have.length(1);
      expectMemberFromDashboard(events[0], session);
      expect(events[0].changes).to.deep.equal([{ field: 'copilot.slackEnabled', before: false, after: true }]);
    });
  });

  describe('while audit logs are off', () => {
    beforeEach(() => {
      process.env.IS_AUDIT_LOGS_ENABLED = 'false';
    });

    it('records a removed member nowhere, without asking Clerk whether the account still exists', async () => {
      await sendClerkEvent('organizationMembership.deleted', membershipData(enterprise));

      expect(clerk.users.getUser.called).to.equal(false);
      expect(await eventsOf(AuditActionEnum.MEMBER_REMOVED)).to.deep.equal([]);
      expect(await eventsOf(AuditActionEnum.USER_DELETED)).to.deep.equal([]);
    });

    it('records a sign-in nowhere', async () => {
      await sendClerkEvent('session.created', sessionData('active'));

      expect(await eventsOf(AuditActionEnum.USER_SIGNED_IN)).to.deep.equal([]);
    });

    it("records a rename nowhere, but still updates Novu's copy of the name", async () => {
      await sendClerkEvent('organization.updated', {
        id: enterprise.clerkId,
        object: 'organization',
        name: 'Acme While Off',
        public_metadata: { externalOrgId: enterprise.id },
      });

      expect(await eventsOf(AuditActionEnum.ORGANIZATION_UPDATED)).to.deep.equal([]);
      expect((await organizationRepository.findById(enterprise.id))?.name).to.equal('Acme While Off');
    });
  });
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
