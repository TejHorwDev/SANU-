import { and, eq } from 'drizzle-orm';
import type { Guild, MessageCreateOptions, MessageEditOptions } from 'discord.js';
import type { BotDatabase } from '../db/client.js';
import { managedPanels, type ManagedPanelRow } from '../db/schema.js';
import { logger } from '../utils/logger.js';
import { type MediaService } from './mediaService.js';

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
    const regex = /attachment:\/\/([a-f0-9]{8,32})-([a-zA-Z0-9._-]+)/g;
    const seen = new Set<string>();
    const files: Array<{ attachment: Buffer; name: string }> = [];

    for (const match of serialized.matchAll(regex)) {
      const id = match[1];
      const refFilename = match[2];
      if (!id || !refFilename) continue;
      const attachmentName = `${id}-${refFilename}`;
      if (seen.has(attachmentName)) continue;
      seen.add(attachmentName);
      const loaded = await this.mediaService.getMediaBinary(id);
      if (loaded) {
        files.push({
          attachment: loaded.buffer,
          name: attachmentName,
        });
      } else {
        logger.warn(
          'Panels',
          `Referenced Neon media asset "${id}" (${refFilename}) not found in media_assets table.`,
        );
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
    const explicitFiles = Array.isArray(payload.files) ? payload.files : [];
    const dbMediaFiles = await this.resolveComponentDbMediaFiles(payload);
    type AttachmentInput = NonNullable<MessageCreateOptions['files']>[number];
    const requiredFiles: AttachmentInput[] = [...explicitFiles];
    const seenNames = new Set(
      explicitFiles.map((f) => (typeof f === 'object' && f && 'name' in f ? String(f.name) : '')),
    );
    for (const dbFile of dbMediaFiles) {
      if (!seenNames.has(dbFile.name)) {
        seenNames.add(dbFile.name);
        requiredFiles.push(dbFile);
      }
    }

    if (existing && existing.channelId === channelId) {
      try {
        const message = await targetChannel.messages.fetch(existing.messageId);
        const existingAttachmentNames = new Set(
          Array.from(message.attachments?.values?.() ?? []).map((att) => att.name ?? ''),
        );
        const allRequiredPresent =
          requiredFiles.length > 0 &&
          requiredFiles.every((f) => {
            const fname = typeof f === 'object' && f && 'name' in f ? String(f.name) : '';
            return fname !== '' && existingAttachmentNames.has(fname);
          });

        let editPayload: MessageEditOptions;
        if (requiredFiles.length > 0) {
          if (!allRequiredPresent || clearAttachments || existingAttachmentNames.size !== requiredFiles.length) {
            editPayload = { ...payload, files: requiredFiles, attachments: [] };
          } else {
            editPayload = payload;
          }
        } else if (clearAttachments) {
          editPayload = { ...payload, attachments: [] };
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

    const combinedSendFiles: AttachmentInput[] = [...requiredFiles];
    if (explicitFiles.length === 0 && Array.isArray(fallbackFiles)) {
      for (const ff of fallbackFiles) {
        const fname = typeof ff === 'object' && ff && 'name' in ff ? String(ff.name) : '';
        if (!fname || !seenNames.has(fname)) {
          if (fname) seenNames.add(fname);
          combinedSendFiles.push(ff);
        }
      }
    }
    const sendPayload: MessageCreateOptions =
      combinedSendFiles.length > 0 ? { ...payload, files: combinedSendFiles } : payload;
    const createdMsg = await targetChannel.send(sendPayload);
    await this.upsertPanel(guild.id, panelKey, channelId, createdMsg.id, metadata);
    return { action: 'created', channelId, messageId: createdMsg.id };
  }
}
