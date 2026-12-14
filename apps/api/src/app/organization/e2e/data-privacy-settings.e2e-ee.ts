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
const SENSITIVE_FIELDS_PATH = '/v1/organizations/settings/sensitive-fields';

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

  function signInAs(role: MemberRoleEnum.ADMIN | MemberRoleEnum.AUTHOR) {
    return session.updateEETokenClaims({ org_role: role, org_permissions: ROLE_PERMISSIONS[role] });
  }

  it('returns both settings off and the default words for an organization that never saved them', async () => {
    const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);

    expect(body.data).to.deep.equal({ ...DEFAULT_SETTINGS, isRbacEnabled: true });
  });

  it('saves Hide, Filter and the words an Owner sends, and records who saved them', async () => {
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

    expect(saved.data).to.deep.include({
      hide: { enabled: true, payload: 'sensitive', messageContent: true, subscriber: false },
      filter: { enabled: true },
      sensitiveFields: ['secret', 'otp', 'iban'],
      updatedBy: { name: 'Ada Lovelace' },
      isRbacEnabled: true,
    });
    expect(new Date(saved.data.updatedAt).getTime()).to.be.within(before, Date.now());

    const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);
    expect(body.data).to.deep.equal(saved.data);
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

    const { body } = await session.testAgent
      .patch(SETTINGS_PATH)
      .send({ filter: { enabled: true } })
      .expect(200);

    expect(body.data.updatedBy).to.deep.equal({ name: 'Novu support' });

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

  describe('an Author', () => {
    beforeEach(async () => {
      await signInAs(MemberRoleEnum.AUTHOR);
    });

    it('can neither read nor save the settings', async () => {
      await session.testAgent.get(SETTINGS_PATH).expect(403);
      await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ filter: { enabled: true } })
        .expect(403);
    });

    it('gets no words while no setting uses the list', async () => {
      await storeSettings({ hide: { enabled: true, payload: 'all' }, sensitiveFields: ['otp'] });

      const { body } = await session.testAgent.get(SENSITIVE_FIELDS_PATH).expect(200);

      expect(body.data).to.deep.equal({ words: [] });
    });

    it('gets the words once Filter is on', async () => {
      await storeSettings({ filter: { enabled: true }, sensitiveFields: ['otp', 'iban'] });

      const { body } = await session.testAgent.get(SENSITIVE_FIELDS_PATH).expect(200);

      expect(body.data).to.deep.equal({ words: ['otp', 'iban'] });
    });

    it('gets the default words once Hide is on for sensitive fields only', async () => {
      await storeSettings({ hide: { enabled: true, payload: 'sensitive' } });

      const { body } = await session.testAgent.get(SENSITIVE_FIELDS_PATH).expect(200);

      expect(body.data).to.deep.equal({ words: [...DEFAULT_SENSITIVE_FIELDS] });
    });
  });

  describe('while RBAC is off', () => {
    beforeEach(() => {
      process.env.IS_RBAC_ENABLED = 'false';
    });

    it('says so when the settings are read', async () => {
      const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);

      expect(body.data).to.deep.equal({ ...DEFAULT_SETTINGS, isRbacEnabled: false });
    });

    it('refuses to turn Hide or Filter on', async () => {
      const { body: refused } = await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ hide: { enabled: true } })
        .expect(403);
      expect(refused.message).to.equal('Hide and Filter need role-based access control. Turn it on to use them.');
      await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ filter: { enabled: true } })
        .expect(403);

      const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);
      expect(body.data).to.deep.include({ hide: DEFAULT_SETTINGS.hide, filter: DEFAULT_SETTINGS.filter });
    });

    it('turns Hide and Filter off and saves the words', async () => {
      await storeSettings({ hide: { enabled: true }, filter: { enabled: true } });

      const { body } = await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ hide: { enabled: false }, filter: { enabled: false }, sensitiveFields: ['otp'] })
        .expect(200);

      expect(body.data).to.deep.include({
        hide: { ...DEFAULT_SETTINGS.hide, enabled: false },
        filter: { enabled: false },
        sensitiveFields: ['otp'],
        isRbacEnabled: false,
      });
    });

    it('saves nothing while Hide or Filter stays on', async () => {
      await storeSettings({ filter: { enabled: true } });

      await session.testAgent
        .patch(SETTINGS_PATH)
        .send({ sensitiveFields: ['otp'] })
        .expect(403);

      const { body } = await session.testAgent.get(SETTINGS_PATH).expect(200);
      expect(body.data.sensitiveFields).to.deep.equal([...DEFAULT_SENSITIVE_FIELDS]);
    });

    it('gives no words to anyone', async () => {
      await storeSettings({ filter: { enabled: true } });

      const { body } = await session.testAgent.get(SENSITIVE_FIELDS_PATH).expect(200);

      expect(body.data).to.deep.equal({ words: [] });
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

    it('gives no words', async () => {
      await storeSettings({ filter: { enabled: true } });

      const { body } = await session.testAgent.get(SENSITIVE_FIELDS_PATH).expect(200);

      expect(body.data).to.deep.equal({ words: [] });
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

    it('gives no words', async () => {
      await storeSettings({ filter: { enabled: true } });

      const { body } = await session.testAgent.get(SENSITIVE_FIELDS_PATH).expect(200);

      expect(body.data).to.deep.equal({ words: [] });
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
