import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const fastTimeout = fn => { queueMicrotask(fn); return 0; };
const quiet = { warn(){}, error(){}, log(){} };

// ---- session ---------------------------------------------------------------
function loadAuth({ session = { user:{ id:'MEMBER' } }, getSessionError = null, users = [], rpcs = [] } = {}){
  const calls = { getUser:0, signOut:0, signIn:0, rpc:0 };
  const next = (list, index) => list[Math.min(index, list.length - 1)];
  const sb = {
    auth:{
      getSession:async () => ({ data:{ session }, error:getSessionError }),
      getUser:async () => next(users, calls.getUser++),
      signOut:async () => { calls.signOut += 1; return { error:null }; },
      signInAnonymously:async () => { calls.signIn += 1; const user = { id:'NEW' }; return { data:{ user, session:{ user } }, error:null }; }
    },
    rpc:async () => next(rpcs, calls.rpc++)
  };
  const context = { sb, console:quiet, setTimeout:fastTimeout };
  context.window = context;
  vm.runInNewContext(read('auth-session.js'), context);
  const state = {};
  return { state, calls, auth:context.BiteBossAuth.createAuth(state, { stableHash:() => 1, rpcRow:v => v }) };
}
const failed = error => ({ data:{ user:null }, error });
const okUser = { data:{ user:{ id:'MEMBER' } }, error:null };

test('session: network failure, 429 and 5xx never replace the stored login', async () => {
  for(const status of [0, undefined, 429, 500, 502, 503, 504]){
    const t = loadAuth({ users:[failed({ name:'AuthRetryableFetchError', status })] });
    const session = await t.auth.ensureUserSession();
    assert.equal(session.user.id, 'MEMBER', `status ${status}`);
    assert.equal(t.state.authUser.id, 'MEMBER');
    assert.deepEqual([t.calls.getUser, t.calls.signOut, t.calls.signIn], [2, 0, 0], `status ${status}`);
  }
});

test('session: one failed check followed by a good answer continues normally', async () => {
  const t = loadAuth({ users:[failed({ status:503 }), okUser] });
  await t.auth.ensureUserSession();
  assert.equal(t.state.authUser.id, 'MEMBER');
  assert.equal(t.calls.signIn, 0);
});

test('session: a deleted or invalid account still gets a new session', async () => {
  for(const error of [{ status:403, code:'user_not_found' }, { status:401 }, { name:'AuthSessionMissingError', status:400 }]){
    const t = loadAuth({ users:[failed(error)] });
    await t.auth.ensureUserSession();
    assert.equal(t.state.authUser.id, 'NEW');
    assert.deepEqual([t.calls.getUser, t.calls.signOut, t.calls.signIn], [1, 1, 1]);
  }
});

test('session: a dead refresh token starts over, a failed refresh request does not', async () => {
  const dead = loadAuth({ session:null, getSessionError:{ status:400, code:'refresh_token_not_found' } });
  await dead.auth.ensureUserSession();
  assert.equal(dead.state.authUser.id, 'NEW');
  const offline = loadAuth({ session:null, getSessionError:{ status:0, name:'AuthRetryableFetchError' } });
  await assert.rejects(offline.auth.ensureUserSession());
  assert.equal(offline.calls.signIn, 0);
});

test('session: member lookup is retried on temporary errors only', async () => {
  const member = { data:{ authenticated:true, player_user_id:'P' }, error:null, status:200 };
  const flaky = loadAuth({ rpcs:[{ error:{ message:'x' }, status:503 }, { error:{ message:'x' }, status:0 }, member] });
  assert.equal((await flaky.auth.restorePlayerSession()).player_user_id, 'P');
  assert.equal(flaky.calls.rpc, 3);
  const denied = loadAuth({ rpcs:[{ error:{ message:'x' }, status:403 }] });
  assert.equal(await denied.auth.restorePlayerSession(), null);
  assert.equal(denied.calls.rpc, 1);
});

// ---- store QR while signed out ----------------------------------------------
function loadGame({ authenticated = false, claims = [{ data:{ outcome:'crew', store_id:'s1' }, error:null }] } = {}){
  const log = { claims:[], logins:0, toasts:[], status:{ textContent:"" } };
  let now = 1_000_000;
  const DateMock = class extends Date { static now(){ return now; } };
  const base = {
    playerSession:authenticated ? { authenticated:true } : null, captureCooldown:null, stores:[], organization:null,
    $:selector => selector === '#memberAuthStatus' ? log.status : null,
    openMemberLogin:() => { log.logins += 1; }, toast:message => log.toasts.push(message),
    getPositionSafe:async () => ({ coords:{ latitude:37, longitude:127, accuracy:10 } })
  };
  const bridge = new Proxy(base, { get:(target, key) => key in target ? target[key] : async () => null });
  const sb = { rpc:async (name, args) => {
    if(name !== 'biteboss_claim_store') return { data:{}, error:null };
    log.claims.push(args.p_qr_token);
    return claims[Math.min(log.claims.length - 1, claims.length - 1)];
  } };
  const context = { sb, console:quiet, URL, Date:DateMock, setTimeout:fastTimeout,
    location:{ href:'https://biteboss.dasaft.com/?claim=TOKEN', pathname:'/', origin:'https://biteboss.dasaft.com' }, history:{ replaceState(){} } };
  context.window = context;
  vm.runInNewContext(read('game-capture.js'), context);
  return { log, base, advance:ms => { now += ms; }, game:context.BiteBossGameCapture.createGameCapture(bridge) };
}

test('claim link: signed-out visitor logs in and the same QR is claimed once', async () => {
  const t = loadGame();
  await t.game.handleClaimParam();
  assert.equal(t.log.logins, 1);
  assert.deepEqual(t.log.claims, [], 'the server is not called before login');
  assert.deepEqual(t.log.toasts, [], 'a toast would replace the login form');
  assert.match(t.log.status.textContent, /이어서/);
  assert.equal(await t.game.resumePendingClaim(), false, 'nothing happens without a login');
  assert.deepEqual(t.log.claims, []);

  const u = loadGame();
  await u.game.handleClaimParam();
  u.base.playerSession = { authenticated:true };
  assert.equal(await u.game.resumePendingClaim(), true);
  assert.deepEqual(u.log.claims, ['TOKEN']);
  assert.equal(await u.game.resumePendingClaim(), false);
  assert.deepEqual(u.log.claims, ['TOKEN']);
});

test('claim link: a saved QR expires after 10 minutes', async () => {
  const t = loadGame();
  await t.game.handleClaimParam();
  t.base.playerSession = { authenticated:true };
  t.advance(10 * 60 * 1000 + 1);
  assert.equal(await t.game.resumePendingClaim(), false);
  assert.deepEqual(t.log.claims, []);
});

test('claim link: a session the server no longer accepts also resumes after login', async () => {
  const t = loadGame({ authenticated:true, claims:[{ data:null, error:{ message:'MEMBER_LOGIN_REQUIRED' } }, { data:{ outcome:'crew' }, error:null }] });
  await t.game.handleClaimParam();
  assert.equal(t.log.logins, 1);
  await t.game.resumePendingClaim();
  assert.deepEqual(t.log.claims, ['TOKEN', 'TOKEN']);
});

test('claim link: signed-in members claim directly; only real claim links are accepted from the OS', async () => {
  const t = loadGame({ authenticated:true });
  await t.game.handleClaimParam();
  assert.equal(t.log.logins, 0);
  assert.deepEqual(t.log.claims, ['TOKEN']);
  assert.equal(t.game.extractClaimLinkToken('https://biteboss.dasaft.com/index.html?claim=abc'), 'abc');
  assert.equal(t.game.extractClaimLinkToken('https://biteboss.dasaft.com/store/x'), '');
  assert.equal(t.game.extractClaimLinkToken('not a url'), '');
});

test('claim link: login, registration and native links are wired', () => {
  const app = read('app.js');
  assert.equal(app.match(/!await resumePendingClaim\(\) && pendingCrewInviteToken/g)?.length, 2);
  assert.match(app, /extractClaimLinkToken\(incoming\)[\s\S]{0,200}queuedClaimToken = claimToken/);
  assert.ok(app.indexOf('claimLinksReady = true') > app.indexOf('await restorePlayerSession();'));
});
