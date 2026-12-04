import { EventEmitter } from 'node:events';
import { PGlite } from '@electric-sql/pglite';
import {
  ChannelType,
  Collection,
  GatewayIntentBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { Constants, LoadType, type Node, type Player as ShoukakuPlayer } from 'shoukaku';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureDedicatedMusicChannel } from '../src/commands/music/channelManager.js';
import { ensureMusicChannelAccess } from '../src/commands/music/handlers.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import {
  FILTER_KEY_TO_LAVALINK,
  LavalinkService,
  nodeSupportsFilter,
  parseLavalinkNodesFromEnv,
} from '../src/services/lavalinkService.js';
import {
  AUDIO_FILTERS,
  extractTrackInfo,
  extractTracksInfo,
  setLavalinkTrackResolver,
  type FilterKey,
} from '../src/services/musicSearch.js';
import { GuildMusicPlayer, MusicService, MusicTrack } from '../src/services/musicService.js';
import { BotClient } from '../src/types/bot.js';
import { ensureAdminCommand } from '../src/utils/adminGuard.js';

function createMockLavalinkTrack(overrides?: {
  identifier?: string;
  title?: string;
  author?: string;
  lengthMs?: number;
  uri?: string;
  sourceName?: string;
  encoded?: string;
}) {
  const id = overrides?.identifier ?? 'in1X8KukvGk';
  return {
    encoded: overrides?.encoded ?? `encoded-${id}`,
    info: {
      identifier: id,
      isSeekable: true,
      author: overrides?.author ?? 'Bartika Eam Rai',
      length: overrides?.lengthMs ?? 312_000,
      isStream: false,
      position: 0,
      title: overrides?.title ?? 'Najeek',
      uri: overrides?.uri ?? `https://www.youtube.com/watch?v=${id}`,
      artworkUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      sourceName: overrides?.sourceName ?? 'youtube',
    },
    pluginInfo: {},
  };
}

describe('Lavalink v4 Multi-Node Audio Engine & Fast Paths', () => {
  let pgLite: PGlite;
  let db: BotDatabase;
  let client: BotClient;
  let musicService: MusicService;

  beforeEach(async () => {
    pgLite = new PGlite();
    db = drizzle(pgLite, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);
    client = new BotClient({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    });
    musicService = new MusicService(db, client);
    client.musicService = musicService;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    setLavalinkTrackResolver(null);
    musicService.destroyAllPlayers();
    await pgLite.close();
  });

  it('parses Lavalink node env config cleanly and checks per-node DSP filter capabilities', () => {
    const defaults = parseLavalinkNodesFromEnv({});
    expect(defaults.map((n) => n.name)).toEqual(['millo-v4', 'jirayu-v4']);
    expect(parseLavalinkNodesFromEnv({ DISABLE_LAVALINK: 'true' })).toEqual([]);

    const customSingle = parseLavalinkNodesFromEnv({
      LAVALINK_HOST: 'lava.custom.dev',
      LAVALINK_PORT: '8443',
      LAVALINK_PASSWORD: 'secret',
      LAVALINK_SECURE: 'true',
    });
    expect(customSingle[0]).toEqual({
      name: 'custom-primary',
      url: 'lava.custom.dev:8443',
      auth: 'secret',
      secure: true,
    });
    expect(customSingle).toHaveLength(3);

    const jsonNodes = parseLavalinkNodesFromEnv({
      LAVALINK_NODES: JSON.stringify([{ name: 'edge-1', url: 'edge.local:2333', auth: 'pw', secure: false }]),
    });
    expect(jsonNodes).toEqual([{ name: 'edge-1', url: 'edge.local:2333', auth: 'pw', secure: false }]);

    const milloNode = { info: { filters: ['volume'] } } as unknown as Node;
    const jirayuNode = {
      info: {
        filters: ['volume', 'equalizer', 'karaoke', 'timescale', 'tremolo', 'rotation', 'channelMix', 'lowPass'],
      },
    } as unknown as Node;

    for (const filterKey of Object.keys(AUDIO_FILTERS) as FilterKey[]) {
      expect(FILTER_KEY_TO_LAVALINK).toHaveProperty(filterKey);
      expect(nodeSupportsFilter(jirayuNode, filterKey)).toBe(true);
    }
    expect(nodeSupportsFilter(milloNode, 'clear')).toBe(true);
    expect(nodeSupportsFilter(milloNode, 'nightcore')).toBe(false);
    expect(nodeSupportsFilter(milloNode, 'bassboost')).toBe(false);
  });

  it('resolves tracks, playlists, and searches across Lavalink nodes with automatic failover', async () => {
    const lava = new LavalinkService(client, []);

    const milloResolve = vi.fn().mockImplementation(async (id: string) => {
      if (id.includes('open.spotify.com')) {
        return { loadType: LoadType.EMPTY, data: {} };
      }
      if (id.includes('playlist')) {
        return {
          loadType: LoadType.PLAYLIST,
          data: {
            encoded: '',
            info: { name: 'Nepali Acoustic Mix', selectedTrack: 0 },
            pluginInfo: {},
            tracks: [
              createMockLavalinkTrack({ identifier: 't1', title: 'Najeek' }),
              createMockLavalinkTrack({ identifier: 't2', title: 'Chitthi Bhitra' }),
              createMockLavalinkTrack({ identifier: 't3', title: 'Syndicate' }),
            ],
          },
        };
      }
      return { loadType: LoadType.TRACK, data: createMockLavalinkTrack() };
    });

    const jirayuResolve = vi.fn().mockResolvedValue({
      loadType: LoadType.TRACK,
      data: createMockLavalinkTrack({
        identifier: '4NRXx6U8ABQ',
        title: 'Blinding Lights',
        author: 'The Weeknd',
        sourceName: 'spotify',
        uri: 'https://open.spotify.com/track/4NRXx6U8ABQ',
      }),
    });

    const milloNode = {
      name: 'millo-v4',
      state: Constants.State.CONNECTED,
      penalties: 2,
      info: { filters: ['volume'] },
      rest: { resolve: milloResolve },
    } as unknown as Node;

    const jirayuNode = {
      name: 'jirayu-v4',
      state: Constants.State.CONNECTED,
      penalties: 5,
      info: { filters: ['volume', 'timescale', 'equalizer', 'rotation', 'lowPass'] },
      rest: { resolve: jirayuResolve },
    } as unknown as Node;

    lava.shoukaku.nodes.set('millo-v4', milloNode);
    lava.shoukaku.nodes.set('jirayu-v4', jirayuNode);

    // 1. Direct YouTube watch link resolves via lowest-penalty node (millo-v4)
    const ytRes = await lava.resolveTracks('https://www.youtube.com/watch?v=in1X8KukvGk');
    expect(ytRes.playlistTitle).toBeNull();
    expect(ytRes.tracks).toHaveLength(1);
    expect(ytRes.tracks[0]!.lavalinkNodeName).toBe('millo-v4');
    expect(ytRes.tracks[0]!.lavalinkEncoded).toBe('encoded-in1X8KukvGk');

    // 2. Spotify link returns EMPTY on millo-v4 -> seamlessly fails over to jirayu-v4
    const spRes = await lava.resolveTracks('https://open.spotify.com/track/4NRXx6U8ABQ');
    expect(spRes.tracks).toHaveLength(1);
    expect(spRes.tracks[0]!.title).toBe('Blinding Lights');
    expect(spRes.tracks[0]!.lavalinkNodeName).toBe('jirayu-v4');

    // 3. Playlist respects maxPlaylistItems cap
    const plRes = await lava.resolveTracks('https://www.youtube.com/playlist?list=PLtest', 2);
    expect(plRes.playlistTitle).toBe('Nepali Acoustic Mix');
    expect(plRes.tracks).toHaveLength(2);

    // 4. musicSearch integration respects skipLavalink for FFmpeg fallback
    setLavalinkTrackResolver(async (q, max) => lava.resolveTracks(q, max));
    const viaLava = await extractTracksInfo('https://www.youtube.com/watch?v=in1X8KukvGk');
    expect(viaLava.tracks[0]?.lavalinkEncoded).toBe('encoded-in1X8KukvGk');

    // Empty query short-circuits without hitting yt-dlp or Lavalink
    const bypassed = await extractTrackInfo('', { skipLavalink: true });
    expect(bypassed).toBeNull();
  });

  it('plays, pauses, seeks, applies filters across nodes, advances queue, and handles 4017 fallback via Lavalink', async () => {
    const fakePlayerEmitter = new EventEmitter() as EventEmitter & ShoukakuPlayer;
    const milloNode = {
      name: 'millo-v4',
      state: Constants.State.CONNECTED,
      penalties: 1,
      info: { filters: ['volume'] },
    } as unknown as Node;
    const jirayuNode = {
      name: 'jirayu-v4',
      state: Constants.State.CONNECTED,
      penalties: 3,
      info: { filters: ['volume', 'timescale', 'equalizer', 'rotation', 'lowPass', 'tremolo', 'karaoke', 'channelMix'] },
    } as unknown as Node;

    const nodesMap = new Map<string, Node>([
      ['millo-v4', milloNode],
      ['jirayu-v4', jirayuNode],
    ]);

    fakePlayerEmitter.guildId = 'guild-lava-1';
    fakePlayerEmitter.node = milloNode;
    fakePlayerEmitter.playTrack = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.stopTrack = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.setPaused = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.seekTo = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.setGlobalVolume = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.setFilters = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.clearFilters = vi.fn().mockResolvedValue(undefined);
    fakePlayerEmitter.move = vi.fn().mockImplementation(async (name?: string) => {
      const target = name ? nodesMap.get(name) : jirayuNode;
      if (!target) return false;
      fakePlayerEmitter.node = target;
      return true;
    });

    let activeConnChannel: string | null = null;
    const mockLava = {
      hasReadyNode: () => true,
      getConnectedNodes: (pref?: string) => {
        const list = [milloNode, jirayuNode];
        if (pref === 'jirayu-v4') return [jirayuNode, milloNode];
        return list;
      },
      isVoiceConnected: (gid: string) => gid === 'guild-lava-1' && Boolean(activeConnChannel),
      getConnectedChannelId: () => activeConnChannel,
      getPlayer: (gid: string) => (gid === 'guild-lava-1' && activeConnChannel ? fakePlayerEmitter : undefined),
      joinVoice: vi.fn().mockImplementation(async (_gid: string, _sid: number, cid: string) => {
        activeConnChannel = cid;
        return fakePlayerEmitter;
      }),
      leaveVoice: vi.fn().mockImplementation(async () => {
        activeConnChannel = null;
      }),
      ensureNodeForTrack: vi.fn().mockResolvedValue(true),
      applyFilterToPlayer: vi.fn().mockImplementation(async (lp: ShoukakuPlayer, key: FilterKey) => {
        if (key === 'clear') {
          await lp.clearFilters();
          return true;
        }
        if (!nodeSupportsFilter(lp.node, key)) {
          await lp.move('jirayu-v4');
        }
        await lp.setFilters(FILTER_KEY_TO_LAVALINK[key]!);
        return true;
      }),
      resolveTracks: vi.fn().mockResolvedValue({
        playlistTitle: null,
        tracks: [
          {
            title: 'Backup Track',
            webpageUrl: 'https://www.youtube.com/watch?v=backup1',
            streamUrl: 'https://www.youtube.com/watch?v=backup1',
            duration: 180,
            thumbnail: null,
            author: 'Artist',
            httpHeaders: null,
            source: 'lavalink:youtube',
            lavalinkEncoded: 'encoded-backup1',
            lavalinkNodeName: 'jirayu-v4',
          },
        ],
      }),
    } as unknown as LavalinkService;

    const onTrackStart = vi.fn();
    const player = new GuildMusicPlayer(
      'guild-lava-1',
      () => ({ onTrackStart }),
      async () => undefined,
      () => mockLava,
    );

    const mockVoiceChannel = {
      id: 'vc-1',
      guild: { id: 'guild-lava-1', shardId: 0 },
    } as unknown as import('discord.js').VoiceBasedChannel;

    await player.connectToVoice(mockVoiceChannel);
    expect(mockLava.joinVoice).toHaveBeenCalledWith('guild-lava-1', 0, 'vc-1');
    expect(player.isConnected).toBe(true);

    const track1 = new MusicTrack({
      title: 'Najeek',
      url: 'https://www.youtube.com/watch?v=in1X8KukvGk',
      streamUrl: 'https://www.youtube.com/watch?v=in1X8KukvGk',
      duration: 312,
      thumbnail: null,
      author: 'Bartika Eam Rai',
      requesterId: 'u1',
      requesterTag: 'sanu',
      httpHeaders: null,
      lavalinkEncoded: 'encoded-in1X8KukvGk',
      lavalinkNodeName: 'millo-v4',
    });
    const track2 = new MusicTrack({
      title: 'Song Two',
      url: 'https://www.youtube.com/watch?v=song2',
      streamUrl: 'https://www.youtube.com/watch?v=song2',
      duration: 210,
      thumbnail: null,
      author: 'Artist 2',
      requesterId: 'u1',
      requesterTag: 'sanu',
      httpHeaders: null,
      lavalinkEncoded: 'encoded-song2',
      lavalinkNodeName: 'millo-v4',
    });

    const playRes = await player.addAndPlay([track1, track2]);
    expect(playRes.startedNow?.title).toBe('Najeek');
    expect(fakePlayerEmitter.playTrack).toHaveBeenCalledWith({
      track: { encoded: 'encoded-in1X8KukvGk' },
      position: 0,
      volume: 85,
    });
    expect(onTrackStart).toHaveBeenCalledTimes(1);

    // Pause / Resume / Seek / Volume / Cross-node Filter Move
    expect(await player.pause()).toBe(true);
    expect(player.isPaused).toBe(true);
    expect(await player.resume()).toBe(true);
    expect(player.isPlaying).toBe(true);
    expect(await player.seek(45)).toBe(true);
    expect(fakePlayerEmitter.seekTo).toHaveBeenCalledWith(45_000);
    expect(player.setVolume(120)).toBe(120);
    expect(fakePlayerEmitter.setGlobalVolume).toHaveBeenCalledWith(120);

    // Applying nightcore moves millo-v4 player to filter-capable jirayu-v4 without restarting
    expect(await player.applyFilter('nightcore')).toBe(true);
    expect(fakePlayerEmitter.node.name).toBe('jirayu-v4');
    expect(fakePlayerEmitter.setFilters).toHaveBeenCalledWith(FILTER_KEY_TO_LAVALINK.nightcore);

    // Queue progression ignores 'replaced'/'stopped' and advances on 'finished'
    fakePlayerEmitter.emit('end', { op: 'event', type: 'TrackEndEvent', guildId: 'guild-lava-1', track: createMockLavalinkTrack(), reason: 'replaced' });
    await new Promise((r) => setTimeout(r, 20));
    expect(player.current?.title).toBe('Najeek');

    fakePlayerEmitter.emit('end', { op: 'event', type: 'TrackEndEvent', guildId: 'guild-lava-1', track: createMockLavalinkTrack(), reason: 'finished' });
    await new Promise((r) => setTimeout(r, 30));
    expect(player.current?.title).toBe('Song Two');

    // DAVE 4017 triggers automatic fallback out of Lavalink cleanly
    fakePlayerEmitter.emit('closed', {
      op: 'event',
      type: 'WebSocketClosedEvent',
      guildId: 'guild-lava-1',
      code: 4017,
      byRemote: true,
      reason: 'DAVE required',
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(mockLava.leaveVoice).toHaveBeenCalled();

    player.disconnect();
  });

  it('uses cached channels and skips Neon DB queries for administrators before deferring', async () => {
    const guildId = 'fast-guild-1';
    client.guildConfigService = new GuildConfigService(db);
    await client.guildConfigService.setChannelSlot(guildId, 'music_text', 'ch-music');

    const getConfigSpy = vi.spyOn(client.guildConfigService, 'getConfig');
    const cachedChannels = new Map([
      ['ch-music', { id: 'ch-music', name: '🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ', type: ChannelType.GuildText, isTextBased: () => true }],
    ]);
    const fetchChannelsMock = vi.fn();

    const mockGuild = {
      id: guildId,
      name: 'INDRA FAST',
      ownerId: 'owner-1',
      channels: {
        cache: cachedChannels,
        fetch: fetchChannelsMock,
      },
    } as unknown as Guild;

    // 1. ensureDedicatedMusicChannel reads cache first -> zero Discord REST calls!
    const ensured = await ensureDedicatedMusicChannel(mockGuild, client);
    expect(ensured).toEqual({ ok: true, channelId: 'ch-music', autoCreated: false });
    expect(fetchChannelsMock).not.toHaveBeenCalled();

    // 2. ensureMusicChannelAccess hits cached player.textChannelId with ZERO DB or REST calls!
    const player = await musicService.getOrCreatePlayer(guildId);
    player.textChannelId = 'ch-music';
    getConfigSpy.mockClear();

    const allowed = await ensureMusicChannelAccess(
      { guild: mockGuild, channelId: 'ch-music' } as unknown as ChatInputCommandInteraction,
      client,
      player,
    );
    expect(allowed).toBe(true);
    expect(getConfigSpy).not.toHaveBeenCalled();
    expect(fetchChannelsMock).not.toHaveBeenCalled();

    // 3. ensureAdminCommand fast-path skips Neon DB getConfig for Administrators!
    const adminCtx = await ensureAdminCommand(
      {
        inGuild: () => true,
        deferred: false,
        replied: false,
        guild: mockGuild,
        user: { id: 'admin-user' },
        member: { roles: [] },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        deferReply: vi.fn().mockResolvedValue(undefined),
      } as unknown as ChatInputCommandInteraction,
      client,
      { requireDb: true, deferEphemeral: true },
    );
    expect(adminCtx?.guild.id).toBe(guildId);
    expect(getConfigSpy).not.toHaveBeenCalled();
  });
});
