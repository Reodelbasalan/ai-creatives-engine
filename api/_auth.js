/**
 * Gate for the AI endpoints. The team no longer uses them, so they are OFF:
 * every call is refused unless AI_TOOLS=on is set in Vercel. When on, a login is needed.
 * The underscore keeps Vercel from serving this file as an endpoint.
 *
 * The app sends the user's Supabase login token. Supabase says who it belongs
 * to, and the user's own profile row says their role. Anything unclear is refused.
 *
 *   if (!(await requireLogin(req, res))) return;                          // team only
 *   if (!(await requireLogin(req, res, { allowClients: true }))) return;  // team and real clients
 *
 * Sign-up is public and makes a client account, so a client role alone proves
 * nothing: a client also needs a record in Client Onboarding, which only the team can add.
 */
const SUPABASE_URL = 'https://csyrwvimhvhqurqlrkkw.supabase.co';
// Public (anon) key, the same one app.js ships to every browser.
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNzeXJ3dmltaHZocXVycWxya2t3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0MDE1ODUsImV4cCI6MjA5Njk3NzU4NX0.APMpi2u9sbzuWNJ1-y__FDMCxYb1KPoe11K_Xjnl4p0';
const TEAM_ROLES = ['admin', 'editor', 'brand_intern', 'caller', 'advertiser'];
const CLIENT_MAX_CHARS = 20000;

const LOGIN_FIRST = 'Mag-log in muna ulit, tapos subukan ulit.';
const NO_ACCESS = 'Walang access ang account na ito sa AI tools. I-contact ang admin.';

function refuse(res, status, error) {
  res.status(status).json({ error });
  return null;
}

export async function requireLogin(req, res, { allowClients = false } = {}) {
  if (process.env.AI_TOOLS !== 'on') return refuse(res, 403, 'Naka-off ang AI tools.');

  const token = (/^Bearer\s+(\S+)$/i.exec(req.headers?.authorization || '') || [])[1];
  if (!token) return refuse(res, 401, LOGIN_FIRST);

  const ask = (path) => fetch(SUPABASE_URL + path, {
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(8000)
  });
  const rows = async (path) => {
    const r = await ask(path);
    if (!r.ok) throw new Error('Supabase ' + r.status);
    return r.json();
  };

  try {
    const who = await ask('/auth/v1/user');
    if (who.status >= 500 || who.status === 429) throw new Error('Supabase ' + who.status);
    const user = who.ok ? await who.json() : null;
    if (!user?.id) return refuse(res, 401, LOGIN_FIRST);

    const [profile] = await rows('/rest/v1/profiles?select=role&id=eq.' + encodeURIComponent(user.id));
    const role = profile?.role;
    if (TEAM_ROLES.includes(role)) return { id: user.id, role };

    if (allowClients && role === 'client') {
      // The database lets a client read only their own onboarding record.
      const own = await rows('/rest/v1/clients_onboarding?select=id&limit=1');
      if (own.length) {
        if (JSON.stringify(req.body || {}).length > CLIENT_MAX_CHARS) return refuse(res, 413, 'Masyadong mahaba ang brief. Paikliin muna.');
        return { id: user.id, role };
      }
    }
    return refuse(res, 403, NO_ACCESS);
  } catch (e) {
    console.error('login check failed', e.message);
    return refuse(res, 503, 'Hindi ma-check ang login ngayon. Subukan ulit maya-maya.');
  }
}
