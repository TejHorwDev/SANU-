import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb, ensureGuildConfigRow } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';
import { hexToIntColor } from '@/lib/shared';

type PrizeMode = 'license_key' | 'account_pass' | 'both' | 'package_only';
type ShareMode = 'unique_pool' | 'shared_single';
type VerifyMode = 'ai_with_fallback' | 'staff_only' | 'none';
type DeliveryTarget = 'ticket_only' | 'dm_only' | 'ticket_and_dm';

interface GiveawayPrizeItem {
  id: string;
  licenseKey?: string | null;
  username?: string | null;
  password?: string | null;
  note?: string | null;
  claimedByUserId?: string | null;
  claimedByUsername?: string | null;
  claimedAt?: string | null;
}

function nullableSnowflake(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const clean = val.trim();
  return /^\d{17,20}$/.test(clean) ? clean : null;
}

function slugifyGiveaway(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || `giveaway-${Date.now().toString(36)}`;
}

function parsePrizePoolLinesWeb(
  rawText: string,
  prizeMode: PrizeMode,
  existingPool: readonly GiveawayPrizeItem[] = [],
): GiveawayPrizeItem[] {
  if (prizeMode === 'package_only') return [];

  const claimed = existingPool.filter((i) => Boolean(i.claimedByUserId));
  const claimedFp = new Set(
    claimed.map((i) => `${(i.licenseKey ?? '').trim()}::${(i.username ?? '').trim()}::${(i.password ?? '').trim()}`),
  );

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const out: GiveawayPrizeItem[] = [];
  const seen = new Set<string>();

  lines.forEach((line, idx) => {
    let licenseKey: string | null = null;
    let username: string | null = null;
    let password: string | null = null;
    let note: string | null = null;

    if (prizeMode === 'license_key') {
      const parts = line.split('|').map((p) => p.trim());
      licenseKey = parts[0] || null;
      note = parts.slice(1).join(' | ').trim() || null;
    } else if (prizeMode === 'account_pass') {
      const pipe = line.split('|').map((p) => p.trim()).filter(Boolean);
      if (pipe.length >= 2) {
        username = pipe[0]!;
        password = pipe[1]!;
        note = pipe.slice(2).join(' | ').trim() || null;
      } else if (line.includes(':')) {
        const i = line.indexOf(':');
        username = line.slice(0, i).trim();
        password = line.slice(i + 1).trim();
      } else {
        const ws = line.split(/\s+/);
        if (ws.length >= 2) {
          username = ws[0]!.trim();
          password = ws.slice(1).join(' ').trim();
        }
      }
    } else if (prizeMode === 'both') {
      const pipe = line.split('|').map((p) => p.trim()).filter(Boolean);
      if (pipe.length >= 3) {
        licenseKey = pipe[0]!;
        username = pipe[1]!;
        password = pipe[2]!;
        note = pipe.slice(3).join(' | ').trim() || null;
      } else if (pipe.length === 2) {
        if (pipe[1]!.includes(':')) {
          licenseKey = pipe[0]!;
          const i = pipe[1]!.indexOf(':');
          username = pipe[1]!.slice(0, i).trim();
          password = pipe[1]!.slice(i + 1).trim();
        } else if (pipe[0]!.includes(':')) {
          const i = pipe[0]!.indexOf(':');
          username = pipe[0]!.slice(0, i).trim();
          password = pipe[0]!.slice(i + 1).trim();
          licenseKey = pipe[1]!;
        } else {
          licenseKey = pipe[0]!;
          username = pipe[1]!;
        }
      } else if (line.includes(':')) {
        const i = line.indexOf(':');
        username = line.slice(0, i).trim();
        password = line.slice(i + 1).trim();
      } else {
        licenseKey = line;
      }
    }

    if (!licenseKey && !username && !password) return;
    const fp = `${(licenseKey ?? '').trim()}::${(username ?? '').trim()}::${(password ?? '').trim()}`;
    if (claimedFp.has(fp) || seen.has(fp)) return;
    seen.add(fp);

    out.push({
      id: createHash('sha1').update(`${fp}#${idx + claimed.length}`).digest('hex').slice(0, 12),
      licenseKey,
      username,
      password,
      note,
      claimedByUserId: null,
      claimedAt: null,
    });
  });

  return [...claimed, ...out];
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? 'save');
  const pool = await ensureDashboardDb();
  const rawConfig = await ensureGuildConfigRow(auth.guildId);

  if (action === 'save_ai_settings') {
    const youtubeChannelName =
      typeof body.youtubeChannelName === 'string' && body.youtubeChannelName.trim()
        ? body.youtubeChannelName.trim().slice(0, 80)
        : String(rawConfig.youtube_channel_name ?? 'DEV INDRA');
    const youtubeChannelHandle =
      typeof body.youtubeChannelHandle === 'string' && body.youtubeChannelHandle.trim()
        ? body.youtubeChannelHandle.trim().slice(0, 80)
        : String(rawConfig.youtube_channel_handle ?? '@devindra_oo');
    const youtubeChannelUrl =
      typeof body.youtubeChannelUrl === 'string' && body.youtubeChannelUrl.trim()
        ? body.youtubeChannelUrl.trim().slice(0, 200)
        : String(rawConfig.youtube_channel_url ?? 'https://www.youtube.com/@devindra_oo');

    const incomingKey = typeof body.geminiApiKey === 'string' ? body.geminiApiKey.trim() : '';
    const clearKey = body.clearGeminiApiKey === true;
    const giveawayChannelId =
      body.giveawayChannelId !== undefined
        ? nullableSnowflake(body.giveawayChannelId)
        : (rawConfig.giveaway_channel_id as string | null) ?? null;

    if (clearKey) {
      await pool.query(
        `UPDATE guild_configs
         SET gemini_api_key = NULL,
             youtube_channel_name = $2,
             youtube_channel_handle = $3,
             youtube_channel_url = $4,
             giveaway_channel_id = $5,
             updated_at = NOW()
         WHERE guild_id = $1`,
        [auth.guildId, youtubeChannelName, youtubeChannelHandle, youtubeChannelUrl, giveawayChannelId],
      );
    } else if (incomingKey.length > 0) {
      await pool.query(
        `UPDATE guild_configs
         SET gemini_api_key = $2,
             youtube_channel_name = $3,
             youtube_channel_handle = $4,
             youtube_channel_url = $5,
             giveaway_channel_id = $6,
             updated_at = NOW()
         WHERE guild_id = $1`,
        [
          auth.guildId,
          incomingKey,
          youtubeChannelName,
          youtubeChannelHandle,
          youtubeChannelUrl,
          giveawayChannelId,
        ],
      );
    } else {
      await pool.query(
        `UPDATE guild_configs
         SET youtube_channel_name = $2,
             youtube_channel_handle = $3,
             youtube_channel_url = $4,
             giveaway_channel_id = $5,
             updated_at = NOW()
         WHERE guild_id = $1`,
        [auth.guildId, youtubeChannelName, youtubeChannelHandle, youtubeChannelUrl, giveawayChannelId],
      );
    }

    await callBotBridge('/internal/cache/invalidate', 'POST', { guildId: auth.guildId });

    const updatedRes = await pool.query(`SELECT gemini_api_key FROM guild_configs WHERE guild_id = $1`, [
      auth.guildId,
    ]);
    const stored = (updatedRes.rows[0]?.gemini_api_key as string | null)?.trim() || '';
    const envFallback = process.env.GEMINI_API_KEY?.trim() || '';

    return NextResponse.json({
      ok: true,
      hasGeminiApiKey: Boolean(stored || envFallback),
      geminiKeySource: stored ? 'dashboard' : envFallback ? 'env' : 'none',
      geminiKeyLast4: stored ? stored.slice(-4) : null,
      youtubeChannelName,
      youtubeChannelHandle,
      youtubeChannelUrl,
      giveawayChannelId,
    });
  }

  if (action === 'test_gemini_key') {
    const candidate =
      typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()
        ? body.geminiApiKey.trim()
        : (rawConfig.gemini_api_key as string | null)?.trim() || process.env.GEMINI_API_KEY?.trim() || '';

    if (!candidate) {
      return NextResponse.json(
        { ok: false, error: 'Paste a Gemini API Key first (or save one in settings).' },
        { status: 400 },
      );
    }

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(candidate)}`,
      );
      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: `Google AI rejected the key (HTTP ${res.status}). Check Google AI Studio key permissions.`,
          },
          { status: 400 },
        );
      }
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const flash = (data.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => (m.name ?? '').replace(/^models\//, ''))
        .find((name) => name.includes('gemini') && name.includes('flash'));
      return NextResponse.json({
        ok: true,
        model: flash ?? 'gemini-2.5-flash',
        message: `Connected cleanly to Google AI Studio (${flash ?? 'gemini-flash'} ready).`,
      });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Network error testing Gemini API.' },
        { status: 500 },
      );
    }
  }

  if (action === 'ensure_channel') {
    const bridge = await callBotBridge<{ channelId: string; autoCreated: boolean }>(
      '/internal/giveaways/ensure-channel',
      'POST',
      { guildId: auth.guildId },
    );
    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Could not ensure giveaway channel' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'claim_action') {
    const claimId = Number(body.claimId);
    const claimAction = String(body.claimAction ?? '');
    if (!Number.isFinite(claimId) || !['approve', 'reject_retry', 'reject_close'].includes(claimAction)) {
      return NextResponse.json({ error: 'Invalid claimId or claimAction' }, { status: 400 });
    }
    const bridge = await callBotBridge('/internal/giveaways/claim-action', 'POST', {
      guildId: auth.guildId,
      claimId,
      action: claimAction,
      actorTag: `Dashboard (${auth.session.username})`,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
    });
    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Claim action failed' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'delete') {
    const giveawayId = Number(body.id ?? body.giveawayId);
    if (!Number.isFinite(giveawayId)) {
      return NextResponse.json({ error: 'Valid giveaway id required' }, { status: 400 });
    }
    const bridge = await callBotBridge('/internal/giveaways/delete', 'POST', {
      guildId: auth.guildId,
      giveawayId,
      deleteDb: true,
    });
    if (!bridge.ok) {
      // Fallback DB delete if bot offline
      await pool.query(`DELETE FROM giveaway_claims WHERE guild_id = $1 AND giveaway_id = $2`, [
        auth.guildId,
        giveawayId,
      ]);
      await pool.query(`DELETE FROM giveaways WHERE guild_id = $1 AND id = $2`, [
        auth.guildId,
        giveawayId,
      ]);
      return NextResponse.json({ ok: true, warning: bridge.error ?? 'Deleted in DB cleanly' });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'set_status') {
    const giveawayId = Number(body.id ?? body.giveawayId);
    const nextStatus = String(body.status ?? 'ended');
    if (!Number.isFinite(giveawayId) || !['active', 'ended', 'draft'].includes(nextStatus)) {
      return NextResponse.json({ error: 'Valid giveaway id and status required' }, { status: 400 });
    }
    await pool.query(
      `UPDATE giveaways SET status = $3, updated_at = NOW() WHERE guild_id = $1 AND id = $2`,
      [auth.guildId, giveawayId, nextStatus],
    );
    const bridge = await callBotBridge('/internal/giveaways/sync', 'POST', {
      guildId: auth.guildId,
      giveawayId,
    });
    return NextResponse.json({
      ok: true,
      botSynced: bridge.ok,
      warning: bridge.ok ? null : bridge.error ?? null,
    });
  }

  if (action === 'sync_one') {
    const giveawayId = Number(body.id ?? body.giveawayId);
    const channelId = nullableSnowflake(body.channelId);
    const bridge = await callBotBridge('/internal/giveaways/sync', 'POST', {
      guildId: auth.guildId,
      ...(Number.isFinite(giveawayId) ? { giveawayId } : {}),
      ...(typeof body.slug === 'string' && body.slug ? { slug: body.slug } : {}),
      ...(channelId ? { channelId } : {}),
    });
    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Discord sync failed' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  // Default: save (create or update giveaway + optionally sync to Discord)
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return NextResponse.json({ error: 'Giveaway title is required' }, { status: 400 });
  }

  const giveawayId = typeof body.id === 'number' && body.id > 0 ? body.id : null;
  const slug = slugifyGiveaway(typeof body.slug === 'string' && body.slug.trim() ? body.slug : title);

  const client = await pool.connect();
  let savedId = 0;
  try {
    await client.query('BEGIN');

    const existingRes = giveawayId
      ? await client.query(
          `SELECT * FROM giveaways WHERE guild_id = $1 AND id = $2 LIMIT 1 FOR UPDATE`,
          [auth.guildId, giveawayId],
        )
      : await client.query(
          `SELECT * FROM giveaways WHERE guild_id = $1 AND slug = $2 LIMIT 1 FOR UPDATE`,
          [auth.guildId, slug],
        );

    const existing = existingRes.rows[0] as Record<string, unknown> | undefined;
    const existingPool = Array.isArray(existing?.prize_pool)
      ? (existing.prize_pool as GiveawayPrizeItem[])
      : [];

    const prizeMode = (
      ['license_key', 'account_pass', 'both', 'package_only'].includes(String(body.prizeMode ?? ''))
        ? String(body.prizeMode)
        : String(existing?.prize_mode ?? 'license_key')
    ) as PrizeMode;

    const shareMode = (
      body.shareMode === 'shared_single' ? 'shared_single' : 'unique_pool'
    ) as ShareMode;

    const prizePool =
      typeof body.prizePoolText === 'string'
        ? parsePrizePoolLinesWeb(body.prizePoolText, prizeMode, existingPool)
        : existingPool;

    const rawMaxClaims = Number(body.maxClaims ?? 0);
    const maxClaims =
      Number.isFinite(rawMaxClaims) && rawMaxClaims > 0
        ? Math.min(5000, Math.floor(rawMaxClaims))
        : prizeMode !== 'package_only' && shareMode === 'unique_pool'
          ? Math.max(1, prizePool.length)
          : Number(existing?.max_claims ?? 10);

    const accentColor =
      typeof body.accentColor === 'number'
        ? body.accentColor
        : typeof body.accentHex === 'string'
          ? hexToIntColor(body.accentHex)
          : Number(existing?.accent_color ?? rawConfig.global_accent_color ?? 0xef4444);

    const status = ['active', 'ended', 'draft'].includes(String(body.status ?? ''))
      ? String(body.status)
      : 'active';

    const verifyMode = (
      body.verifyMode === 'ai_with_fallback' ||
      body.verifyMode === 'staff_only' ||
      body.verifyMode === 'none'
        ? body.verifyMode
        : typeof body.requireYoutubeVerify === 'boolean'
          ? body.requireYoutubeVerify
            ? 'ai_with_fallback'
            : 'none'
          : String(existing?.verify_mode ?? 'ai_with_fallback')
    ) as VerifyMode;
    const requireYoutubeVerify = verifyMode !== 'none';

    const deliveryTarget = (
      body.deliveryTarget === 'dm_only' ||
      body.deliveryTarget === 'ticket_and_dm' ||
      body.deliveryTarget === 'ticket_only'
        ? body.deliveryTarget
        : String(existing?.delivery_target ?? 'ticket_only')
    ) as DeliveryTarget;

    const channelId =
      body.channelId !== undefined
        ? nullableSnowflake(body.channelId)
        : (existing?.channel_id as string | null) ??
          (rawConfig.giveaway_channel_id as string | null) ??
          null;

    const savedRow = existing
      ? await client.query(
          `UPDATE giveaways SET
            slug = $3,
            title = $4,
            description = $5,
            product_slug = $6,
            prize_mode = $7,
            share_mode = $8,
            prize_pool = $9::jsonb,
            max_claims = $10,
            package_filename = $11,
            package_url = $12,
            package_notes = $13,
            requirements_text = $14,
            youtube_channel_name = $15,
            youtube_channel_handle = $16,
            youtube_channel_url = $17,
            require_youtube_verify = $18,
            verify_mode = $19,
            delivery_target = $20,
            required_role_id = $21,
            grant_role_id = $22,
            channel_id = $23,
            thumbnail_url = $24,
            banner_url = $25,
            accent_color = $26,
            button_label = $27,
            status = $28,
            updated_at = NOW()
           WHERE guild_id = $1 AND id = $2
           RETURNING id, slug`,
          [
            auth.guildId,
            Number(existing.id),
            slug,
            title,
            typeof body.description === 'string' ? body.description.trim() : '',
            typeof body.productSlug === 'string' && body.productSlug.trim()
              ? body.productSlug.trim()
              : null,
            prizeMode,
            shareMode,
            JSON.stringify(prizePool),
            maxClaims,
            typeof body.packageFilename === 'string' && body.packageFilename.trim()
              ? body.packageFilename.trim()
              : null,
            typeof body.packageUrl === 'string' && body.packageUrl.trim() ? body.packageUrl.trim() : null,
            typeof body.packageNotes === 'string' && body.packageNotes.trim()
              ? body.packageNotes.trim()
              : null,
            typeof body.requirementsText === 'string' && body.requirementsText.trim()
              ? body.requirementsText.trim()
              : null,
            typeof body.youtubeChannelName === 'string' && body.youtubeChannelName.trim()
              ? body.youtubeChannelName.trim()
              : null,
            typeof body.youtubeChannelHandle === 'string' && body.youtubeChannelHandle.trim()
              ? body.youtubeChannelHandle.trim()
              : null,
            typeof body.youtubeChannelUrl === 'string' && body.youtubeChannelUrl.trim()
              ? body.youtubeChannelUrl.trim()
              : null,
            requireYoutubeVerify,
            verifyMode,
            deliveryTarget,
            nullableSnowflake(body.requiredRoleId),
            nullableSnowflake(body.grantRoleId),
            channelId,
            typeof body.thumbnailUrl === 'string' && body.thumbnailUrl.trim()
              ? body.thumbnailUrl.trim()
              : null,
            typeof body.bannerUrl === 'string' && body.bannerUrl.trim() ? body.bannerUrl.trim() : null,
            accentColor,
            typeof body.buttonLabel === 'string' && body.buttonLabel.trim()
              ? body.buttonLabel.trim()
              : '🎁 Claim Giveaway',
            status,
          ],
        )
      : await client.query(
          `INSERT INTO giveaways (
            guild_id, slug, title, description, product_slug, prize_mode, share_mode,
            prize_pool, max_claims, package_filename, package_url, package_notes,
            requirements_text, youtube_channel_name, youtube_channel_handle, youtube_channel_url,
            require_youtube_verify, verify_mode, delivery_target, required_role_id, grant_role_id,
            channel_id, thumbnail_url, banner_url, accent_color, button_label, status, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8::jsonb, $9, $10, $11, $12,
            $13, $14, $15, $16,
            $17, $18, $19, $20, $21,
            $22, $23, $24, $25, $26, $27, NOW()
          )
          RETURNING id, slug`,
          [
            auth.guildId,
            slug,
            title,
            typeof body.description === 'string' ? body.description.trim() : '',
            typeof body.productSlug === 'string' && body.productSlug.trim()
              ? body.productSlug.trim()
              : null,
            prizeMode,
            shareMode,
            JSON.stringify(prizePool),
            maxClaims,
            typeof body.packageFilename === 'string' && body.packageFilename.trim()
              ? body.packageFilename.trim()
              : null,
            typeof body.packageUrl === 'string' && body.packageUrl.trim() ? body.packageUrl.trim() : null,
            typeof body.packageNotes === 'string' && body.packageNotes.trim()
              ? body.packageNotes.trim()
              : null,
            typeof body.requirementsText === 'string' && body.requirementsText.trim()
              ? body.requirementsText.trim()
              : null,
            typeof body.youtubeChannelName === 'string' && body.youtubeChannelName.trim()
              ? body.youtubeChannelName.trim()
              : null,
            typeof body.youtubeChannelHandle === 'string' && body.youtubeChannelHandle.trim()
              ? body.youtubeChannelHandle.trim()
              : null,
            typeof body.youtubeChannelUrl === 'string' && body.youtubeChannelUrl.trim()
              ? body.youtubeChannelUrl.trim()
              : null,
            requireYoutubeVerify,
            verifyMode,
            deliveryTarget,
            nullableSnowflake(body.requiredRoleId),
            nullableSnowflake(body.grantRoleId),
            channelId,
            typeof body.thumbnailUrl === 'string' && body.thumbnailUrl.trim()
              ? body.thumbnailUrl.trim()
              : null,
            typeof body.bannerUrl === 'string' && body.bannerUrl.trim() ? body.bannerUrl.trim() : null,
            accentColor,
            typeof body.buttonLabel === 'string' && body.buttonLabel.trim()
              ? body.buttonLabel.trim()
              : '🎁 Claim Giveaway',
            status,
          ],
        );

    await client.query('COMMIT');
    savedId = Number(savedRow.rows[0]!.id);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  let syncData = null;
  let warning: string | null = null;
  const effectiveChannelId = nullableSnowflake(body.channelId) ?? (rawConfig.giveaway_channel_id as string | null) ?? null;
  if (body.syncDiscord !== false && ['active', 'ended'].includes(String(body.status ?? 'active'))) {
    const bridge = await callBotBridge('/internal/giveaways/sync', 'POST', {
      guildId: auth.guildId,
      giveawayId: savedId,
      ...(effectiveChannelId ? { channelId: effectiveChannelId } : {}),
    });
    if (bridge.ok) {
      syncData = bridge.data ?? null;
    } else {
      warning = bridge.error ?? 'Saved giveaway, but Discord post failed';
    }
  }

  return NextResponse.json({
    ok: true,
    id: savedId,
    slug,
    syncData,
    warning,
  });
}
