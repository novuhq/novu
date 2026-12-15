import { ModuleRef } from '@nestjs/core';
import { AnalyticsService } from '@novu/application-generic';
import { AuditEventRepository, CommunityOrganizationRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  AuditActionEnum,
  DEFAULT_SENSITIVE_FIELDS,
  type IOrganizationDataPrivacySettings,
  MemberRoleEnum,
  ROLE_PERMISSIONS,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const SETTINGS_PATH = '/v1/organizations/settings/data-privacy';
const RBAC_OFF_MESSAGE = 'Data privacy needs role-based access control.';

const DEFAULT_SETTINGS = {
  hide: { enabled: false, payload: 'all', messageContent: true, subscriber: true },
  filter: { enabled: false },
  sensitiveFields: [...DEFAULT_SENSITIVE_FIELDS],
};

/**
 * Data privacy is on for every test unless the test turns part of it off: Enterprise loaded, the rollout flag, an
 * Enterprise organization and RBAC. Audit logs are on too, to check what a save records.
 */
describe('Data privacy settings - /organizations/settings/data-privacy #novu-v2', () => {
  const organizationRepository = new CommunityOrganizationRepository();
  const auditEventRepository = new AuditEventRepository();
  const savedEnv = {
    NOVU_ENTERPRISE: process.env.NOVU_ENTERPRISE,
    IS_SELF_HOSTED: process.env.IS_SELF_HOSTED,
    IS_DATA_PRIVACY_ENABLED: process.env.IS_DATA_PRIVACY_ENABLED,
    IS_RBAC_ENABLED: process.env.IS_RBAC_ENABLED,
    IS_AUDIT_LOGS_ENABLED: process.env.IS_AUDIT_LOGS_ENABLED,
  };
  let session: UserSession;

  beforeEach(async () => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
    process.env.IS_DATA_PRIVACY_ENABLED = 'true';
    process.env.IS_RBAC_ENABLED = 'true';
    process.env.IS_AUDIT_LOGS_ENABLED = 'true';

    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
      restoreEnv(name, value);
    }
  });

  async function storeSettings(dataPrivacySettings: IOrganizationDataPrivacySettings) {
    const result = await organizationRepository.update(
      { _id: session.organization._id },
      { $set: { dataPrivacySettings } }
    );
    expect(result.modified).to.equal(1);
  }

  function signInAs(role: MemberRoleEnum.ADMIN | MemberRoleEnum.AUTHOR | MemberRoleEnum.VIEWER) {
    return session.updateEETokenClaims({ org_role: role, org_permissions: ROLE_PERMISSIONS[role] });
  }

  it('returns both settings off and the default words for an organization that never saved them', async () => {
    const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);

    expect(body.data).to.deep.equal(DEFAULT_SETTINGS);
  });

  it('saves Hide, Filter and the words an Owner sends, and stores who saved them without returning it', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace' });
    const before = Date.now();

    const { body: saved } = await session.testAgent
      .patch(SETTINGS_PATH)
      .send({
        hide: { enabled: true, payload: 'sensitive', subscriber: false },
        filter: { enabled: true },
        sensitiveFields: ['secret', 'otp', 'iban'],
      })
      .expect(200);

    expect(saved.data).to.deep.equal({
      hide: { enabled: true, payload: 'sensitive', messageContent: true, subscriber: false },
      filter: { enabled: true },
      sensitiveFields: ['secret', 'otp', 'iban'],
    });

    const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);
    expect(body.data).to.deep.equal(saved.data);

    const stored = await organizationRepository.findById(session.organization._id, 'dataPrivacySettings');
    expect(stored?.dataPrivacySettings?.updatedBy).to.deep.equal({ _userId: session.user._id, name: 'Ada Lovelace' });
    expect(new Date(stored?.dataPrivacySettings?.updatedAt ?? 0).getTime()).to.be.within(before, Date.now());
  });

  it('records the change in the audit log with the settings before and after', async () => {
    await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ hide: { enabled: true, payload: 'sensitive' }, filter: { enabled: true }, sensitiveFields: ['otp'] })
      .expect(200);

    const events = await auditEventRepository.find(
      { _organizationId: session.organization._id, action: AuditActionEnum.ORGANIZATION_UPDATED },
      '*'
    );

    expect(events).to.have.length(1);
    expect(events[0].actor).to.deep.include({ id: session.user._id });
    expect(events[0].changes).to.deep.equal([
      { field: 'dataPrivacy.filter.enabled', before: false, after: true },
      { field: 'dataPrivacy.hide.enabled', before: false, after: true },
      { field: 'dataPrivacy.hide.payload', before: 'all', after: 'sensitive' },
      { field: 'dataPrivacy.sensitiveFields', before: [...DEFAULT_SENSITIVE_FIELDS], after: ['otp'] },
    ]);
  });

  it('changes only the settings sent, and the last save wins', async () => {
    await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ hide: { enabled: true, messageContent: false }, sensitiveFields: ['otp'] })
      .expect(200);

    const { body } = await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ hide: { payload: 'off' }, filter: { enabled: true } })
      .expect(200);

    expect(body.data).to.deep.include({
      hide: { enabled: true, payload: 'off', messageContent: false, subscriber: true },
      filter: { enabled: true },
      sensitiveFields: ['otp'],
    });
  });

  it('tracks Hide and Filter turned on or off, and how many words were added and removed', async () => {
    const track = sinon.spy(AnalyticsService.prototype, 'mixpanelTrack');
    const trackedChanges = () =>
      track
        .getCalls()
        .filter((call) => call.args[0] === 'Data Privacy Settings Updated')
        .map((call) => call.args[2]);
    await storeSettings({ filter: { enabled: true } });

    await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ hide: { enabled: true }, filter: { enabled: false }, sensitiveFields: ['secret', 'token', 'iban'] })
      .expect(200);
    await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ hide: { enabled: true }, sensitiveFields: ['secret'] })
      .expect(200);

    expect(trackedChanges()).to.deep.equal([
      {
        _organization: session.organization._id,
        hideTurned: 'on',
        filterTurned: 'off',
        wordsAdded: 1,
        wordsRemoved: 5,
      },
      { _organization: session.organization._id, wordsAdded: 0, wordsRemoved: 2 },
    ]);
  });

  it('lets an Admin read and save the settings', async () => {
    await signInAs(MemberRoleEnum.ADMIN);

    await session.testAgent.get(SETTINGS_PATH).expect(200);
    const { body } = await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ filter: { enabled: true } })
      .expect(200);

    expect(body.data.filter).to.deep.equal({ enabled: true });
  });

  it('names Novu support when Novu staff signed in as the Owner save', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace', act: { sub: 'user_novu_staff' } });

    await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ filter: { enabled: true } })
      .expect(200);

    const stored = await organizationRepository.findById(session.organization._id, 'dataPrivacySettings');
    expect(stored?.dataPrivacySettings?.updatedBy).to.deep.equal({ _userId: 'user_novu_staff', name: 'Novu support' });
  });

  describe('validating the words', () => {
    it('refuses a word with anything but letters and numbers', async () => {
      const { body } = await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ sensitiveFields: ['otp', 'otp code'] })
        .expect(400);

      expect(body.message).to.equal('"otp code": use letters and numbers only, no spaces.');
    });

    it('refuses the same word twice, whatever its case', async () => {
      const { body } = await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ sensitiveFields: ['otp', 'OTP'] })
        .expect(400);

      expect(body.message).to.equal('OTP is already in the list.');
    });

    it('refuses a 51st word', async () => {
      const words = Array.from({ length: 51 }, (_, index) => `word${index}`);

      const { body } = await session.testAgent.patch(SETTINGS_PATH).send({ sensitiveFields: words }).expect(400);

      expect(body.message).to.equal('You can add up to 50 words. Remove one to add another.');

      const { body: settings } = await session.testAgent.get(SETTINGS_PATH).expect(200);
      expect(settings.data.sensitiveFields).to.deep.equal([...DEFAULT_SENSITIVE_FIELDS]);
    });

    it('saves 50 words', async () => {
      const words = Array.from({ length: 50 }, (_, index) => `word${index}`);

      const { body } = await session.testAgent.patch(SETTINGS_PATH).send({ sensitiveFields: words }).expect(200);

      expect(body.data.sensitiveFields).to.deep.equal(words);
    });

    it('refuses a Hide payload mode it does not know', async () => {
      await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ hide: { payload: 'some' } })
        .expect(422);
    });
  });

  describe('an Author or a Viewer', () => {
    for (const role of [MemberRoleEnum.AUTHOR, MemberRoleEnum.VIEWER] as const) {
      it(`reads the settings an Owner reads, but can't save them (${role})`, async () => {
        await storeSettings({ filter: { enabled: true }, sensitiveFields: ['otp', 'iban'] });
        const { body: ownerView } = await session.testAgent.get(SETTINGS_PATH).expect(200);
        await signInAs(role);

        const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);
        expect(body.data).to.deep.equal(ownerView.data);

        await session.testAgent
          .patch(SETTINGS_PATH)
          .send({ filter: { enabled: false } })
          .expect(403);
      });
    }
  });

  describe('while RBAC is off', () => {
    beforeEach(() => {
      process.env.IS_RBAC_ENABLED = 'false';
    });

    it('refuses to read the settings', async () => {
      const { body } = await session.testAgent.get(SETTINGS_PATH).expect(403);

      expect(body.message).to.equal(RBAC_OFF_MESSAGE);
    });

    it('refuses to turn Hide or Filter on', async () => {
      const { body } = await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ hide: { enabled: true }, filter: { enabled: true } })
        .expect(403);

      expect(body.message).to.equal(RBAC_OFF_MESSAGE);
    });

    it('refuses even to turn them off', async () => {
      await storeSettings({ hide: { enabled: true }, filter: { enabled: true } });

      const { body } = await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ hide: { enabled: false }, filter: { enabled: false } })
        .expect(403);
      expect(body.message).to.equal(RBAC_OFF_MESSAGE);

      const stored = await organizationRepository.findById(session.organization._id, 'dataPrivacySettings');
      expect(stored?.dataPrivacySettings).to.deep.equal({ hide: { enabled: true }, filter: { enabled: true } });
    });
  });

  describe('while the rollout flag is off', () => {
    beforeEach(() => {
      process.env.IS_DATA_PRIVACY_ENABLED = 'false';
    });

    it('refuses to read or save the settings', async () => {
      const { body } = await session.testAgent.get(SETTINGS_PATH).expect(403);
      expect(body.message).to.equal('Data privacy is not enabled for this organization.');

      await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ filter: { enabled: false } })
        .expect(403);
    });
  });

  describe('outside the Enterprise plan', () => {
    beforeEach(async () => {
      await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);
    });

    it('asks for the plan to read or save the settings', async () => {
      const { body } = await session.testAgent.get(SETTINGS_PATH).expect(402);
      expect(body.message).to.equal('Data privacy is part of the Enterprise plan.');

      await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ filter: { enabled: true } })
        .expect(402);
    });
  });

  it('leaves the settings out of the organization route, and keeps every other field', async () => {
    // The test server can't reach Clerk, so the organization repository gets a fake Clerk that knows this organization.
    const clerk = {
      organizations: {
        getOrganization: async () => ({
          id: session.organization.externalId,
          name: session.organization.name,
          publicMetadata: { externalOrgId: session.organization._id },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      },
    };
    const moduleRef: ModuleRef = testServer.getService(ModuleRef);
    for (const repository of new Set(moduleRef.get('ORGANIZATION_REPOSITORY', { strict: false, each: true }))) {
      sinon.replace(repository, 'clerkClient', clerk);
    }

    const { body: before } = await session.testAgent.get('/v1/organizations/me').expect(200);
    await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ filter: { enabled: true }, sensitiveFields: ['otp'] })
      .expect(200);

    const { body } = await session.testAgent.get('/v1/organizations/me').expect(200);

    expect(body.data).to.not.have.property('dataPrivacySettings');
    expect(Object.keys(body.data)).to.have.members(Object.keys(before.data));
  });
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
