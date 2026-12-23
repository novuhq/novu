import { Controller, Get, Inject, Injectable, Post } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** Injected by a token, typed by an interface a listed repository implements. */
export interface IFixtureCustomerRepository {
  find(): Promise<{ email: string }[]>;
}

/** Holds customer data in the fixture lists. */
export class FixtureCustomerRepository implements IFixtureCustomerRepository {
  find(): Promise<{ email: string }[]> {
    return Promise.resolve([]);
  }
}

/** Holds no customer data in the fixture lists. */
export class FixtureTeamRepository {
  find(): Promise<{ name: string }[]> {
    return Promise.resolve([]);
  }
}

/** On neither fixture list. */
export class FixtureUnlistedRepository {
  find(): Promise<unknown[]> {
    return Promise.resolve([]);
  }
}

/** Injected by a token, typed by an interface no class implements: the walk can't resolve it. */
export interface IFixtureMailer {
  send(): Promise<void>;
}

@Injectable()
export class FixtureGetProfiles {
  constructor(private readonly customerRepository: FixtureCustomerRepository) {}

  execute() {
    return this.customerRepository.find();
  }
}

@Injectable()
export class FixtureGetTeam {
  constructor(private readonly teamRepository: FixtureTeamRepository) {}

  execute() {
    return this.teamRepository.find();
  }
}

/** Reaches the customer repository two classes down. */
@Injectable()
export class FixtureExportProfiles {
  constructor(private readonly getProfiles: FixtureGetProfiles) {}

  execute() {
    return this.getProfiles.execute();
  }
}

/** Without a constructor of its own: the walk reads its base class's. */
@Injectable()
export class FixtureExportProfilesAgain extends FixtureExportProfiles {}

/** Looks a service up at run time; the fixture lists review it as reaching no customer data. */
@Injectable()
export class FixtureReviewedLookup {
  constructor(private readonly moduleRef: ModuleRef) {}

  execute() {
    return this.moduleRef.get(FixtureGetTeam).execute();
  }
}

/** Needs the helper, which needs it back (`forwardRef` in Nest), and reaches the customer repository itself. */
@Injectable()
export class FixtureCycleService {
  constructor(
    readonly helper: FixtureCycleHelper,
    private readonly customerRepository: FixtureCustomerRepository
  ) {}

  execute() {
    return this.customerRepository.find();
  }
}

/** Reaches the customer repository only through the service that needs it. */
@Injectable()
export class FixtureCycleHelper {
  constructor(private readonly service: FixtureCycleService) {}

  execute() {
    return this.service.execute();
  }
}

/** Routes the reach walk must follow. Never mounted. */
@Controller('fixture-reach')
export class FixtureReachController {
  constructor(
    private readonly getProfiles: FixtureGetProfiles,
    private readonly getTeam: FixtureGetTeam,
    private readonly exportProfilesAgain: FixtureExportProfilesAgain,
    private readonly moduleRef: ModuleRef,
    private readonly reviewed: FixtureReviewedLookup,
    @Inject('CUSTOMERS') private readonly customers: IFixtureCustomerRepository,
    @Inject('MAILER') private readonly mailer: IFixtureMailer,
    private readonly unlistedRepository: FixtureUnlistedRepository,
    private readonly service: FixtureCycleService,
    private readonly helper: FixtureCycleHelper,
    // biome-ignore lint/suspicious/noExplicitAny: what a dependency whose import the compiler can't resolve becomes
    private readonly missing: any
  ) {}

  @Get('profiles')
  profiles() {
    return this.getProfiles.execute();
  }

  @Get('team')
  team() {
    return this.getTeam.execute();
  }

  @Post('export')
  exportViaBaseClass() {
    return this.exportProfilesAgain.execute();
  }

  @Get('through-helper')
  throughHelper() {
    return this.loadProfiles();
  }

  @Get('looked-up')
  lookedUp() {
    return this.moduleRef.get(FixtureGetProfiles).execute();
  }

  @Get('looked-up-reviewed')
  lookedUpReviewed() {
    return this.reviewed.execute();
  }

  @Get('by-token')
  byToken() {
    return this.customers.find();
  }

  @Post('by-unknown-token')
  byUnknownToken() {
    return this.mailer.send();
  }

  @Get('unlisted')
  unlisted() {
    return this.unlistedRepository.find();
  }

  @Get('nothing')
  nothing() {
    return { ok: true };
  }

  @Get('cycle-service')
  cycleService() {
    return this.service.execute();
  }

  @Get('cycle-helper')
  cycleHelper() {
    return this.helper.execute();
  }

  @Get('unresolved')
  unresolved() {
    return this.missing.execute();
  }

  private loadProfiles() {
    return this.getProfiles.execute();
  }
}
