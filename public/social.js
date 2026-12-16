export const networks = {
  instagram: ['Instagram', 'instagram.com'],
  x: ['X / Twitter', 'x.com'],
  tiktok: ['TikTok', 'tiktok.com', '@'],
  telegram: ['Telegram', 't.me'],
  youtube: ['YouTube', 'youtube.com', '@'],
  vk: ['VK', 'vk.com'],
  threads: ['Threads', 'threads.com', '@'],
  site: ['Сайт', '']
};

export function profileUrl(key, value) {
  if (!Object.hasOwn(networks, key) || typeof value !== 'string') throw Error('Проверьте соцсеть.');
  const [name, domain, prefix = ''] = networks[key];
  const raw = value.trim();
  const invalid = () => { throw Error(name + (domain ? ' — укажите ник или ссылку на профиль.' : ' — укажите адрес сайта.')); };
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw)) invalid();
  const hosts = [domain];
  if (key === 'x') hosts.push('twitter.com');
  if (key === 'threads') hosts.push('threads.net');
  const first = raw.split('/')[0].replace(/^www\./i, '').toLowerCase();
  if (domain && !raw.includes('/') && !hosts.includes(first)) {
    const handle = raw.replace(/^@/, '');
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,99}$/u.test(handle)) invalid();
    return new URL('https://' + domain + '/' + prefix + handle).href;
  }
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); }
  catch { invalid(); }
  if (url.username || url.password || !url.hostname.includes('.') || url.port) invalid();
  url.protocol = 'https:';
  if (domain) {
    if (!hosts.includes(url.hostname.replace(/^www\./, '')) || url.pathname === '/') invalid();
    url.hostname = domain;
    url.search = '';
    url.hash = '';
  }
  if (url.href.length > 2048) invalid();
  return url.href;
}

export function normalizeSocials(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('Проверьте ссылки.');
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, profileUrl(key, value)]));
}
