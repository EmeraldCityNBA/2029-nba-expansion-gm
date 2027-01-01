const URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(cmd) {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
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

const rank = (arr) =>
  arr
    .sort((a, b) => scoreOf(b) - scoreOf(a) || a.ts - b.ts)
    .slice(0, 15);

export default async function handler(req, res) {
  if (!URL || !TOKEN) {
    return res.status(500).json({ error: 'Leaderboard storage not connected' });
  }

  const today = new Date().toISOString().slice(0, 10);
  const now = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;

  try {
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const tag = String(b.tag || '').replace(/[^a-zA-Z0-9_ -]/g, '').trim().slice(0, 14);
      const wins = Number(b.wins);
      const team = b.team === 'LV' ? 'LV' : b.team === 'SEA' ? 'SEA' : null;

      if (!tag || tag.length < 2 || !team || !Number.isInteger(wins) || wins < 0 || wins > 82) {
        return res.status(400).json({ error: 'Invalid run submission' });
      }

      const entry = {
        id: String(b.id || now).slice(0, 24),
        tag,
        team,
        wins,
        out: String(b.out || '').slice(0, 32),
        grade: String(b.grade || '').slice(0, 10),
        champ: Boolean(b.champ),
        finals: Boolean(b.finals),
        playoffs: Boolean(b.playoffs),
        cup: Boolean(b.cup),
        doubleA: Boolean(b.doubleA),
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

    return res.status(200).json({
      today: rank(all.filter((e) => e.date === today)),
      week: rank(all.filter((e) => now - e.ts <= weekMs)),
      allTime: rank([...all]),
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load leaderboard' });
  }
}
