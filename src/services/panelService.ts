import { and, eq } from 'drizzle-orm';
import type { Guild, MessageCreateOptions, MessageEditOptions } from 'discord.js';
import type { BotDatabase } from '../db/client.js';
import { managedPanels, type ManagedPanelRow } from '../db/schema.js';
import { logger } from '../utils/logger.js';
import {
  getDiscordAttachmentNameForAsset,
  type MediaService,
} from './mediaService.js';

export interface PanelSyncOptions {
  readonly guild: Guild;
  readonly panelKey: string;
  readonly channelId: string;
  readonly payload: MessageCreateOptions & MessageEditOptions;
  readonly metadata?: Record<string, unknown>;
  /** Attachments needed when reposting or replacing attachments on an existing panel. */
  readonly fallbackFiles?: MessageCreateOptions['files'];
  /** Clear existing attachments on message.edit even when no replacement files are sent. */
  readonly clearAttachments?: boolean;
}

export interface PanelSyncResult {
  readonly action: 'edited' | 'created';
  readonly channelId: string;
  readonly messageId: string;
}

export class PanelService {
  private mediaService: MediaService | null = null;

  constructor(private readonly db: BotDatabase, mediaService?: MediaService) {
    this.mediaService = mediaService ?? null;
  }

  setMediaService(mediaService: MediaService): void {
    this.mediaService = mediaService;
  }

  private async resolveComponentDbMediaFiles(
    payload: MessageCreateOptions & MessageEditOptions,
  ): Promise<Array<{ attachment: Buffer; name: string }>> {
    if (!this.mediaService || !payload.components) return [];
    const serialized = JSON.stringify(payload.components);
    const regex = /attachment:\/\/([a-f0-9]{12})-([a-zA-Z0-9._-]+)/g;
    const seen = new Set<string>();
    const files: Array<{ attachment: Buffer; name: string }> = [];

    for (const match of serialized.matchAll(regex)) {
      const id = match[1];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const loaded = await this.mediaService.getMediaBinary(id);
      if (loaded) {
        files.push({
          attachment: loaded.buffer,
          name: getDiscordAttachmentNameForAsset(id, loaded.filename),
        });
      }
    }
    return files;
  }

  async getPanel(guildId: string, panelKey: string): Promise<ManagedPanelRow | null> {
    const rows = await this.db
      .select()
      .from(managedPanels)
      .where(and(eq(managedPanels.guildId, guildId), eq(managedPanels.panelKey, panelKey)))
      .limit(1);
    return rows[0] ?? null;
  }

  async listPanels(guildId: string): Promise<ManagedPanelRow[]> {
    return this.db.select().from(managedPanels).where(eq(managedPanels.guildId, guildId));
  }

  async upsertPanel(
    guildId: string,
    panelKey: string,
    channelId: string,
    messageId: string,
    payloadJson: Record<string, unknown> = {},
  ): Promise<ManagedPanelRow> {
    const now = new Date();
    const [row] = await this.db
      .insert(managedPanels)
      .values({
        guildId,
        panelKey,
        channelId,
        messageId,
        payloadJson,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [managedPanels.guildId, managedPanels.panelKey],
        set: {
          channelId,
          messageId,
          payloadJson,
          updatedAt: now,
        },
      })
      .returning();

    return row!;
  }

  async deletePanel(guildId: string, panelKey: string): Promise<void> {
    await this.db
      .delete(managedPanels)
      .where(and(eq(managedPanels.guildId, guildId), eq(managedPanels.panelKey, panelKey)));
  }

  /**
   * Edit an existing panel message in place if possible; otherwise send a new one and update DB.
   */
  async syncDiscordPanel(options: PanelSyncOptions): Promise<PanelSyncResult> {
    const {
      guild,
      panelKey,
      channelId,
      payload,
      metadata = {},
      fallbackFiles,
      clearAttachments = false,
    } = options;
    const targetChannel = await guild.channels.fetch(channelId);
    if (!targetChannel || !targetChannel.isTextBased() || !('send' in targetChannel)) {
      throw new Error(`Channel ${channelId} is not a sendable text channel.`);
    }

    const existing = await this.getPanel(guild.id, panelKey);
    const hasExplicitFiles = Boolean(payload.files && payload.files.length > 0);
    const dbMediaFiles = await this.resolveComponentDbMediaFiles(payload);

    if (existing && existing.channelId === channelId) {
      try {
        const message = await targetChannel.messages.fetch(existing.messageId);
        const existingAttachmentNames = new Set(
          message.attachments?.map((att) => att.name ?? '') ?? [],
        );
        const missingDbFiles = dbMediaFiles.filter(
          (f) => !existingAttachmentNames.has(f.name),
        );

        let editPayload: MessageEditOptions;
        if (hasExplicitFiles || clearAttachments) {
          editPayload = { ...payload, attachments: [] };
        } else if (missingDbFiles.length > 0 || (dbMediaFiles.length === 0 && existingAttachmentNames.size > 0 && payload.components)) {
          // Attach newly referenced Neon DB media or prune removed attachments cleanly
          const allDbIdsMatch = dbMediaFiles.every((f) => existingAttachmentNames.has(f.name));
          if (!allDbIdsMatch && dbMediaFiles.length > 0) {
            editPayload = { ...payload, files: dbMediaFiles, attachments: [] };
          } else {
            editPayload = payload;
          }
        } else {
          editPayload = payload;
        }
        await message.edit(editPayload);
        await this.upsertPanel(guild.id, panelKey, channelId, message.id, metadata);
        return { action: 'edited', channelId, messageId: message.id };
      } catch (error) {
        logger.warn(
          'Panels',
          `Could not edit existing panel "${panelKey}" (${existing.messageId}); reposting.`,
          error,
        );
      }
    } else if (existing && existing.channelId !== channelId) {
      try {
        const oldChannel = await guild.channels.fetch(existing.channelId);
        if (oldChannel && oldChannel.isTextBased() && 'messages' in oldChannel) {
          const oldMsg = await oldChannel.messages.fetch(existing.messageId);
          await oldMsg.delete();
        }
      } catch {
        // Ignore missing old channel/message when moving a panel.
      }
    }

    const combinedFallback = [
      ...(Array.isArray(fallbackFiles) ? fallbackFiles : []),
      ...dbMediaFiles,
    ];
    const sendPayload: MessageCreateOptions =
      !hasExplicitFiles && combinedFallback.length > 0
        ? { ...payload, files: combinedFallback }
        : payload;
    const createdMsg = await targetChannel.send(sendPayload);
    await this.upsertPanel(guild.id, panelKey, channelId, createdMsg.id, metadata);
    return { action: 'created', channelId, messageId: createdMsg.id };
  }
}
