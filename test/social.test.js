import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSocials, profileUrl } from '../public/social.js';

test('handles and pasted links normalize to stable HTTPS profiles', () => {
  const links = normalizeSocials({ instagram:'@my.name', tiktok:'muse', x:'https://twitter.com/muse?s=1', site:'example.com/about' });
  assert.deepEqual(links, { instagram:'https://instagram.com/my.name', tiktok:'https://tiktok.com/@muse', x:'https://x.com/muse', site:'https://example.com/about' });
  assert.deepEqual(normalizeSocials(links), links);
  assert.deepEqual(normalizeSocials({}), {});
});

test('rejects invalid networks, credentials and misleading URLs', () => {
  for (const value of ['javascript:alert(1)', 'https://x.com.evil.org/name', 'https://user@x.com/name', 'x.com/', '@@name', 42]) {
    assert.throws(()=>profileUrl('x',value));
  }
  assert.throws(()=>normalizeSocials({unknown:'name'}));
  assert.throws(()=>profileUrl('site','javascript:alert(1)'));
});
