const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const BLOCKED_B64 = [
  'ZnVjaw==', 'c2hpdA==', 'Yml0Y2g=', 'YXNzaG9sZQ==', 'Y3VudA==', 'ZGljaw==',
  'Y29jaw==', 'cHVzc3k=', 'bmlnZ2Vy', 'bmlnZ2E=', 'ZmFnZ290', 'ZmFn',
  'cmV0YXJk', 'dHJhbm55', 'a2lrZQ==', 'c3BpYw==', 'Y2hpbms=', 'd2V0YmFjaw==',
  'bmF6aQ==', 'aGl0bGVy', 'cmFwZQ==', 'd2hvcmU=', 'c2x1dA==', 'cG9ybg==',
];
const BLOCKED = BLOCKED_B64.map((s) => Buffer.from(s, 'base64').toString('utf8'));

const isCleanTag = (tag) => {
  const norm = tag
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/[^a-z]/g, '');
  return !BLOCKED.some((w) => norm.includes(w));
};

async function redis(cmd) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const data = await res.json();
  return data.result;
}

const scoreOf = (e) =>
  (e.wins || 0) * 1000 +
  (e.champ ? 500 : e.finals ? 250 : e.playoffs ? 100 : 0) +
  (e.cup ? 75 : 0) +
  (e.doubleA ? 150 : 0);

const rank = (arr) => {
  const bestByTag = new Map();
  for (const e of arr) {
    const k = e.tag.toLowerCase();
    const prev = bestByTag.get(k);
    if (!prev || scoreOf(e) > scoreOf(prev) || (scoreOf(e) === scoreOf(prev) && e.ts < prev.ts)) {
      bestByTag.set(k, e);
    }
  }
  return [...bestByTag.values()]
    .sort((a, b) => scoreOf(b) - scoreOf(a) || a.ts - b.ts)
    .slice(0, 15);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!REDIS_URL || !REDIS_TOKEN) {
    return res.status(500).json({ error: 'Missing KV_REST_API_URL or KV_REST_API_TOKEN in Vercel' });
  }

  const today = new Date().toLocaleDateString('en-CA');
  const now = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;

  try {
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const rawTag = b.tag || b.name || '';
      const tag = String(rawTag).replace(/[^a-zA-Z0-9_ -]/g, '').trim().slice(0, 14);
      const wins = Number(b.wins);
      const team = b.team === 'LV' ? 'LV' : b.team === 'SEA' ? 'SEA' : null;

      if (!tag || tag.length < 2 || !team || !Number.isInteger(wins) || wins < 0 || wins > 82) {
        return res.status(400).json({ error: 'Invalid run submission' });
      }
      if (!isCleanTag(tag)) {
        return res.status(400).json({ error: 'Please choose a clean GM tag' });
      }

      const entry = {
        id: String(b.id || now).slice(0, 24),
        tag,
        name: tag,
        team,
        wins,
        out: String(b.out || '').slice(0, 32),
        grade: String(b.grade || '').slice(0, 10),
        dGrade: String(b.dGrade || '').slice(0, 10),
        champ: Boolean(b.champ),
        finals: Boolean(b.finals),
        playoffs: Boolean(b.playoffs || b.finals || b.champ),
        cup: Boolean(b.cup),
        doubleA: Boolean(b.doubleA || b.dGrade === 'A+'),
        daily: Boolean(b.daily),
        date: today,
        ts: now,
      };

      await redis(['LPUSH', 'gm_runs_v1', JSON.stringify(entry)]);
      await redis(['LTRIM', 'gm_runs_v1', 0, 499]);
    }

    const raw = (await redis(['LRANGE', 'gm_runs_v1', 0, 499])) || [];
    const all = raw
      .map((s) => { try { return JSON.parse(s); } catch { return null; } })
      .filter(Boolean);

    const buckets = {
      today: rank(all.filter((e) => e.date === today)),
      week: rank(all.filter((e) => now - e.ts <= weekMs)),
      all: rank([...all]),
    };
    const range = req.query?.range === 'today' ? 'today' : req.query?.range === 'week' ? 'week' : 'all';

    return res.status(200).json({
      entries: buckets[range],
      ...buckets,
    });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || 'Leaderboard error') });
  }
}
