import { DalService } from '@novu/dal';
import { wsTestServer } from '@novu/testing';

import { bootstrap } from '../src/bootstrap';
import { fakeJwks } from './fake-jwks';

const dalService = new DalService();

before(async () => {
  process.env.API_ROOT_URL = await fakeJwks.start();
  await dalService.connect(String(process.env.MONGO_URL));
  await wsTestServer.create(await bootstrap());
});

after(async () => {
  try {
    await wsTestServer.teardown();

    await dalService.destroy();
    await fakeJwks.stop();
  } catch (e) {
    if (e.code !== 12586) {
      throw e;
    }
  }
});
