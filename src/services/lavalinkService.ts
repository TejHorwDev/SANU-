import type { Client } from 'discord.js';
import {
  Connectors,
  Constants,
  LoadType,
  Shoukaku,
  type FilterOptions,
  type Node,
  type NodeOption,
  type Player,
  type Track,
} from 'shoukaku';
import { logger } from '../utils/logger.js';
import type { ExtractedTrackInfo, FilterKey } from './musicSearch.js';

export const DEFAULT_LAVALINK_NODES: readonly NodeOption[] = [
  {
    name: 'millo-v4',
    url: 'lava-v4.millohost.my.id:443',
    auth: 'https://discord.gg/mjS5J2K3ep',
    secure: true,
  },
  {
    name: 'jirayu-v4',
    url: 'lavalink.jirayu.net:443',
    auth: 'youshallnotpass',
    secure: true,
  },
];

export const FILTER_KEY_TO_LAVALINK: Record<FilterKey, FilterOptions | null> = {
  clear: null,
  bassboost: {
    equalizer: [
      { band: 0, gain: 0.28 },
      { band: 1, gain: 0.22 },
      { band: 2, gain: 0.14 },
      { band: 3, gain: 0.06 },
    ],
  },
  bassboost_high: {
    equalizer: [
      { band: 0, gain: 0.48 },
      { band: 1, gain: 0.4 },
      { band: 2, gain: 0.26 },
      { band: 3, gain: 0.14 },
    ],
  },
  nightcore: {
    timescale: { speed: 1.05, pitch: 1.25, rate: 1.0 },
  },
  vaporwave: {
    timescale: { speed: 0.9, pitch: 0.8, rate: 1.0 },
    tremolo: { frequency: 2.0, depth: 0.25 },
  },
  '8d': {
    rotation: { rotationHz: 0.125 },
  },
  karaoke: {
    karaoke: { level: 1.0, monoLevel: 1.0, filterBand: 220, filterWidth: 100 },
  },
  echo: {
    tremolo: { frequency: 3.0, depth: 0.35 },
  },
  surround: {
    channelMix: { leftToLeft: 0.85, leftToRight: 0.25, rightToLeft: 0.25, rightToRight: 0.85 },
  },
  tremolo: {
    tremolo: { frequency: 5.0, depth: 0.5 },
  },
  pop: {
    equalizer: [
      { band: 5, gain: 0.22 },
      { band: 6, gain: 0.26 },
      { band: 7, gain: 0.22 },
      { band: 8, gain: 0.14 },
    ],
  },
  soft: {
    lowPass: { smoothing: 20.0 },
  },
  treble: {
    equalizer: [
      { band: 10, gain: 0.22 },
      { band: 11, gain: 0.28 },
      { band: 12, gain: 0.3 },
      { band: 13, gain: 0.24 },
    ],
  },
  earrape: {
    equalizer: [
      { band: 0, gain: 0.75 },
      { band: 1, gain: 0.75 },
      { band: 2, gain: 0.75 },
    ],
    volume: 3.0,
  },
};

export interface LavalinkResolvedResult {
  readonly tracks: ExtractedTrackInfo[];
  readonly playlistTitle: string | null;
}

export function parseLavalinkNodesFromEnv(
  rawEnv: Record<string, string | undefined> = process.env,
): NodeOption[] {
  if (rawEnv.DISABLE_LAVALINK?.trim().toLowerCase() === 'true') {
    return [];
  }

  const customJson = rawEnv.LAVALINK_NODES?.trim();
  if (customJson) {
    try {
      const parsed = JSON.parse(customJson);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item): item is NodeOption =>
            Boolean(item && typeof item.name === 'string' && typeof item.url === 'string' && typeof item.auth === 'string'),
        );
        if (valid.length > 0) {
          return valid;
        }
      }
    } catch {
      logger.warn('Lavalink', 'Invalid LAVALINK_NODES JSON env var; falling back to default nodes.');
    }
  }

  const nodes: NodeOption[] = [];
  const host = rawEnv.LAVALINK_HOST?.trim();
  const password = rawEnv.LAVALINK_PASSWORD?.trim();
  if (host && password) {
    const port = rawEnv.LAVALINK_PORT?.trim() || '443';
    const secure = rawEnv.LAVALINK_SECURE?.trim().toLowerCase() !== 'false';
    const formattedUrl = host.includes(':') ? host : `${host}:${port}`;
    nodes.push({
      name: 'custom-primary',
      url: formattedUrl,
      auth: password,
      secure,
    });
  }

  for (const fallbackNode of DEFAULT_LAVALINK_NODES) {
    if (!nodes.some((n) => n.url === fallbackNode.url)) {
      nodes.push({ ...fallbackNode });
    }
  }

  return nodes;
}

function getRequiredLavalinkFilterNames(filterKey: FilterKey): string[] {
  const spec = FILTER_KEY_TO_LAVALINK[filterKey];
  if (!spec) return [];
  const keys: string[] = [];
  if (spec.equalizer) keys.push('equalizer');
  if (spec.timescale) keys.push('timescale');
  if (spec.rotation) keys.push('rotation');
  if (spec.karaoke) keys.push('karaoke');
  if (spec.tremolo) keys.push('tremolo');
  if (spec.channelMix) keys.push('channelMix');
  if (spec.lowPass) keys.push('lowPass');
  if (spec.volume !== undefined) keys.push('volume');
  return keys;
}

export function nodeSupportsFilter(node: Pick<Node, 'info'>, filterKey: FilterKey): boolean {
  if (filterKey === 'clear') return true;
  const supported = node.info?.filters;
  if (!Array.isArray(supported) || supported.length === 0) {
    return false;
  }
  const required = getRequiredLavalinkFilterNames(filterKey);
  return required.every((f) => supported.includes(f));
}

function toExtractedTrackInfo(track: Track, nodeName: string): ExtractedTrackInfo {
  const durationSec = track.info.isStream ? 0 : Math.max(0, Math.round((track.info.length ?? 0) / 1000));
  const fallbackUri =
    track.info.uri ||
    (track.info.identifier ? `https://www.youtube.com/watch?v=${track.info.identifier}` : '');

  return {
    title: track.info.title || 'Unknown Title',
    webpageUrl: fallbackUri,
    streamUrl: fallbackUri,
    duration: durationSec,
    thumbnail:
      track.info.artworkUrl ||
      (track.info.sourceName === 'youtube' && track.info.identifier
        ? `https://i.ytimg.com/vi/${track.info.identifier}/hqdefault.jpg`
        : null),
    author: track.info.author || 'Unknown Artist',
    httpHeaders: null,
    source: `lavalink:${track.info.sourceName || 'audio'}`,
    lavalinkEncoded: track.encoded,
    lavalinkNodeName: nodeName,
  };
}

/**
 * Multi-node Lavalink v4 coordinator powered by Shoukaku for low-latency remote voice & DSP playback.
 */
export class LavalinkService {
  readonly shoukaku: Shoukaku;
  private readonly nodeConfigs: NodeOption[];
  private readonly reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private destroyed = false;

  constructor(client: Client, nodeConfigs: NodeOption[] = parseLavalinkNodesFromEnv()) {
    this.nodeConfigs = nodeConfigs;
    this.shoukaku = new Shoukaku(new Connectors.DiscordJS(client), nodeConfigs, {
      resume: true,
      resumeTimeout: 60,
      resumeByLibrary: true,
      reconnectTries: 8,
      reconnectInterval: 5,
      restTimeout: 8,
      moveOnDisconnect: true,
      voiceConnectionTimeout: 10,
      userAgent: 'SANU-Bot/2.0 (Lavalink-v4)',
    });

    this.shoukaku.on('ready', (name, lavalinkResume) => {
      logger.info('Lavalink', `Node "${name}" ready (resumed=${lavalinkResume}).`);
      const timer = this.reconnectTimers.get(name);
      if (timer) {
        clearTimeout(timer);
        this.reconnectTimers.delete(name);
      }
      const node = this.shoukaku.nodes.get(name);
      if (node && !node.info) {
        void node.rest
          .getLavalinkInfo()
          .then((info) => {
            if (info) {
              node.info = info;
            }
          })
          .catch(() => undefined);
      }
    });

    this.shoukaku.on('error', (name, error) => {
      logger.warn('Lavalink', `Node "${name}" error: ${error.message}`);
    });

    this.shoukaku.on('disconnect', (name, count) => {
      logger.warn('Lavalink', `Node "${name}" disconnected (moved ${count} player(s)). Scheduling recovery.`);
      this.scheduleNodeReAdd(name);
    });
  }

  private scheduleNodeReAdd(nodeName: string): void {
    if (this.destroyed || this.reconnectTimers.has(nodeName)) {
      return;
    }
    const cfg = this.nodeConfigs.find((n) => n.name === nodeName);
    if (!cfg) return;

    const timer = setTimeout(() => {
      this.reconnectTimers.delete(nodeName);
      if (this.destroyed || !this.shoukaku.id) return;
      if (!this.shoukaku.nodes.has(nodeName)) {
        try {
          this.shoukaku.addNode({ ...cfg });
        } catch (err) {
          logger.debug('Lavalink', `Re-add node "${nodeName}" deferred: ${err}`);
          this.scheduleNodeReAdd(nodeName);
        }
      }
    }, 25_000);
    timer.unref?.();
    this.reconnectTimers.set(nodeName, timer);
  }

  getConnectedNodes(preferredName?: string): Node[] {
    const connected = [...this.shoukaku.nodes.values()].filter(
      (n) => n.state === Constants.State.CONNECTED,
    );
    connected.sort((a, b) => a.penalties - b.penalties);
    if (preferredName) {
      const idx = connected.findIndex((n) => n.name === preferredName);
      if (idx > 0) {
        const [picked] = connected.splice(idx, 1);
        connected.unshift(picked!);
      }
    }
    return connected;
  }

  hasReadyNode(): boolean {
    return this.getConnectedNodes().length > 0;
  }

  async resolveTracks(
    query: string,
    maxPlaylistItems = 100,
    preferredNodeName?: string,
  ): Promise<LavalinkResolvedResult> {
    const clean = query.trim();
    if (!clean) {
      return { tracks: [], playlistTitle: null };
    }

    const nodes = this.getConnectedNodes(preferredNodeName);
    if (nodes.length === 0) {
      return { tracks: [], playlistTitle: null };
    }

    const isUrl = /^https?:\/\//i.test(clean);
    const hasSearchPrefix = /^(ytsearch|ytmsearch|scsearch|spsearch|amsearch|dzsearch):/i.test(clean);
    const identifiers =
      isUrl || hasSearchPrefix
        ? [clean]
        : [`ytmsearch:${clean}`, `ytsearch:${clean}`, `scsearch:${clean}`];

    for (const identifier of identifiers) {
      for (const node of nodes) {
        try {
          const response = await Promise.race([
            node.rest.resolve(identifier),
            new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 4_500)),
          ]);
          if (!response || response.loadType === LoadType.EMPTY || response.loadType === LoadType.ERROR) {
            continue;
          }

          if (response.loadType === LoadType.TRACK) {
            return {
              tracks: [toExtractedTrackInfo(response.data, node.name)],
              playlistTitle: null,
            };
          }

          if (response.loadType === LoadType.PLAYLIST) {
            const list = response.data.tracks
              .slice(0, maxPlaylistItems)
              .map((t) => toExtractedTrackInfo(t, node.name));
            if (list.length > 0) {
              return {
                tracks: list,
                playlistTitle: response.data.info.name || 'Playlist',
              };
            }
          }

          if (response.loadType === LoadType.SEARCH && response.data.length > 0) {
            return {
              tracks: [toExtractedTrackInfo(response.data[0]!, node.name)],
              playlistTitle: null,
            };
          }
        } catch (err) {
          logger.debug('Lavalink', `Resolve failed on "${node.name}" for "${identifier}": ${err}`);
        }
      }
    }

    return { tracks: [], playlistTitle: null };
  }

  getPlayer(guildId: string): Player | undefined {
    return this.shoukaku.players.get(guildId);
  }

  getConnectedChannelId(guildId: string): string | null {
    const conn = this.shoukaku.connections.get(guildId);
    if (!conn || conn.state === Constants.State.DISCONNECTED) {
      return null;
    }
    return conn.channelId;
  }

  isVoiceConnected(guildId: string): boolean {
    const conn = this.shoukaku.connections.get(guildId);
    return Boolean(
      conn &&
        conn.state === Constants.State.CONNECTED &&
        conn.channelId &&
        this.shoukaku.players.has(guildId),
    );
  }

  async joinVoice(guildId: string, shardId: number, channelId: string): Promise<Player> {
    const existingConn = this.shoukaku.connections.get(guildId);
    const existingPlayer = this.shoukaku.players.get(guildId);

    if (
      existingConn &&
      existingPlayer &&
      existingConn.channelId === channelId &&
      existingConn.state === Constants.State.CONNECTED
    ) {
      return existingPlayer;
    }

    if (existingConn || existingPlayer) {
      await this.leaveVoice(guildId).catch(() => undefined);
    }

    return this.shoukaku.joinVoiceChannel({
      guildId,
      channelId,
      shardId,
      deaf: true,
      mute: false,
    });
  }

  async leaveVoice(guildId: string): Promise<void> {
    await this.shoukaku.leaveVoiceChannel(guildId).catch(() => undefined);
  }

  async ensureNodeForTrack(
    player: Player,
    preferredNodeName: string | undefined,
    filterKey: FilterKey,
  ): Promise<boolean> {
    const connected = this.getConnectedNodes();
    if (connected.length === 0) return false;

    if (filterKey !== 'clear' && !nodeSupportsFilter(player.node, filterKey)) {
      const filterCapable = connected.find((n) => nodeSupportsFilter(n, filterKey));
      if (filterCapable && filterCapable.name !== player.node.name) {
        const moved = await player.move(filterCapable.name).catch(() => false);
        if (moved) return true;
      }
    }

    if (
      preferredNodeName &&
      player.node.name !== preferredNodeName &&
      connected.some((n) => n.name === preferredNodeName) &&
      (filterKey === 'clear' || nodeSupportsFilter(this.shoukaku.nodes.get(preferredNodeName)!, filterKey))
    ) {
      await player.move(preferredNodeName).catch(() => false);
    }

    return player.node.state === Constants.State.CONNECTED;
  }

  async applyFilterToPlayer(player: Player, filterKey: FilterKey): Promise<boolean> {
    const spec = FILTER_KEY_TO_LAVALINK[filterKey];
    if (!spec) {
      await player.clearFilters();
      return true;
    }

    if (!nodeSupportsFilter(player.node, filterKey)) {
      const filterCapable = this.getConnectedNodes().find((n) => nodeSupportsFilter(n, filterKey));
      if (!filterCapable) {
        return false;
      }
      const moved = await player.move(filterCapable.name).catch(() => false);
      if (!moved) {
        return false;
      }
    }

    await player.setFilters(spec);
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    for (const timer of this.reconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    for (const guildId of [...this.shoukaku.players.keys()]) {
      void this.shoukaku.leaveVoiceChannel(guildId).catch(() => undefined);
    }
    for (const node of [...this.shoukaku.nodes.values()]) {
      try {
        node.disconnect(1000, 'SANU shutdown');
      } catch {
        // Ignore shutdown close error.
      }
    }
  }
}

export function canAttachShoukakuToClient(client: Client): boolean {
  return Boolean(
    client &&
      typeof client.on === 'function' &&
      typeof client.once === 'function' &&
      'ws' in client &&
      client.ws &&
      typeof client.ws === 'object' &&
      'shards' in client.ws,
  );
}
