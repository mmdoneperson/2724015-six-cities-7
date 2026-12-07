import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { AuthService } from '../dist/shared/modules/auth/auth.service.js';

test('Bearer tokens require valid signature, claims and expiration', () => {
  const secret = 'unit-test-token-secret';
  const auth = new AuthService({ get: () => secret });
  const userId = '0123456789abcdef01234567';
  const token = auth.createToken(userId);
  assert.equal(auth.verifyToken(token), userId);
  const unauthorized = (error) => error.statusCode === 401;
  assert.throws(() => auth.verifyToken(`${token}forged`), unauthorized);
  assert.throws(() => auth.verifyToken('malformed'), unauthorized);
  assert.throws(() => new AuthService({ get: () => 'other-secret' }).verifyToken(token), unauthorized);
  const [header] = token.split('.');
  function signClaims(claims) {
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const value = `${header}.${payload}`;
    return `${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;
  }
  assert.throws(() => auth.verifyToken(signClaims({ sub: userId, exp: 1 })), unauthorized);
  assert.throws(() => auth.verifyToken(signClaims({ sub: userId })), unauthorized);
  assert.throws(() => auth.verifyToken(signClaims({ sub: 'invalid', exp: Date.now() })), unauthorized);
});

test('Authentication middleware rejects invalid tokens and protects private routes', async () => {
  const { authenticate, requireAuth, requireAnonymous } = await import('../dist/shared/modules/auth/auth.middleware.js');
  const auth = new AuthService({ get: () => 'test-jwt-secret' });
  const userId = '0123456789abcdef01234567';
  function invoke(middleware, header, response = { locals: {} }) {
    let error;
    middleware({ header: () => header }, response, (value) => { error = value; });
    return { error, response };
  }
  const anonymous = invoke(authenticate(auth));
  assert.equal(anonymous.error, undefined);
  assert.equal(invoke(requireAuth, undefined, anonymous.response).error.statusCode, 401);
  assert.equal(invoke(requireAnonymous, undefined, anonymous.response).error, undefined);
  const authorized = invoke(authenticate(auth), `Bearer ${auth.createToken(userId)}`);
  assert.equal(authorized.error, undefined);
  assert.equal(authorized.response.locals.userId, userId);
  assert.equal(invoke(requireAuth, undefined, authorized.response).error, undefined);
  assert.equal(invoke(requireAnonymous, undefined, authorized.response).error.statusCode, 403);
  for (const header of ['Basic credentials', 'Bearer', 'Bearer invalid', 'Bearer invalid extra']) {
    assert.equal(invoke(authenticate(auth), header).error.statusCode, 401);
  }
});
