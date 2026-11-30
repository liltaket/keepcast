import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CastError, type ReceiverSnapshot, type SendOptions } from '../src/cast/dashcast.ts';
import { Keeper, type CastPort, type KeeperTarget } from '../src/cast/keeper.ts';

class FakeCast implements CastPort {
  snapshot: ReceiverSnapshot = { host: 'h', state: 'idle', applications: [] };
  sends: { url: string; options: SendOptions | undefined }[] = [];
  stops: string[] = [];
  failStatus: CastError | undefined;
  nextSession = 1;

  async status(): Promise<ReceiverSnapshot> {
    if (this.failStatus) throw this.failStatus;
    return this.snapshot;
  }
  async send(_host: string, url: string, options?: SendOptions) {
    if (this.snapshot.state === 'other_app' && !options?.interrupt) throw new CastError('other_app_active');
    this.sends.push({ url, options });
    const sessionId = `s${this.nextSession++}`;
    this.dashcast(sessionId);
    return { host: 'h', sessionId, receiver: this.snapshot };
  }
  async stop(_host: string, sessionId: string) {
    this.stops.push(sessionId);
    this.idle();
  }
  idle(): void {
    this.snapshot = { host: 'h', state: 'idle', applications: [] };
  }
  dashcast(sessionId: string): void {
    this.snapshot = {
      host: 'h',
      state: 'dashcast',
      applications: [{ appId: '84912283', sessionId, transportId: `t-${sessionId}` }],
      dashcastSessionId: sessionId,
    };
  }
  other(name = 'YouTube'): void {
    this.snapshot = { host: 'h', state: 'other_app', applications: [{ appId: 'X', displayName: name, sessionId: 'yt' }] };
  }
}

function setup(alive = { value: false }) {
  let now = 1_000_000;
  const cast = new FakeCast();
  const keeper = new Keeper({
    cast,
    isAlive: () => alive.value,
    now: () => now,
    graceMs: 90_000,
    retryMs: 30_000,
    adoptMs: 45_000,
  });
  const target: KeeperTarget = { id: 'bed', host: 'h', enabled: true, mode: 'dashboard', url: 'http://x/s/t/' };
  keeper.upsert(target);
  const tick = async (advanceMs = 0) => {
    now += advanceMs;
    await keeper.tick(keeper.runtimeFor('bed')!);
  };
  return { cast, keeper, tick, alive, advance: (ms: number) => (now += ms) };
}

test('casts to an idle screen and reports showing once the page checks in', async () => {
  const { cast, keeper, tick, alive } = setup();
  await tick();
  assert.equal(cast.sends.length, 0, 'first look only notes the idle screen');
  await tick(3_000);
  assert.equal(cast.sends.length, 1);
  assert.equal(keeper.status('bed')?.state, 'loading');
  alive.value = true;
  await tick(10_000);
  assert.equal(keeper.status('bed')?.state, 'showing');
  assert.equal(cast.sends.length, 1);
});

test('steps aside for another app and returns only after the grace period', async () => {
  const { cast, keeper, tick, alive } = setup();
  await tick();
  await tick(3_000);
  alive.value = true;
  cast.other('Spotify');
  alive.value = false;
  await tick(10_000);
  assert.equal(keeper.status('bed')?.state, 'yielding');
  assert.equal(keeper.status('bed')?.otherApp, 'Spotify');
  cast.idle();
  await tick(10_000);
  assert.equal(keeper.status('bed')?.state, 'waiting');
  assert.equal(cast.sends.length, 1);
  await tick(85_000);
  await tick(3_000);
  assert.equal(cast.sends.length, 2, 'cast again after 90 s of idle screen');
});

test('reloads its own page when it stops checking in', async () => {
  const { cast, tick, alive } = setup();
  await tick();
  await tick(3_000);
  alive.value = true;
  await tick(10_000);
  alive.value = false;
  await tick(10_000);
  assert.equal(cast.sends.length, 1, 'waits for the retry interval first');
  await tick(25_000);
  assert.equal(cast.sends.length, 2);
  assert.equal(cast.sends[1]?.options?.restart, true);
});

test('never takes over a DashCast session somebody else started', async () => {
  const { cast, keeper, tick, advance } = setup();
  cast.dashcast('foreign');
  advance(60_000);
  await tick();
  assert.equal(keeper.status('bed')?.state, 'yielding');
  await tick(200_000);
  assert.equal(cast.sends.length, 0);
});

test('adopts a running DashCast session when its page is ours', async () => {
  const { cast, keeper, tick, alive } = setup();
  cast.dashcast('from-before-restart');
  alive.value = true;
  await tick();
  assert.equal(keeper.status('bed')?.state, 'showing');
  assert.equal(keeper.status('bed')?.sessionId, 'from-before-restart');
  assert.equal(cast.sends.length, 0);
});

test('an explicit recast interrupts other apps', async () => {
  const { cast, keeper } = setup();
  cast.other();
  keeper.recast('bed', { interrupt: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cast.sends.length, 1);
  assert.equal(cast.sends[0]?.options?.interrupt, true);
});

test('disabling a screen stops our session and leaves the screen alone', async () => {
  const { cast, keeper, tick } = setup();
  await tick();
  await tick(3_000);
  keeper.upsert({ id: 'bed', host: 'h', enabled: false, mode: 'dashboard', url: 'http://x/s/t/' });
  await tick(10_000);
  assert.deepEqual(cast.stops, ['s1']);
  assert.equal(keeper.status('bed')?.state, 'paused');
  await tick(10_000);
  assert.equal(cast.sends.length, 1);
});

test('backs off while the screen is unreachable', async () => {
  const { cast, keeper, tick } = setup();
  cast.failStatus = new CastError('timeout');
  await tick();
  assert.equal(keeper.status('bed')?.state, 'offline');
  const first = keeper.runtimeFor('bed')!.nextCheckAt;
  await tick(first - 1_000_000);
  const second = keeper.runtimeFor('bed')!.nextCheckAt;
  assert.ok(second - (first) > 10_000, 'second wait is longer than the first');
});

test('a screen that is idle only for a moment (an app switch) is not cast to', async () => {
  const { cast, tick } = setup();
  await tick();
  cast.other('Spotify');
  await tick(3_000);
  cast.idle();
  await tick(10_000);
  assert.equal(cast.sends.length, 0);
});
