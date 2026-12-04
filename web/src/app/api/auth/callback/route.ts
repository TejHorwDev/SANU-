import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import {
  getExternalOrigin,
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE_NAME,
  signDashboardSession,
} from '@/lib/auth';
import { getDashboardEnv } from '@/lib/env';

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

interface DiscordPartialGuild {
  id: string;
  name: string;
  owner?: boolean;
  permissions?: string;
}

function hasManagePermission(guild: DiscordPartialGuild): boolean {
  if (guild.owner) return true;
  if (!guild.permissions) return false;
  try {
    const perms = BigInt(guild.permissions);
    const ADMINISTRATOR = 0x8n;
    const MANAGE_GUILD = 0x20n;
    return (perms & ADMINISTRATOR) === ADMINISTRATOR || (perms & MANAGE_GUILD) === MANAGE_GUILD;
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  const env = getDashboardEnv();
  const origin = getExternalOrigin(req);

  if (!env.discordClientId || !env.discordClientSecret) {
    return NextResponse.redirect(`${origin}/login?error=oauth_not_configured`);
  }

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  cookieStore.delete(OAUTH_STATE_COOKIE);

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(`${origin}/login?error=invalid_oauth_state`);
  }

  try {
    const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.discordClientId,
        client_secret: env.discordClientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${origin}/api/auth/callback`,
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(`${origin}/login?error=oauth_token_failed`);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    const accessToken = tokenData.access_token;
    if (!accessToken) {
      return NextResponse.redirect(`${origin}/login?error=oauth_token_missing`);
    }

    const [userRes, guildsRes] = await Promise.all([
      fetch('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      fetch('https://discord.com/api/v10/users/@me/guilds', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    ]);

    if (!userRes.ok) {
      return NextResponse.redirect(`${origin}/login?error=oauth_profile_failed`);
    }

    const user = (await userRes.json()) as DiscordUser;
    const guilds = guildsRes.ok ? ((await guildsRes.json()) as DiscordPartialGuild[]) : [];
    const isOwner = env.botOwnerIds.includes(user.id);

    let chosenGuildId = env.defaultGuildId || '';
    if (chosenGuildId) {
      const target = guilds.find((g) => g.id === chosenGuildId);
      if (!isOwner && (!target || !hasManagePermission(target))) {
        return NextResponse.redirect(`${origin}/login?error=forbidden_guild_admin`);
      }
    } else {
      const manageable = guilds.find((g) => hasManagePermission(g));
      if (!manageable) {
        return NextResponse.redirect(`${origin}/login?error=no_manageable_server`);
      }
      chosenGuildId = manageable.id;
    }

    const avatarUrl = user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${
          user.avatar.startsWith('a_') ? 'gif' : 'png'
        }?size=128`
      : null;

    const jwt = await signDashboardSession({
      userId: user.id,
      username: user.global_name || user.username,
      avatarUrl,
      guildId: chosenGuildId,
      authMode: 'oauth',
    });

    const isHttps =
      req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';

    const response = NextResponse.redirect(`${origin}/`);
    response.cookies.set(SESSION_COOKIE_NAME, jwt, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: 60 * 60 * 24 * 7,
      path: '/',
    });
    return response;
  } catch {
    return NextResponse.redirect(`${origin}/login?error=oauth_unexpected`);
  }
}
