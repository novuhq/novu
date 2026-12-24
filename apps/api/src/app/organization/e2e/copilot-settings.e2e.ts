import { CommunityOrganizationRepository } from '@novu/dal';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

describe('Copilot settings - /organizations/settings/copilot #novu-v2', () => {
  let session: UserSession;
  let organizationRepository: CommunityOrganizationRepository;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    organizationRepository = new CommunityOrganizationRepository();
  });

  it('keeps the dashboard and Slack off, and edits on, for an organization that never set them', async () => {
    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot').expect(200);

    expect(body.data).to.deep.equal({ dashboardEnabled: false, slackEnabled: false, editsEnabled: true });
  });

  it('changes only the switches sent, and keeps them', async () => {
    const { body: slackOn } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ slackEnabled: true })
      .expect(200);
    expect(slackOn.data).to.deep.include({ dashboardEnabled: false, slackEnabled: true, editsEnabled: true });

    await session.testAgent.patch('/v1/organizations/settings/copilot').send({ editsEnabled: false }).expect(200);

    const organization = await organizationRepository.findById(session.organization._id);
    expect(organization?.copilotSettings).to.deep.include({ slackEnabled: true, editsEnabled: false });
    expect(organization?.copilotSettings).to.not.have.property('dashboardEnabled');

    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot').expect(200);
    expect(body.data).to.deep.include({ dashboardEnabled: false, slackEnabled: true, editsEnabled: false });
  });

  it('turns the dashboard and Slack on and off on their own', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace' });
    const { body: dashboardOn } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true })
      .expect(200);
    expect(dashboardOn.data).to.deep.include({ dashboardEnabled: true, slackEnabled: false });
    const enabledRecord = { enabledBy: { name: 'Ada Lovelace' }, enabledAt: dashboardOn.data.enabledAt };

    await session.updateEETokenClaims({ firstName: 'Grace', lastName: 'Hopper' });
    const { body: slackOn } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ slackEnabled: true })
      .expect(200);
    expect(slackOn.data).to.deep.include({ dashboardEnabled: true, slackEnabled: true, ...enabledRecord });

    const { body: dashboardOff } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: false })
      .expect(200);
    expect(dashboardOff.data).to.deep.include({ dashboardEnabled: false, slackEnabled: true, ...enabledRecord });

    const { body: allOff } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ slackEnabled: false })
      .expect(200);
    expect(allOff.data).to.deep.equal({ dashboardEnabled: false, slackEnabled: false, editsEnabled: true });
  });

  it('records who turned Copilot on from Slack while it was off everywhere', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace' });

    const { body } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ slackEnabled: true })
      .expect(200);

    expect(body.data).to.deep.include({
      dashboardEnabled: false,
      slackEnabled: true,
      enabledBy: { name: 'Ada Lovelace' },
    });
  });

  it('keeps Slack on when the dashboard is turned off for an organization that saved only the dashboard', async () => {
    await organizationRepository.update(
      { _id: session.organization._id },
      { $set: { copilotSettings: { dashboardEnabled: true } } }
    );

    const { body } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: false })
      .expect(200);

    expect(body.data).to.deep.include({ dashboardEnabled: false, slackEnabled: true });
  });

  it('records who turned the dashboard on, and when', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace' });
    const before = Date.now();

    const { body: turnedOn } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true, slackEnabled: true })
      .expect(200);

    expect(turnedOn.data).to.deep.include({
      dashboardEnabled: true,
      slackEnabled: true,
      editsEnabled: true,
      enabledBy: { name: 'Ada Lovelace' },
    });
    expect(new Date(turnedOn.data.enabledAt).getTime()).to.be.within(before, Date.now());

    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot').expect(200);
    expect(body.data).to.deep.equal(turnedOn.data);

    const organization = await organizationRepository.findById(session.organization._id);
    expect(organization?.copilotSettings?.enabledBy).to.deep.equal({ _userId: session.user._id, name: 'Ada Lovelace' });
  });

  it('names the admin by email when the session has no name', async () => {
    await session.updateEETokenClaims({
      firstName: undefined,
      lastName: undefined,
      email: 'copilot-admin@example.com',
    });

    const { body } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true })
      .expect(200);

    expect(body.data.enabledBy).to.deep.equal({ name: 'copilot-admin@example.com' });
  });

  it('names Novu support when Novu staff signed in as the admin turn the dashboard on', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace', act: { sub: 'user_novu_staff' } });

    const { body } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true })
      .expect(200);

    expect(body.data.enabledBy).to.deep.equal({ name: 'Novu support' });

    const organization = await organizationRepository.findById(session.organization._id);
    expect(organization?.copilotSettings?.enabledBy).to.deep.equal({
      _userId: 'user_novu_staff',
      name: 'Novu support',
    });
  });

  it('keeps who turned the dashboard on while it stays on', async () => {
    await session.updateEETokenClaims({ firstName: 'Ada', lastName: 'Lovelace' });
    const { body: turnedOn } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true })
      .expect(200);
    const enabledRecord = { enabledBy: { name: 'Ada Lovelace' }, enabledAt: turnedOn.data.enabledAt };

    await session.updateEETokenClaims({ firstName: 'Grace', lastName: 'Hopper' });

    const { body: editsOff } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ editsEnabled: false })
      .expect(200);
    expect(editsOff.data).to.deep.include(enabledRecord);

    const { body: onAgain } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true })
      .expect(200);
    expect(onAgain.data).to.deep.include(enabledRecord);

    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot').expect(200);
    expect(body.data).to.deep.include(enabledRecord);
  });

  it('records who turned the dashboard on when another admin turned it off after the switch was read', async () => {
    await session.testAgent.patch('/v1/organizations/settings/copilot').send({ dashboardEnabled: true }).expect(200);
    await session.testAgent.patch('/v1/organizations/settings/copilot').send({ dashboardEnabled: false }).expect(200);
    await session.updateEETokenClaims({ firstName: 'Grace', lastName: 'Hopper' });

    // The save's first read still sees the dashboard on, as if the other admin's "off" landed right after it.
    const { findOne } = CommunityOrganizationRepository.prototype;
    let isStale = true;
    sinon.stub(CommunityOrganizationRepository.prototype, 'findOne').callsFake(async function (
      this: CommunityOrganizationRepository,
      ...args
    ) {
      const organization = await findOne.apply(this, args);
      if (!isStale || !organization || args[1] !== 'name copilotSettings') return organization;

      isStale = false;

      return { ...organization, copilotSettings: { dashboardEnabled: true } };
    });

    const { body } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true })
      .expect(200);

    expect(isStale).to.equal(false);
    expect(body.data).to.deep.include({ dashboardEnabled: true, enabledBy: { name: 'Grace Hopper' } });
  });

  it('keeps Slack off when another admin turned it off after a dashboard save read it as unsaved', async () => {
    await organizationRepository.update(
      { _id: session.organization._id },
      { $set: { copilotSettings: { dashboardEnabled: true, slackEnabled: false } } }
    );

    // The save's first read still sees Slack unsaved, as if the other admin's "off" landed right after it.
    const { findOne } = CommunityOrganizationRepository.prototype;
    let isStale = true;
    sinon.stub(CommunityOrganizationRepository.prototype, 'findOne').callsFake(async function (
      this: CommunityOrganizationRepository,
      ...args
    ) {
      const organization = await findOne.apply(this, args);
      if (!isStale || !organization || args[1] !== 'name copilotSettings') return organization;

      isStale = false;

      return { ...organization, copilotSettings: { dashboardEnabled: true } };
    });

    const { body } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: false })
      .expect(200);

    expect(isStale).to.equal(false);
    expect(body.data).to.deep.include({ dashboardEnabled: false, slackEnabled: false });
  });

  it('forgets who turned the dashboard on once it is turned off', async () => {
    await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: true, slackEnabled: true })
      .expect(200);

    const { body: turnedOff } = await session.testAgent
      .patch('/v1/organizations/settings/copilot')
      .send({ dashboardEnabled: false, slackEnabled: false })
      .expect(200);
    expect(turnedOff.data).to.deep.equal({ dashboardEnabled: false, slackEnabled: false, editsEnabled: true });

    const organization = await organizationRepository.findById(session.organization._id);
    expect(organization?.copilotSettings).to.deep.equal({ dashboardEnabled: false, slackEnabled: false });

    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot').expect(200);
    expect(body.data).to.deep.equal({ dashboardEnabled: false, slackEnabled: false, editsEnabled: true });
  });

  it('rejects a switch that is not a boolean', async () => {
    await session.testAgent.patch('/v1/organizations/settings/copilot').send({ slackEnabled: true }).expect(200);

    await session.testAgent.patch('/v1/organizations/settings/copilot').send({ slackEnabled: 'off' }).expect(422);

    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot').expect(200);
    expect(body.data.slackEnabled).to.equal(true);
  });
});
