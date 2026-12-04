import { createCanvas } from '@napi-rs/canvas';
import { PGlite } from '@electric-sql/pglite';
import {
  ChannelType,
  GatewayIntentBits,
  PermissionsBitField,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type VoiceState,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureDedicatedMusicChannel } from '../src/commands/music/channelManager.js';
import {
  autoplayCommand,
  filterCommand,
  loopCommand,
  musicCommands,
  musicThemeCommand,
  queueCommand,
  twentyFourSevenCommand,
  volumeCommand,
} from '../src/commands/music/commands.js';
import {
  ensureMusicChannelAccess,
  handleMusicButton,
  parseSeekSeconds,
} from '../src/commands/music/handlers.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import { voiceStateUpdateEvent } from '../src/events/voiceStateUpdate.js';
import {
  AUDIO_FILTERS,
  buildPlayAutocompleteChoices,
  fetchLyrics,
  formatDurationMs,
  formatDurationSeconds,
  isNonSongText,
  parseYtmSongsPayload,
  rankAndMergeSongs,
  resolveRandomQuery,
} from '../src/services/musicSearch.js';
import {
  buildFfmpegArgs,
  GuildMusicPlayer,
  MusicService,
  MusicTrack,
} from '../src/services/musicService.js';
import { BotClient } from '../src/types/bot.js';
import { INDRA_COLORS } from '../src/utils/cardBuilder.js';
import {
  clearRenderedCardCache,
  renderNowPlayingGraphic,
} from '../src/utils/musicCardRenderer.js';
import {
  buildLyricsCard,
  buildNowPlayingCard,
  buildQueueCard,
  buildRenderedNowPlayingPayload,
  buildSearchPreviewCard,
  type SearchPreviewSession,
} from '../src/utils/musicCards.js';

describe('Phase 5: Music Engine, Search, Cards, Persistence & Commands', () => {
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
    vi.useRealTimers();
    clearRenderedCardCache();
    musicService.destroyAllPlayers();
    await pgLite.close();
  });

  it('registers all 26 music & theme commands', () => {
    expect(musicCommands.map((c) => c.data.name)).toEqual([
      'play',
      'random',
      'search',
      'preview',
      'join',
      'unmute',
      'pause',
      'resume',
      'skip',
      'previous',
      'stop',
      'leave',
      'queue',
      'nowplaying',
      'filter',
      'seek',
      'jump',
      'remove',
      'clearqueue',
      'volume',
      'loop',
      'shuffle',
      '247',
      'autoplay',
      'lyrics',
      'music-theme',
    ]);
  });

  it('formats durations, fixes 0:00 elapsed on timed tracks, parses seek timestamps, and filters non-song results', () => {
    expect(formatDurationSeconds(0)).toBe('Live Stream 🔴');
    expect(formatDurationSeconds(0, { allowZero: true })).toBe('0:00');
    expect(formatDurationSeconds(185)).toBe('3:05');
    expect(formatDurationSeconds(3665)).toBe('1:01:05');
    expect(formatDurationMs(213_000)).toBe('3:33');

    expect(parseSeekSeconds('90')).toBe(90);
    expect(parseSeekSeconds('45s')).toBe(45);
    expect(parseSeekSeconds('1:30')).toBe(90);
    expect(parseSeekSeconds('1:02:05')).toBe(3725);
    expect(parseSeekSeconds('1:90')).toBeNull();
    expect(parseSeekSeconds('bad')).toBeNull();

    expect(isNonSongText('Alan Walker Official Interview')).toBe(true);
    expect(isNonSongText('Joe Rogan Podcast #2100')).toBe(true);
    expect(isNonSongText('Blinding Lights')).toBe(false);
    expect(isNonSongText('Bartika Eam Rai')).toBe(false);
  });

  it('parses YouTube Music song payloads, deduplicates, ranks, and resolves random queries', () => {
    const sampleYtmPayload = {
      contents: {
        tabbedSearchResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicShelfRenderer: {
                          contents: [
                            {
                              musicResponsiveListItemRenderer: {
                                playlistItemData: { videoId: '4NRXx6U8ABQ' },
                                flexColumns: [
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: { runs: [{ text: 'Blinding Lights' }] },
                                    },
                                  },
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: {
                                        runs: [
                                          { text: 'Song' },
                                          { text: ' • ' },
                                          { text: 'The Weeknd' },
                                          { text: ' • ' },
                                          { text: '3:22' },
                                        ],
                                      },
                                    },
                                  },
                                ],
                                thumbnail: {
                                  musicThumbnailRenderer: {
                                    thumbnail: {
                                      thumbnails: [
                                        { url: 'https://lh3.googleusercontent.com/abc=w120-h120' },
                                      ],
                                    },
                                  },
                                },
                              },
                            },
                            {
                              musicResponsiveListItemRenderer: {
                                playlistItemData: { videoId: 'channelSpam1' },
                                flexColumns: [
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: { runs: [{ text: 'The Weeknd Podcast Episode' }] },
                                    },
                                  },
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: { runs: [{ text: 'Some Talk Channel' }] },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };

    const parsed = parseYtmSongsPayload(sampleYtmPayload, 10);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.title).toBe('Blinding Lights');
    expect(parsed[0]!.channel).toBe('The Weeknd');
    expect(parsed[0]!.duration).toBe('3:22');
    expect(parsed[0]!.thumbnail).toContain('=w544-h544');

    const dupList = [
      {
        id: 'itunes1',
        title: 'Blinding Lights',
        channel: 'The Weeknd',
        uploader: 'The Weeknd',
        duration: '3:22',
        url: 'https://itunes.apple.com/mock',
        thumbnail: 'https://example.com/art.jpg',
        display: 'Blinding Lights [3:22] • The Weeknd',
        source: 'itunes' as const,
      },
    ];
    const ranked = rankAndMergeSongs('blinding lights', [parsed, dupList], 10);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.url).toBe('https://www.youtube.com/watch?v=4NRXx6U8ABQ');

    const randomPhonk = resolveRandomQuery('random phonk');
    expect(randomPhonk.isRandom).toBe(true);
    expect(randomPhonk.label).toBe('Phonk');
    expect(randomPhonk.query.length).toBeGreaterThan(3);

    const prefixed = resolveRandomQuery('random:Nepali:Sajjan Raj Vaidya Chitthi Bhitra');
    expect(prefixed).toEqual({
      isRandom: true,
      label: 'Nepali',
      query: 'Sajjan Raj Vaidya Chitthi Bhitra',
    });

    const passthrough = resolveRandomQuery('Alan Walker Faded');
    expect(passthrough).toEqual({
      isRandom: false,
      label: '',
      query: 'Alan Walker Faded',
    });
  });

  it('returns curated autocomplete choices on empty input and fetches lyrics via multi-source fallback', async () => {
    const emptyChoices = await buildPlayAutocompleteChoices('');
    expect(emptyChoices.length).toBeGreaterThanOrEqual(10);
    expect(emptyChoices[0]!.value).toBe('random');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('lrclib.net')) {
        return new Response(JSON.stringify({}), { status: 404 });
      }
      if (url.includes('lyrics.ovh')) {
        return new Response(
          JSON.stringify({
            lyrics:
              "I've been tryna call\nI've been on my own for long enough\nMaybe you can show me how to love, maybe",
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    });

    const lyrics = await fetchLyrics('The Weeknd', 'Blinding Lights');
    expect(lyrics).toContain("I've been tryna call");
    expect(fetchMock).toHaveBeenCalled();
  });

  it('tracks MusicTrack progress accurately across elapsed time, seeks, pauses, and live streams', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));

    const track = new MusicTrack({
      title: 'Blinding Lights',
      url: 'https://www.youtube.com/watch?v=4NRXx6U8ABQ',
      streamUrl: 'https://cdn.example.com/audio.webm',
      duration: 200,
      thumbnail: 'https://i.ytimg.com/vi/4NRXx6U8ABQ/hqdefault.jpg',
      author: 'The Weeknd',
      requesterId: '1',
      requesterTag: 'sanu',
      httpHeaders: { 'User-Agent': 'SANU' },
    });

    expect(track.getElapsed()).toBe(0);
    track.startedAt = Date.now();
    expect(track.getProgressBar(10)).toContain('0:00');
    expect(track.getProgressBar(10)).not.toContain('Live Stream');

    track.resetPlaybackTiming(50);
    vi.advanceTimersByTime(10_000);
    expect(track.getElapsed()).toBe(60);

    track.markPaused();
    vi.advanceTimersByTime(25_000);
    expect(track.getElapsed()).toBe(60);

    track.markResumed();
    vi.advanceTimersByTime(20_000);
    expect(track.getElapsed()).toBe(80);

    const bar = track.getProgressBar(10);
    expect(bar).toContain('1:20');
    expect(bar).toContain('3:20');
    expect(bar).toContain('(40%)');

    const liveTrack = new MusicTrack({
      title: 'Lofi Radio',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
      streamUrl: 'https://cdn.example.com/live',
      duration: 0,
      thumbnail: null,
      author: 'Lofi Girl',
      requesterId: '1',
      requesterTag: 'sanu',
      httpHeaders: null,
    });
    expect(liveTrack.getProgressBar()).toContain('LIVE STREAM');
  });

  it('builds valid FFmpeg arguments with reconnect, seek, headers, DSP filters, and PCM output', () => {
    const args = buildFfmpegArgs({
      streamUrl: 'https://cdn.example.com/stream?id=1',
      seekSeconds: 75,
      filterSpec: AUDIO_FILTERS.nightcore.filter,
      httpHeaders: { Referer: 'https://www.youtube.com/' },
    });

    expect(args).toContain('-reconnect');
    expect(args).toContain('-headers');
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '75']);
    expect(args.slice(args.indexOf('-af'), args.indexOf('-af') + 2)).toEqual([
      '-af',
      AUDIO_FILTERS.nightcore.filter,
    ]);
    expect(args.slice(-6)).toEqual(['-ar', '48000', '-ac', '2', '-loglevel', 'error', 'pipe:1'].slice(-6));
  });

  it('manages queue state, clamps volume, cycles loop, and persists guild settings in PostgreSQL', async () => {
    const guildId = '888888888888888888';
    const player = await musicService.getOrCreatePlayer(guildId);

    const makeTrack = (idx: number) =>
      new MusicTrack({
        title: `Track ${idx}`,
        url: `https://youtube.com/watch?v=vid${idx}`,
        streamUrl: `https://cdn.example.com/${idx}`,
        duration: 180,
        thumbnail: null,
        author: `Artist ${idx}`,
        requesterId: '10',
        requesterTag: 'user',
        httpHeaders: null,
      });

    player.queue.push(makeTrack(1), makeTrack(2), makeTrack(3));
    expect(player.queue).toHaveLength(3);

    const removed = player.removeTrack(2);
    expect(removed?.title).toBe('Track 2');
    expect(player.queue.map((t) => t.title)).toEqual(['Track 1', 'Track 3']);

    expect(player.cycleLoop()).toBe('track');
    expect(player.cycleLoop()).toBe('queue');
    expect(player.cycleLoop()).toBe('off');

    expect(player.setVolume(200)).toBe(150);
    expect(player.setVolume(0)).toBe(1);
    expect(player.setVolume(95)).toBe(95);

    expect(player.toggle247(true)).toBe(true);
    expect(player.toggleAutoplay(true)).toBe(true);
    player.currentFilter = 'bassboost';
    player.setCardTheme({
      backgroundUrl: 'https://cdn.example.com/wallpaper.gif',
      accentColor: '#38bdf8',
      animated: false,
      cardStyle: 'native',
    });
    player.setEnforceMusicChannel(false);
    await musicService.saveSettings(guildId, {
      defaultVolume: 95,
      twentyFourSeven: true,
      autoplay: true,
      defaultFilter: 'bassboost',
      cardBackgroundUrl: 'https://cdn.example.com/wallpaper.gif',
      cardAccentColor: '#38bdf8',
      cardAnimated: false,
      cardStyle: 'native',
      enforceMusicChannel: false,
    });

    expect(player.clearQueue()).toBe(2);
    expect(player.queue).toHaveLength(0);

    // Reload settings into a fresh MusicService backed by the same DB
    musicService.destroyAllPlayers();
    const freshService = new MusicService(db, client);
    const reloaded = await freshService.getOrCreatePlayer(guildId);
    expect(reloaded.volumePercent).toBe(95);
    expect(reloaded.is247).toBe(true);
    expect(reloaded.autoplay).toBe(true);
    expect(reloaded.currentFilter).toBe('bassboost');
    expect(reloaded.cardBackgroundUrl).toBe('https://cdn.example.com/wallpaper.gif');
    expect(reloaded.cardAccentColor).toBe('#38bdf8');
    expect(reloaded.cardAnimated).toBe(false);
    expect(reloaded.cardStyle).toBe('native');
    expect(reloaded.enforceMusicChannel).toBe(false);
  });

  it('builds complete Components V2 Now Playing, Search Preview, Queue, and Lyrics cards', async () => {
    const player = new GuildMusicPlayer(
      '777777777777777777',
      () => ({}),
      async () => undefined,
    );
    const track = new MusicTrack({
      title: 'Murder In My Mind',
      url: 'https://www.youtube.com/watch?v=w-sQRS-Mun8',
      streamUrl: 'https://cdn.example.com/audio',
      duration: 144,
      thumbnail: 'https://i.ytimg.com/vi/w-sQRS-Mun8/hqdefault.jpg',
      author: 'Kordhell',
      requesterId: '1',
      requesterTag: 'sanu',
      httpHeaders: null,
    });
    track.resetPlaybackTiming(30);
    player.current = track;
    player.queue.push(track.clone());
    player.history.push(track.clone());

    const npCard = buildNowPlayingCard(player, 'INDRA TEST');
    const serialized = JSON.stringify(npCard);
    expect(serialized).toContain('Murder In My Mind');
    expect(serialized).toContain('music:filter');
    expect(serialized).toContain('music:pause');
    expect(serialized).toContain('music:skip');
    expect(serialized).toContain('music:247');
    expect(serialized).toContain('music:autoplay');
    expect(serialized).toContain(String(0x8b5cf6));

    const queueCard = buildQueueCard(player, 'INDRA TEST', 1);
    expect(JSON.stringify(queueCard)).toContain('Up Next (1 track)');

    const lyricsCard = buildLyricsCard('Murder In My Mind', 'Kordhell', 'Line one\nLine two\nLine three');
    expect(JSON.stringify(lyricsCard)).toContain('Line one');

    const session: SearchPreviewSession = {
      id: 'abc123',
      guildId: '777777777777777777',
      userId: '555',
      query: 'kordhell',
      results: [
        {
          id: 'w-sQRS-Mun8',
          title: 'Murder In My Mind',
          channel: 'Kordhell',
          uploader: 'Kordhell',
          duration: '2:24',
          url: 'https://www.youtube.com/watch?v=w-sQRS-Mun8',
          thumbnail: 'https://i.ytimg.com/vi/w-sQRS-Mun8/hqdefault.jpg',
          display: 'Murder In My Mind [2:24] • Kordhell',
          source: 'ytm',
        },
      ],
      index: 0,
      createdAt: Date.now(),
    };
    const previewCard = buildSearchPreviewCard(session);
    const previewJson = JSON.stringify(previewCard);
    expect(previewJson).toContain('music:searchselect:abc123');
    expect(previewJson).toContain('music:searchplay:abc123');
    expect(previewJson).toContain('Play This Song');
  });

  it('executes slash commands (/volume, /loop, /247, /autoplay, /queue, /filter autocomplete) and enforces VC controls', async () => {
    const guild = { id: '999999999999999999', name: 'INDRA TEST' };
    const voiceMember = { voice: { channel: { id: 'vc-1', name: 'Music' } } };

    // 1. /volume
    const volReply = vi.fn().mockResolvedValue(undefined);
    await volumeCommand.execute(
      {
        guild,
        channelId: 'txt-1',
        user: { id: 'u1', username: 'sanu' },
        member: voiceMember,
        options: { getInteger: () => 110 },
        reply: volReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(JSON.stringify(volReply.mock.calls[0]?.[0])).toContain('110%');

    // 2. /loop
    const loopReply = vi.fn().mockResolvedValue(undefined);
    await loopCommand.execute(
      {
        guild,
        channelId: 'txt-1',
        user: { id: 'u1', username: 'sanu' },
        member: voiceMember,
        options: { getString: () => 'queue' },
        reply: loopReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(JSON.stringify(loopReply.mock.calls[0]?.[0])).toContain('QUEUE');

    // 3. /247 & /autoplay
    const tfsReply = vi.fn().mockResolvedValue(undefined);
    await twentyFourSevenCommand.execute(
      {
        guild,
        channelId: 'txt-1',
        user: { id: 'u1', username: 'sanu' },
        member: voiceMember,
        options: { getBoolean: () => true },
        reply: tfsReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(JSON.stringify(tfsReply.mock.calls[0]?.[0])).toContain('ENABLED');

    const apReply = vi.fn().mockResolvedValue(undefined);
    await autoplayCommand.execute(
      {
        guild,
        channelId: 'txt-1',
        user: { id: 'u1', username: 'sanu' },
        member: voiceMember,
        options: { getBoolean: () => true },
        reply: apReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(JSON.stringify(apReply.mock.calls[0]?.[0])).toContain('ENABLED');

    // 4. /queue
    const qReply = vi.fn().mockResolvedValue(undefined);
    await queueCommand.execute(
      {
        guild,
        channelId: 'txt-1',
        user: { id: 'u1', username: 'sanu' },
        member: voiceMember,
        options: { getInteger: () => 1 },
        reply: qReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(JSON.stringify(qReply.mock.calls[0]?.[0])).toContain('MUSIC QUEUE');

    // 5. /filter autocomplete
    const respond = vi.fn().mockResolvedValue(undefined);
    await filterCommand.autocomplete!(
      {
        options: { getFocused: () => ({ name: 'preset', value: 'night' }) },
        respond,
      } as unknown as AutocompleteInteraction,
      client,
    );
    expect(respond).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ value: 'nightcore' })]),
    );

    // 6. Button outside VC is blocked cleanly
    const btnReply = vi.fn().mockResolvedValue(undefined);
    await handleMusicButton(
      {
        customId: 'music:pause',
        guild,
        user: { id: 'u2', username: 'stranger' },
        member: { voice: { channel: null } },
        reply: btnReply,
      } as unknown as ButtonInteraction,
      client,
    );
    expect(JSON.stringify(btnReply.mock.calls[0]?.[0])).toContain('VOICE CHECK FAILED');
  });

  it('starts and cancels empty-VC auto-disconnect timer on voiceStateUpdate events', async () => {
    const guildId = '777111222333444555';
    const player = await musicService.getOrCreatePlayer(guildId);
    player.voiceChannelId = 'vc-99';
    const startSpy = vi.spyOn(player, 'startEmptyChannelTimer');
    const cancelSpy = vi.spyOn(player, 'cancelEmptyChannelTimer');

    const emptyChannel = {
      id: 'vc-99',
      isVoiceBased: () => true,
      members: new Map([['bot', { user: { bot: true } }]]),
    };
    (emptyChannel.members as unknown as { filter: Function }).filter = (fn: Function) => {
      const filtered = [...emptyChannel.members.values()].filter((m) => fn(m));
      return { size: filtered.length };
    };

    const populatedChannel = {
      id: 'vc-99',
      isVoiceBased: () => true,
      members: new Map([
        ['bot', { user: { bot: true } }],
        ['user1', { user: { bot: false } }],
      ]),
    };
    (populatedChannel.members as unknown as { filter: Function }).filter = (fn: Function) => {
      const filtered = [...populatedChannel.members.values()].filter((m) => fn(m));
      return { size: filtered.length };
    };

    const makeState = (channelObj: unknown) =>
      ({
        id: 'user1',
        channelId: 'vc-99',
        guild: {
          id: guildId,
          channels: { cache: new Map([['vc-99', channelObj]]) },
        },
      }) as unknown as VoiceState;

    await voiceStateUpdateEvent.execute(client, makeState(emptyChannel), makeState(emptyChannel));
    expect(startSpy).toHaveBeenCalledTimes(1);

    await voiceStateUpdateEvent.execute(
      client,
      makeState(populatedChannel),
      makeState(populatedChannel),
    );
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('renders spinning-vinyl GIF and static PNG cards with custom wallpaper & glow cleanly', async () => {
    const sampleCanvas = createCanvas(64, 64);
    const sampleCtx = sampleCanvas.getContext('2d');
    sampleCtx.fillStyle = '#e11d48';
    sampleCtx.fillRect(0, 0, 64, 64);
    const dataUrl = sampleCanvas.toDataURL('image/png');

    const gifAsset = await renderNowPlayingGraphic({
      title: 'Kaalpanik / Maayajastai',
      author: 'Bartika Eam Rai',
      requesterTag: 'tej_horw',
      elapsedSeconds: 0,
      durationSeconds: 273,
      thumbnailUrl: dataUrl,
      isPaused: false,
      volumePercent: 85,
      filterKey: 'clear',
      loopMode: 'off',
      autoplay: false,
      is247: false,
      backgroundUrl: dataUrl,
      accentColor: 'auto',
      animated: true,
    });
    expect(gifAsset.filename).toBe('nowplaying.gif');
    expect(gifAsset.attachmentUrl).toBe('attachment://nowplaying.gif');
    expect(gifAsset.buffer.subarray(0, 6).toString('ascii')).toBe('GIF89a');

    const pngAsset = await renderNowPlayingGraphic({
      title: 'Kaalpanik / Maayajastai',
      author: 'Bartika Eam Rai',
      requesterTag: 'tej_horw',
      elapsedSeconds: 45,
      durationSeconds: 273,
      thumbnailUrl: dataUrl,
      isPaused: true,
      volumePercent: 85,
      filterKey: 'nightcore',
      loopMode: 'queue',
      autoplay: true,
      is247: true,
      backgroundUrl: dataUrl,
      accentColor: '#8b5cf6',
      animated: true,
    });
    expect(pngAsset.filename).toBe('nowplaying.png');
    expect(pngAsset.buffer.subarray(1, 4).toString('ascii')).toBe('PNG');

    const player = await musicService.getOrCreatePlayer('654321654321654321');
    expect(player.cardStyle).toBe('native');
    expect(player.cardAnimated).toBe(false);

    player.current = new MusicTrack({
      title: 'Kaalpanik',
      url: 'https://youtube.com/watch?v=test',
      streamUrl: 'https://cdn.example.com/a',
      duration: 273,
      thumbnail: dataUrl,
      author: 'Bartika',
      requesterId: '1',
      requesterTag: 'sanu',
      httpHeaders: null,
    });
    player.current.resetPlaybackTiming(0);

    // Default native mode with saved custom GIF URL does NOT auto-generate GIFs (zero CPU pressure)
    player.cardBackgroundUrl = 'https://cdn.example.com/custom-loop.gif';
    const nativePayload = await buildRenderedNowPlayingPayload(player, 'INDRA TEST', {
      replaceAttachments: true,
    });
    expect(nativePayload.files ?? []).toHaveLength(0);
    expect(JSON.stringify(nativePayload)).toContain('https://cdn.example.com/custom-loop.gif');
    expect(JSON.stringify(nativePayload)).toContain('Kaalpanik');

    // Explicit opt-in canvas_gif mode still renders spinning-vinyl GIF cleanly
    player.cardStyle = 'canvas_gif';
    const renderedPayload = await buildRenderedNowPlayingPayload(player, 'INDRA TEST', {
      replaceAttachments: true,
    });
    expect(renderedPayload.files).toHaveLength(1);
    expect(renderedPayload.files![0]!.name).toBe('nowplaying.gif');
    expect(JSON.stringify(renderedPayload)).toContain('attachment://nowplaying.gif');
  });

  it('auto-creates #🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ directly below #PUBLIC-CHAT and enforces command channel lock', async () => {
    const guildId = '555666777888999000';
    client.guildConfigService = new GuildConfigService(db);
    await client.guildConfigService.setChannelSlot(guildId, 'music_text', 'pub-chat-1');

    const createdChannelObj = {
      id: 'music-cmd-1',
      name: '🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      setPosition: vi.fn().mockResolvedValue(undefined),
      send: vi.fn().mockResolvedValue({ id: 'welcome-msg' }),
    };

    const publicChatObj = {
      id: 'pub-chat-1',
      name: '🗣️ᴘᴜʙʟɪᴄ-ᴄʜᴀᴛ',
      type: ChannelType.GuildText,
      parentId: 'cat-community',
      position: 3,
      isTextBased: () => true,
      permissionOverwrites: { cache: new Map() },
    };

    const allMap = new Map<string, unknown>([['pub-chat-1', publicChatObj]]);
    const channelsCreateMock = vi.fn().mockImplementation(async (opts) => {
      allMap.set(createdChannelObj.id, createdChannelObj);
      expect(opts.parent).toBe('cat-community');
      return createdChannelObj;
    });

    const mockGuild = {
      id: guildId,
      name: 'INDRA TEST',
      roles: { everyone: { id: guildId } },
      members: {
        me: {
          id: 'bot-1',
          permissions: new PermissionsBitField([PermissionsBitField.Flags.ManageChannels]),
        },
      },
      channels: {
        cache: allMap,
        fetch: vi.fn().mockImplementation(async (id?: string) =>
          id ? allMap.get(id) ?? null : allMap,
        ),
        create: channelsCreateMock,
      },
    } as unknown as Guild;

    const ensured = await ensureDedicatedMusicChannel(mockGuild, client);
    expect(ensured.ok).toBe(true);
    expect(ensured.autoCreated).toBe(true);
    expect(ensured.channelId).toBe('music-cmd-1');
    expect(createdChannelObj.setPosition).toHaveBeenCalledWith(4);
    expect(createdChannelObj.send).toHaveBeenCalledTimes(1);

    const updatedConfig = await client.guildConfigService.getConfig(guildId);
    expect(updatedConfig?.musicTextChannelId).toBe('music-cmd-1');

    // Enforce channel lock when running /play inside #PUBLIC-CHAT
    const player = await musicService.getOrCreatePlayer(guildId);
    const wrongChannelReply = vi.fn().mockResolvedValue(undefined);
    const blocked = await ensureMusicChannelAccess(
      {
        guild: mockGuild,
        channelId: 'pub-chat-1',
        reply: wrongChannelReply,
      } as unknown as ChatInputCommandInteraction,
      client,
      player,
    );
    expect(blocked).toBe(false);
    expect(JSON.stringify(wrongChannelReply.mock.calls[0]?.[0])).toContain('USE MUSIC CHANNEL');

    // Allowed when running inside dedicated #🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ
    const allowedReply = vi.fn().mockResolvedValue(undefined);
    const okInMusic = await ensureMusicChannelAccess(
      {
        guild: mockGuild,
        channelId: 'music-cmd-1',
        reply: allowedReply,
      } as unknown as ChatInputCommandInteraction,
      client,
      player,
    );
    expect(okInMusic).toBe(true);
    expect(allowedReply).not.toHaveBeenCalled();

    // Admin /music-theme background URL persistence + preview
    const themeReply = vi.fn().mockResolvedValue(undefined);
    await musicThemeCommand.execute(
      {
        inGuild: () => true,
        guildId,
        guild: mockGuild,
        user: { id: 'admin-1', username: 'Owner', tag: 'Owner#0' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        options: {
          getSubcommand: () => 'color',
          getString: () => '#ef4444',
        },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: themeReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(player.cardAccentColor).toBe('#ef4444');
    expect(JSON.stringify(themeReply.mock.calls[0]?.[0])).toContain(String(0xef4444));
    expect(themeReply.mock.calls[0]?.[0]?.files ?? []).toHaveLength(0);
  });
});
