import { createHash, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { BotClient } from '../types/bot.js';
import {
  applyAndSyncGlobalAccentColor,
  createDashboardChannel,
  deleteGiveawayFromDashboard,
  deleteReviewFromDashboard,
  deleteShopFromDashboard,
  ensureGiveawayChannelFromDashboard,
  listGuildEntitiesForDashboard,
  manageGiveawayClaimFromDashboard,
  manageOrderFromDashboard,
  postAnnouncementFromDashboard,
  postProofFromDashboard,
  syncGiveawayFromDashboard,
  syncGuideFromDashboard,
  syncMusicSettingsLive,
  syncPanelFromDashboard,
  syncShopFromDashboard,
} from '../services/discordSyncService.js';
import {
  executeLegacyChannelMigration,
  previewLegacyChannelMigration,
  runFullGuildSync,
  syncLegacyRoleMembers,
  type LegacyMigrationMode,
} from '../services/legacyMigrationService.js';
import { logger } from '../utils/logger.js';
import type { HealthServerHandle, HealthStatusSnapshot } from './health.js';

export function deriveInternalBridgeSecret(discordToken: string, overrideSecret?: string): string {
  if (overrideSecret && overrideSecret.trim().length >= 16) {
    return overrideSecret.trim();
  }
  return createHash('sha256').update(`sanu-bridge:${discordToken}`).digest('hex');
}

function verifyBearer(authHeader: string | undefined, expectedSecret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  if (provided.length !== expectedSecret.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expectedSecret));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.byteLength;
    if (total > 2 * 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

/**
 * Start SANU's HTTP health endpoint + authenticated internal dashboard control API on the configured port.
 */
export function startBotControlServer(
  port: number,
  getStatus: () => Promise<HealthStatusSnapshot> | HealthStatusSnapshot,
  client: BotClient,
): Promise<HealthServerHandle> {
  const internalSecret = deriveInternalBridgeSecret(
    client.env?.DISCORD_TOKEN ?? 'dev',
    process.env.INTERNAL_API_SECRET,
  );

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && (pathname === '/health' || pathname === '/')) {
        try {
          const status = await getStatus();
          sendJson(res, status.discordReady ? 200 : 503, {
            ok: status.discordReady,
            service: 'sanu-bot',
            uptimeSeconds: Math.floor(process.uptime()),
            discordReady: status.discordReady,
            databaseConnected: status.databaseConnected,
          });
        } catch {
          sendJson(res, 500, { ok: false, service: 'sanu-bot' });
        }
        return;
      }

      if (!pathname.startsWith('/internal/')) {
        sendJson(res, 404, { error: 'Not Found' });
        return;
      }

      if (!verifyBearer(req.headers.authorization, internalSecret)) {
        sendJson(res, 401, { error: 'Unauthorized internal request' });
        return;
      }

      if (!client.isReady()) {
        sendJson(res, 503, { error: 'SANU bot is still connecting to Discord gateway' });
        return;
      }

      try {
        if (req.method === 'GET' && pathname === '/internal/guilds') {
          const guilds = [...client.guilds.cache.values()].map((g) => ({
            id: g.id,
            name: g.name,
            memberCount: g.memberCount,
            iconUrl: g.iconURL({ size: 128 }),
          }));
          sendJson(res, 200, { guilds });
          return;
        }

        if (req.method === 'GET' && pathname === '/internal/guild-entities') {
          const guildId = reqUrl.searchParams.get('guildId') || client.env?.DISCORD_GUILD_ID;
          if (!guildId) {
            sendJson(res, 400, { error: 'guildId is required' });
            return;
          }
          const entities = await listGuildEntitiesForDashboard(client, guildId);
          sendJson(res, 200, entities);
          return;
        }

        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        const body = await readJsonBody(req);
        const guildId = String(body.guildId ?? client.env?.DISCORD_GUILD_ID ?? '').trim();
        if (!guildId && pathname !== '/internal/cache/invalidate') {
          sendJson(res, 400, { error: 'guildId is required' });
          return;
        }

        switch (pathname) {
          case '/internal/guild/create-channel': {
            const resData = await createDashboardChannel(client, {
              guildId,
              name: String(body.name ?? ''),
              parentId: typeof body.parentId === 'string' ? body.parentId : null,
              topic: typeof body.topic === 'string' ? body.topic : null,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/sync/panel': {
            const panelKey = String(body.panelKey ?? '') as
              | 'rules'
              | 'links'
              | 'ticket-panel'
              | 'review-panel'
              | 'welcome-test';
            const resData = await syncPanelFromDashboard(
              client,
              guildId,
              panelKey,
              body.mediaChanged !== false,
            );
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/sync/shop': {
            const resData = await syncShopFromDashboard(client, {
              guildId,
              slug: String(body.slug ?? ''),
              channelId: typeof body.channelId === 'string' ? body.channelId : null,
              newChannelName: typeof body.newChannelName === 'string' ? body.newChannelName : null,
              newChannelParentId:
                typeof body.newChannelParentId === 'string' ? body.newChannelParentId : null,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/delete/shop': {
            const resData = await deleteShopFromDashboard(
              client,
              guildId,
              String(body.slug ?? ''),
              Boolean(body.deleteDb),
            );
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/sync/guide': {
            const resData = await syncGuideFromDashboard(client, {
              guildId,
              slug: String(body.slug ?? ''),
              channelId: typeof body.channelId === 'string' ? body.channelId : null,
              newChannelName: typeof body.newChannelName === 'string' ? body.newChannelName : null,
              newChannelParentId:
                typeof body.newChannelParentId === 'string' ? body.newChannelParentId : null,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/delete/guide': {
            const slug = String(body.slug ?? '');
            const deleteDb = Boolean(body.deleteDb);
            const guide = await client.guideService?.getGuide(guildId, slug);
            if (guide?.channelId && guide.messageId) {
              const guild = await client.guilds.fetch(guildId);
              const ch = await guild.channels.fetch(guide.channelId).catch(() => null);
              if (ch && ch.isTextBased() && 'messages' in ch) {
                await ch.messages.fetch(guide.messageId).then((m) => m.delete()).catch(() => undefined);
              }
            }
            await client.panelService?.deletePanel(guildId, `guide:${slug}`);
            if (deleteDb) {
              await client.guideService?.deleteGuide(guildId, slug);
            }
            sendJson(res, 200, { ok: true, slug });
            return;
          }
          case '/internal/post/announcement': {
            const resData = await postAnnouncementFromDashboard(client, {
              guildId,
              channelId: typeof body.channelId === 'string' ? body.channelId : null,
              title: String(body.title ?? ''),
              message: String(body.message ?? ''),
              tag: typeof body.tag === 'string' ? body.tag : undefined,
              thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : null,
              bannerUrl: typeof body.bannerUrl === 'string' ? body.bannerUrl : null,
              footerText: typeof body.footerText === 'string' ? body.footerText : null,
              buttons: Array.isArray(body.buttons) ? (body.buttons as never) : [],
              pingMode:
                body.pingMode === 'members' ||
                body.pingMode === 'clients' ||
                body.pingMode === 'everyone'
                  ? body.pingMode
                  : 'none',
              accentColor:
                typeof body.accentColor === 'number' ? body.accentColor : undefined,
              authorTag: typeof body.authorTag === 'string' ? body.authorTag : undefined,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/post/proof': {
            const resData = await postProofFromDashboard(client, {
              guildId,
              buyerUserId: typeof body.buyerUserId === 'string' ? body.buyerUserId : null,
              productSlug: String(body.productSlug ?? ''),
              planLabel: String(body.planLabel ?? ''),
              amountText: typeof body.amountText === 'string' ? body.amountText : null,
              paymentMethod: typeof body.paymentMethod === 'string' ? body.paymentMethod : null,
              proofUrl: typeof body.proofUrl === 'string' ? body.proofUrl : null,
              notes: typeof body.notes === 'string' ? body.notes : null,
              anonymous: Boolean(body.anonymous),
              verifiedByTag: typeof body.verifiedByTag === 'string' ? body.verifiedByTag : undefined,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/orders/action': {
            const resData = await manageOrderFromDashboard(client, {
              guildId,
              action: String(body.action ?? '') as 'grant' | 'renew' | 'revoke' | 'sweep' | 'deliver',
              orderId: typeof body.orderId === 'number' ? body.orderId : undefined,
              userId: typeof body.userId === 'string' ? body.userId : undefined,
              productSlug: typeof body.productSlug === 'string' ? body.productSlug : undefined,
              planLabel: typeof body.planLabel === 'string' ? body.planLabel : undefined,
              durationRaw: typeof body.durationRaw === 'string' ? body.durationRaw : undefined,
              amountText: typeof body.amountText === 'string' ? body.amountText : null,
              paymentMethod: typeof body.paymentMethod === 'string' ? body.paymentMethod : null,
              postProof: Boolean(body.postProof),
              proofUrl: typeof body.proofUrl === 'string' ? body.proofUrl : null,
              ticketId: typeof body.ticketId === 'number' ? body.ticketId : null,
              ticketChannelId:
                typeof body.ticketChannelId === 'string' ? body.ticketChannelId : null,
              licenseKey: typeof body.licenseKey === 'string' ? body.licenseKey : null,
              customMessage: typeof body.customMessage === 'string' ? body.customMessage : null,
              deliverProduct:
                typeof body.deliverProduct === 'boolean' ? body.deliverProduct : true,
              deliveryTarget:
                typeof body.deliveryTarget === 'string' ? body.deliveryTarget : null,
              deliveredByTag:
                typeof body.deliveredByTag === 'string' ? body.deliveredByTag : null,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/reviews/delete': {
            const reviewId = Number(body.reviewId);
            if (!Number.isFinite(reviewId)) {
              sendJson(res, 400, { error: 'Valid reviewId required' });
              return;
            }
            const resData = await deleteReviewFromDashboard(client, guildId, reviewId);
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/sync/music': {
            const resData = await syncMusicSettingsLive(client, guildId);
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/sync/global-accent': {
            const colorInt = Number(body.colorInt);
            if (!Number.isFinite(colorInt)) {
              sendJson(res, 400, { error: 'colorInt must be numeric' });
              return;
            }
            const resData = await applyAndSyncGlobalAccentColor(client, guildId, colorInt);
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/giveaways/ensure-channel': {
            const resData = await ensureGiveawayChannelFromDashboard(client, guildId);
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/giveaways/sync': {
            const resData = await syncGiveawayFromDashboard(client, {
              guildId,
              giveawayId: typeof body.giveawayId === 'number' ? body.giveawayId : null,
              slug: typeof body.slug === 'string' ? body.slug : null,
              channelId: typeof body.channelId === 'string' ? body.channelId : null,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/giveaways/delete': {
            const giveawayId = Number(body.giveawayId);
            if (!Number.isFinite(giveawayId)) {
              sendJson(res, 400, { error: 'Valid giveawayId required' });
              return;
            }
            const resData = await deleteGiveawayFromDashboard(client, {
              guildId,
              giveawayId,
              deleteDb: body.deleteDb !== false,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/giveaways/claim-action': {
            const claimId = Number(body.claimId);
            const action = String(body.action ?? '') as 'approve' | 'reject_retry' | 'reject_close';
            if (!Number.isFinite(claimId) || !['approve', 'reject_retry', 'reject_close'].includes(action)) {
              sendJson(res, 400, { error: 'Valid claimId and action required' });
              return;
            }
            const resData = await manageGiveawayClaimFromDashboard(client, {
              guildId,
              claimId,
              action,
              actorTag: typeof body.actorTag === 'string' ? body.actorTag : undefined,
              reason: typeof body.reason === 'string' ? body.reason : undefined,
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/migrate/preview': {
            const mode = String(body.mode ?? 'proofs') as LegacyMigrationMode;
            const resData = await previewLegacyChannelMigration(client, {
              guildId,
              mode,
              sourceChannelId:
                typeof body.sourceChannelId === 'string' ? body.sourceChannelId : null,
              limit: typeof body.limit === 'number' ? body.limit : 100,
              defaultProductSlug:
                typeof body.defaultProductSlug === 'string' ? body.defaultProductSlug : undefined,
              includeAlreadyStyled: Boolean(body.includeAlreadyStyled),
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/migrate/execute': {
            const mode = String(body.mode ?? 'proofs') as LegacyMigrationMode;
            const resData = await executeLegacyChannelMigration(client, {
              guildId,
              mode,
              sourceChannelId:
                typeof body.sourceChannelId === 'string' ? body.sourceChannelId : null,
              targetChannelId:
                typeof body.targetChannelId === 'string' ? body.targetChannelId : null,
              limit: typeof body.limit === 'number' ? body.limit : 100,
              defaultProductSlug:
                typeof body.defaultProductSlug === 'string' ? body.defaultProductSlug : undefined,
              deleteOriginals: body.deleteOriginals !== false,
              saveMediaToNeon: body.saveMediaToNeon !== false,
              createOrdersFromProofs: Boolean(body.createOrdersFromProofs),
              includeAlreadyStyled: Boolean(body.includeAlreadyStyled),
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/migrate/roles': {
            const resData = await syncLegacyRoleMembers(client, {
              guildId,
              sourceRoleIds: Array.isArray(body.sourceRoleIds)
                ? body.sourceRoleIds.filter((r): r is string => typeof r === 'string')
                : [],
              productSlug: typeof body.productSlug === 'string' ? body.productSlug : undefined,
              planLabel: typeof body.planLabel === 'string' ? body.planLabel : undefined,
              durationRaw: typeof body.durationRaw === 'string' ? body.durationRaw : 'lifetime',
              grantUnifiedClientRole: body.grantUnifiedClientRole !== false,
              dryRun: Boolean(body.dryRun),
            });
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/migrate/sync-all': {
            const resData = await runFullGuildSync(client, guildId);
            sendJson(res, 200, resData);
            return;
          }
          case '/internal/cache/invalidate': {
            if (guildId) {
              client.guildConfigService?.invalidateCache(guildId);
            }
            client.productService?.clearCache();
            client.guideService?.clearCache();
            sendJson(res, 200, { ok: true });
            return;
          }
          default:
            sendJson(res, 404, { error: `Unknown internal route: ${pathname}` });
            return;
        }
      } catch (error) {
        logger.warn('BotControlAPI', `Error handling ${pathname}`, error);
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : 'Internal control request failed',
        });
      }
    });

    server.once('error', (error) => {
      reject(error);
    });

    server.listen(port, () => {
      const address = server.address();
      const boundPort = typeof address === 'object' && address ? address.port : port;
      logger.info('Health', `HTTP health & dashboard bridge server listening on port ${boundPort}.`);
      resolve({
        port: boundPort,
        close() {
          return new Promise((resClose, rejClose) => {
            server.close((err) => {
              if (err) {
                rejClose(err);
                return;
              }
              resClose();
            });
          });
        },
      });
    });
  });
}
