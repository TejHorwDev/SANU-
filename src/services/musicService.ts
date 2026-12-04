import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { PassThrough, type Readable } from 'node:stream';
import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  type AudioPlayer,
  type AudioResource,
  type VoiceConnection,
} from '@discordjs/voice';
import { eq } from 'drizzle-orm';
import type { Client, VoiceBasedChannel } from 'discord.js';
import type { BotDatabase } from '../db/client.js';
import { musicSettings } from '../db/schema.js';
import { logger } from '../utils/logger.js';
import {
  AUDIO_FILTERS,
  extractTrackInfo,
  formatDurationSeconds,
  resolveDeferredStream,
  searchYouTubeSongs,
  type ExtractedTrackInfo,
  type FilterKey,
} from './musicSearch.js';

export type LoopMode = 'off' | 'track' | 'queue';
export type MusicCardStyle = 'native' | 'canvas_png' | 'canvas_gif';

export function normalizeMusicCardStyle(raw: string | null | undefined): MusicCardStyle {
  if (raw === 'canvas_png' || raw === 'static') return 'canvas_png';
  if (raw === 'canvas_gif' || raw === 'gif') return 'canvas_gif';
  return 'native';
}

export const IDLE_DISCONNECT_MS = 300_000;
export const EMPTY_CHANNEL_DISCONNECT_MS = 120_000;
export const MAX_HISTORY_SIZE = 30;
export const MIN_VOLUME_PERCENT = 1;
export const MAX_VOLUME_PERCENT = 150;
export const DEFAULT_VOLUME_PERCENT = 85;

export class MusicTrack {
  title: string;
  url: string;
  streamUrl: string;
  duration: number;
  thumbnail: string | null;
  author: string;
  requesterId: string;
  requesterTag: string;
  httpHeaders: Record<string, string> | null;
  source: string;

  startedAt: number | null = null;
  pausedAt: number | null = null;
  pausedTotalMs = 0;
  seekOffsetSeconds = 0;

  constructor(params: {
    title: string;
    url: string;
    streamUrl: string;
    duration: number;
    thumbnail: string | null;
    author: string;
    requesterId: string;
    requesterTag: string;
    httpHeaders: Record<string, string> | null;
    source?: string;
  }) {
    this.title = params.title || 'Unknown Track';
    this.url = params.url;
    this.streamUrl = params.streamUrl;
    this.duration = Math.max(0, Math.floor(params.duration || 0));
    this.thumbnail = params.thumbnail ?? null;
    this.author = params.author || 'Unknown Artist';
    this.requesterId = params.requesterId;
    this.requesterTag = params.requesterTag;
    this.httpHeaders = params.httpHeaders ?? null;
    this.source = params.source || 'ytdlp';
  }

  static fromExtracted(
    info: ExtractedTrackInfo,
    requester: { id: string; tag: string },
  ): MusicTrack {
    return new MusicTrack({
      title: info.title,
      url: info.webpageUrl,
      streamUrl: info.streamUrl,
      duration: info.duration,
      thumbnail: info.thumbnail,
      author: info.author,
      requesterId: requester.id,
      requesterTag: requester.tag,
      httpHeaders: info.httpHeaders,
      source: info.source,
    });
  }

  clone(): MusicTrack {
    return new MusicTrack({
      title: this.title,
      url: this.url,
      streamUrl: this.streamUrl,
      duration: this.duration,
      thumbnail: this.thumbnail,
      author: this.author,
      requesterId: this.requesterId,
      requesterTag: this.requesterTag,
      httpHeaders: this.httpHeaders ? { ...this.httpHeaders } : null,
      source: this.source,
    });
  }

  resetPlaybackTiming(seekSeconds = 0): void {
    this.startedAt = Date.now();
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.seekOffsetSeconds = Math.max(0, Math.floor(seekSeconds));
  }

  markPaused(): void {
    if (this.startedAt !== null && this.pausedAt === null) {
      this.pausedAt = Date.now();
    }
  }

  markResumed(): void {
    if (this.pausedAt !== null) {
      this.pausedTotalMs += Date.now() - this.pausedAt;
      this.pausedAt = null;
    }
  }

  getElapsed(): number {
    if (this.startedAt === null) {
      return 0;
    }
    const end = this.pausedAt ?? Date.now();
    const activeMs = Math.max(0, end - this.startedAt - this.pausedTotalMs);
    const total = this.seekOffsetSeconds + Math.floor(activeMs / 1000);
    if (this.duration > 0) {
      return Math.min(total, this.duration);
    }
    return total;
  }

  getFormattedDuration(): string {
    return formatDurationSeconds(this.duration);
  }

  getProgressBar(length = 14): string {
    if (this.duration <= 0) {
      return '🔴 **LIVE STREAM**';
    }
    const elapsed = this.getElapsed();
    const ratio = Math.min(1, Math.max(0, elapsed / this.duration));
    const filled = Math.min(length - 1, Math.floor(ratio * length));
    const bar = '▬'.repeat(filled) + '🔘' + '▬'.repeat(Math.max(0, length - filled - 1));
    const pct = Math.round(ratio * 100);
    return `▶ ${formatDurationSeconds(elapsed, { allowZero: true })} ${bar} ${this.getFormattedDuration()} (${pct}%)`;
  }
}

export interface MusicUiHooks {
  onTrackStart?: (player: GuildMusicPlayer, track: MusicTrack, isRestart: boolean) => Promise<void> | void;
  onQueueEnd?: (player: GuildMusicPlayer) => Promise<void> | void;
  onAutoDisconnect?: (player: GuildMusicPlayer, reason: 'idle' | 'empty') => Promise<void> | void;
  onTrackError?: (player: GuildMusicPlayer, track: MusicTrack, message: string) => Promise<void> | void;
}

export interface MusicSettingsPatch {
  defaultVolume?: number;
  twentyFourSeven?: boolean;
  autoplay?: boolean;
  defaultFilter?: FilterKey;
  voiceChannelId?: string | null;
  textChannelId?: string | null;
  cardBackgroundUrl?: string | null;
  cardAccentColor?: string;
  cardAnimated?: boolean;
  cardStyle?: MusicCardStyle;
  enforceMusicChannel?: boolean;
}

export function buildFfmpegArgs(params: {
  streamUrl: string;
  seekSeconds: number;
  filterSpec: string;
  httpHeaders: Record<string, string> | null;
}): string[] {
  const args: string[] = [];

  if (params.streamUrl.startsWith('http://') || params.streamUrl.startsWith('https://')) {
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    const headers: Record<string, string> = { ...(params.httpHeaders ?? {}) };
    if (!headers['User-Agent'] && !headers['user-agent']) {
      headers['User-Agent'] =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
    }
    const headerLines = Object.entries(headers)
      .filter(([, value]) => typeof value === 'string' && value.length > 0)
      .map(([key, value]) => `${key}: ${value}\r\n`)
      .join('');
    if (headerLines) {
      args.push('-headers', headerLines);
    }
  }

  if (params.seekSeconds > 0) {
    args.push('-ss', String(Math.floor(params.seekSeconds)));
  }

  args.push('-i', params.streamUrl, '-vn', '-sn', '-dn');

  if (params.filterSpec) {
    args.push('-af', params.filterSpec);
  }

  args.push('-f', 's16le', '-ar', '48000', '-ac', '2', '-loglevel', 'error', 'pipe:1');
  return args;
}

export function isValidFilterKey(value: string): value is FilterKey {
  return Object.prototype.hasOwnProperty.call(AUDIO_FILTERS, value);
}

export class GuildMusicPlayer {
  readonly guildId: string;
  readonly queue: MusicTrack[] = [];
  readonly history: MusicTrack[] = [];

  current: MusicTrack | null = null;
  volumePercent = DEFAULT_VOLUME_PERCENT;
  loopMode: LoopMode = 'off';
  currentFilter: FilterKey = 'clear';
  is247 = false;
  autoplay = false;
  textChannelId: string | null = null;
  voiceChannelId: string | null = null;
  nowPlayingMessageId: string | null = null;
  cardBackgroundUrl: string | null = null;
  cardAccentColor = '#8b5cf6';
  cardAnimated = false;
  cardStyle: MusicCardStyle = 'native';
  enforceMusicChannel = true;

  private readonly audioPlayer: AudioPlayer;
  private voiceConnection: VoiceConnection | null = null;
  private activeProcess: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private activeBridge: PassThrough | null = null;
  private activeResource: AudioResource<{ track: MusicTrack; generation: number }> | null = null;

  private playGeneration = 0;
  private streamRetriedForTrack = false;
  private lastProcessFailed = false;
  private forceAdvanceOnce = false;
  private destroyed = false;

  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyChannelTimer: ReturnType<typeof setTimeout> | null = null;
  private lockPromise: Promise<unknown> = Promise.resolve();

  private readonly getHooks: () => MusicUiHooks;
  private readonly persistSettings: (patch: MusicSettingsPatch) => Promise<void>;

  constructor(
    guildId: string,
    getHooks: () => MusicUiHooks,
    persistSettings: (patch: MusicSettingsPatch) => Promise<void>,
  ) {
    this.guildId = guildId;
    this.getHooks = getHooks;
    this.persistSettings = persistSettings;

    this.audioPlayer = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
      },
    });

    this.audioPlayer.on(AudioPlayerStatus.Idle, (oldState) => {
      if (this.destroyed) return;
      const oldResource =
        'resource' in oldState ? (oldState.resource as AudioResource<{ track: MusicTrack; generation: number }> | undefined) : undefined;
      const endedGen = oldResource?.metadata?.generation;
      if (endedGen !== undefined && endedGen !== this.playGeneration) {
        return;
      }
      if (!this.current) {
        return;
      }
      void this.handlePlaybackEnded(this.playGeneration);
    });

    this.audioPlayer.on('error', (error) => {
      const resource = error.resource as AudioResource<{ track: MusicTrack; generation: number }> | undefined;
      const errGen = resource?.metadata?.generation;
      logger.warn('MusicPlayer', `AudioPlayer error in guild ${this.guildId}: ${error.message}`);
      if (this.destroyed) return;
      if (errGen !== undefined && errGen !== this.playGeneration) {
        return;
      }
      if (this.current) {
        void this.handlePlaybackEnded(this.playGeneration, true);
      }
    });
  }

  get volumeRatio(): number {
    return Math.min(MAX_VOLUME_PERCENT, Math.max(MIN_VOLUME_PERCENT, this.volumePercent)) / 100;
  }

  get isPlaying(): boolean {
    return this.current !== null && this.audioPlayer.state.status === AudioPlayerStatus.Playing;
  }

  get isPaused(): boolean {
    return (
      this.current !== null &&
      (this.audioPlayer.state.status === AudioPlayerStatus.Paused ||
        this.audioPlayer.state.status === AudioPlayerStatus.AutoPaused ||
        this.current.pausedAt !== null)
    );
  }

  get isConnected(): boolean {
    return (
      this.voiceConnection !== null &&
      this.voiceConnection.state.status !== VoiceConnectionStatus.Destroyed &&
      this.voiceConnection.state.status !== VoiceConnectionStatus.Disconnected
    );
  }

  get activeVoiceChannelId(): string | null {
    return this.voiceConnection?.joinConfig.channelId ?? this.voiceChannelId;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockPromise.then(fn, fn);
    this.lockPromise = next.catch(() => undefined);
    return next;
  }

  private killActiveProcess(): void {
    const bridge = this.activeBridge;
    const proc = this.activeProcess;
    this.activeBridge = null;
    this.activeProcess = null;
    this.activeResource = null;

    if (proc && bridge) {
      try {
        proc.stdout.unpipe(bridge);
      } catch {
        // Ignore unpipe failure.
      }
    }
    if (bridge) {
      try {
        if (!bridge.writableEnded) {
          bridge.end();
        }
      } catch {
        // Ignore already closed bridge.
      }
    }
    if (!proc) return;
    try {
      proc.stdout.removeAllListeners('error');
      proc.stdout.removeAllListeners('end');
      proc.stdout.removeAllListeners('close');
      proc.stderr.removeAllListeners('data');
      proc.stderr.removeAllListeners('error');
      proc.removeAllListeners('exit');
      proc.removeAllListeners('error');
      if (!proc.killed) {
        proc.kill('SIGKILL');
      }
    } catch {
      // Ignore already exited child processes.
    }
  }

  private stopPlayerAndProcess(): void {
    this.playGeneration += 1;
    try {
      this.audioPlayer.stop(true);
    } catch {
      // Ignore stop error.
    }
    this.killActiveProcess();
  }

  cancelIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  startIdleTimer(): void {
    this.cancelIdleTimer();
    if (this.destroyed || this.is247 || !this.isConnected) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.destroyed || this.is247 || this.current || this.queue.length > 0) {
        return;
      }
      logger.info('MusicPlayer', `Idle 5m timeout disconnecting guild ${this.guildId}`);
      this.disconnect();
      void Promise.resolve(this.getHooks().onAutoDisconnect?.(this, 'idle')).catch(() => undefined);
    }, IDLE_DISCONNECT_MS);
    this.idleTimer.unref?.();
  }

  cancelEmptyChannelTimer(): void {
    if (this.emptyChannelTimer) {
      clearTimeout(this.emptyChannelTimer);
      this.emptyChannelTimer = null;
    }
  }

  startEmptyChannelTimer(): void {
    if (this.emptyChannelTimer || this.destroyed || this.is247 || !this.isConnected) {
      return;
    }
    this.emptyChannelTimer = setTimeout(() => {
      this.emptyChannelTimer = null;
      if (this.destroyed || this.is247 || !this.isConnected) {
        return;
      }
      logger.info('MusicPlayer', `Empty VC 2m timeout disconnecting guild ${this.guildId}`);
      this.stop(true, false);
      this.disconnect();
      void Promise.resolve(this.getHooks().onAutoDisconnect?.(this, 'empty')).catch(() => undefined);
    }, EMPTY_CHANNEL_DISCONNECT_MS);
    this.emptyChannelTimer.unref?.();
  }

  async connectToVoice(channel: VoiceBasedChannel): Promise<VoiceConnection> {
    this.destroyed = false;
    this.voiceChannelId = channel.id;
    this.cancelIdleTimer();

    const existing = getVoiceConnection(channel.guild.id);
    if (
      existing &&
      existing.joinConfig.channelId === channel.id &&
      existing.state.status === VoiceConnectionStatus.Ready
    ) {
      this.voiceConnection = existing;
      existing.subscribe(this.audioPlayer);
      return existing;
    }

    if (existing && existing.state.status !== VoiceConnectionStatus.Destroyed) {
      if (existing.joinConfig.channelId !== channel.id) {
        existing.destroy();
      }
    }

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });

    this.voiceConnection = connection;
    connection.subscribe(this.audioPlayer);

    connection.on('error', (err) => {
      logger.warn('MusicVoice', `VoiceConnection error in guild ${this.guildId}: ${err.message}`);
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      if (this.destroyed || this.voiceConnection !== connection) return;
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        if (this.voiceConnection === connection) {
          this.stop(false, false);
          this.disconnect();
        }
      }
    });

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    } catch (error) {
      connection.destroy();
      if (this.voiceConnection === connection) {
        this.voiceConnection = null;
      }
      throw new Error(
        `Timed out joining voice channel <#${channel.id}> (${error instanceof Error ? error.message : 'gateway timeout'}).`,
      );
    }

    void this.persistSettings({
      voiceChannelId: channel.id,
      textChannelId: this.textChannelId,
    });

    return connection;
  }

  disconnect(): void {
    this.cancelIdleTimer();
    this.cancelEmptyChannelTimer();
    this.stopPlayerAndProcess();
    this.current = null;
    if (this.voiceConnection) {
      try {
        if (this.voiceConnection.state.status !== VoiceConnectionStatus.Destroyed) {
          this.voiceConnection.destroy();
        }
      } catch {
        // Ignore.
      }
      this.voiceConnection = null;
    } else {
      const orphaned = getVoiceConnection(this.guildId);
      if (orphaned && orphaned.state.status !== VoiceConnectionStatus.Destroyed) {
        orphaned.destroy();
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.queue.length = 0;
    this.history.length = 0;
    this.disconnect();
  }

  async addAndPlay(tracks: MusicTrack[]): Promise<{ startedNow: MusicTrack | null; queuedCount: number }> {
    return this.runSerialized(async () => {
      if (tracks.length === 0) {
        return { startedNow: null, queuedCount: 0 };
      }
      this.cancelIdleTimer();
      for (const track of tracks) {
        this.queue.push(track);
      }
      if (!this.current) {
        const started = await this.playNextInternal();
        return { startedNow: started, queuedCount: Math.max(0, tracks.length - (started ? 1 : 0)) };
      }
      return { startedNow: null, queuedCount: tracks.length };
    });
  }

  async pause(): Promise<boolean> {
    return this.runSerialized(async () => {
      if (!this.current || this.isPaused) return false;
      const ok = this.audioPlayer.pause();
      if (ok) {
        this.current.markPaused();
      }
      return ok;
    });
  }

  async resume(): Promise<boolean> {
    return this.runSerialized(async () => {
      if (!this.current || !this.isPaused) return false;
      const ok = this.audioPlayer.unpause();
      if (ok) {
        this.current.markResumed();
      }
      return ok;
    });
  }

  async skip(): Promise<{ skipped: MusicTrack | null; next: MusicTrack | null }> {
    return this.runSerialized(async () => {
      const skipped = this.current;
      if (!skipped && this.queue.length === 0) {
        return { skipped: null, next: null };
      }
      this.forceAdvanceOnce = true;
      this.stopPlayerAndProcess();

      if (skipped) {
        this.pushHistory(skipped);
        if (this.loopMode === 'queue') {
          this.queue.push(skipped.clone());
        }
        this.current = null;
      }

      this.forceAdvanceOnce = false;
      const next = await this.playNextInternal();
      return { skipped, next };
    });
  }

  async playPrevious(): Promise<MusicTrack | null> {
    return this.runSerialized(async () => {
      if (this.history.length === 0) {
        return null;
      }
      const prev = this.history.pop()!;
      if (this.current) {
        this.queue.unshift(this.current.clone());
      }
      this.stopPlayerAndProcess();
      this.current = null;
      const ok = await this.startTrackInternal(prev, 0, false);
      return ok ? prev : null;
    });
  }

  stop(clearQueue = true, scheduleIdle = true): void {
    this.stopPlayerAndProcess();
    this.current = null;
    if (clearQueue) {
      this.queue.length = 0;
    }
    if (scheduleIdle) {
      this.startIdleTimer();
    }
  }

  async stopAsync(clearQueue = true): Promise<void> {
    return this.runSerialized(async () => {
      this.stop(clearQueue, true);
    });
  }

  async seek(seconds: number): Promise<boolean> {
    return this.runSerialized(async () => {
      if (!this.current) return false;
      const clamped = Math.max(
        0,
        this.current.duration > 0 ? Math.min(Math.floor(seconds), Math.max(0, this.current.duration - 1)) : Math.floor(seconds),
      );
      const track = this.current;
      this.stopPlayerAndProcess();
      return this.startTrackInternal(track, clamped, true);
    });
  }

  async applyFilter(filterKey: FilterKey): Promise<boolean> {
    return this.runSerialized(async () => {
      this.currentFilter = filterKey;
      void this.persistSettings({ defaultFilter: filterKey });

      if (!this.current) {
        return true;
      }
      const wasPaused = this.isPaused;
      const elapsed = this.current.getElapsed();
      const track = this.current;
      this.stopPlayerAndProcess();
      const started = await this.startTrackInternal(track, elapsed, true);
      if (started && wasPaused) {
        this.audioPlayer.pause();
        track.markPaused();
      }
      return started;
    });
  }

  setVolume(percent: number): number {
    const clamped = Math.min(MAX_VOLUME_PERCENT, Math.max(MIN_VOLUME_PERCENT, Math.round(percent)));
    this.volumePercent = clamped;
    this.activeResource?.volume?.setVolume(this.volumeRatio);
    void this.persistSettings({ defaultVolume: clamped });
    return clamped;
  }

  cycleLoop(): LoopMode {
    if (this.loopMode === 'off') this.loopMode = 'track';
    else if (this.loopMode === 'track') this.loopMode = 'queue';
    else this.loopMode = 'off';
    return this.loopMode;
  }

  setLoopMode(mode: LoopMode): LoopMode {
    this.loopMode = mode;
    return this.loopMode;
  }

  shuffleQueue(): number {
    for (let i = this.queue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = this.queue[i]!;
      this.queue[i] = this.queue[j]!;
      this.queue[j] = tmp;
    }
    return this.queue.length;
  }

  async jumpTo(oneBasedIndex: number): Promise<MusicTrack | null> {
    return this.runSerialized(async () => {
      const idx = Math.floor(oneBasedIndex) - 1;
      if (idx < 0 || idx >= this.queue.length) {
        return null;
      }
      const [target] = this.queue.splice(idx, 1);
      if (!target) return null;

      if (this.current) {
        this.pushHistory(this.current);
      }
      this.stopPlayerAndProcess();
      this.current = null;
      const ok = await this.startTrackInternal(target, 0, false);
      return ok ? target : null;
    });
  }

  removeTrack(oneBasedIndex: number): MusicTrack | null {
    const idx = Math.floor(oneBasedIndex) - 1;
    if (idx < 0 || idx >= this.queue.length) {
      return null;
    }
    const [removed] = this.queue.splice(idx, 1);
    return removed ?? null;
  }

  clearQueue(): number {
    const count = this.queue.length;
    this.queue.length = 0;
    return count;
  }

  toggle247(enabled?: boolean): boolean {
    this.is247 = typeof enabled === 'boolean' ? enabled : !this.is247;
    if (this.is247) {
      this.cancelIdleTimer();
      this.cancelEmptyChannelTimer();
    } else if (!this.current && this.queue.length === 0 && this.isConnected) {
      this.startIdleTimer();
    }
    void this.persistSettings({ twentyFourSeven: this.is247 });
    return this.is247;
  }

  toggleAutoplay(enabled?: boolean): boolean {
    this.autoplay = typeof enabled === 'boolean' ? enabled : !this.autoplay;
    void this.persistSettings({ autoplay: this.autoplay });
    return this.autoplay;
  }

  setCardTheme(patch: {
    backgroundUrl?: string | null;
    accentColor?: string;
    animated?: boolean;
    cardStyle?: MusicCardStyle;
  }): void {
    if (patch.backgroundUrl !== undefined) {
      this.cardBackgroundUrl = patch.backgroundUrl;
    }
    if (patch.accentColor !== undefined) {
      this.cardAccentColor = patch.accentColor;
    }
    if (patch.animated !== undefined) {
      this.cardAnimated = patch.animated;
    }
    if (patch.cardStyle !== undefined) {
      this.cardStyle = patch.cardStyle;
      this.cardAnimated = patch.cardStyle === 'canvas_gif';
    }
    void this.persistSettings({
      cardBackgroundUrl: this.cardBackgroundUrl,
      cardAccentColor: this.cardAccentColor,
      cardAnimated: this.cardAnimated,
      cardStyle: this.cardStyle,
    });
  }

  setEnforceMusicChannel(enabled: boolean): boolean {
    this.enforceMusicChannel = enabled;
    void this.persistSettings({ enforceMusicChannel: enabled });
    return enabled;
  }

  private pushHistory(track: MusicTrack): void {
    this.history.push(track.clone());
    if (this.history.length > MAX_HISTORY_SIZE) {
      this.history.shift();
    }
  }

  private async handlePlaybackEnded(endedGeneration: number, hadError = false): Promise<void> {
    await this.runSerialized(async () => {
      if (this.destroyed || endedGeneration !== this.playGeneration) {
        return;
      }

      const finished = this.current;
      this.killActiveProcess();

      if ((hadError || this.lastProcessFailed) && finished && !this.streamRetriedForTrack && finished.url) {
        this.lastProcessFailed = false;
        this.streamRetriedForTrack = true;
        finished.streamUrl = '';
        const resumeAt = Math.max(0, finished.getElapsed());
        logger.info('MusicPlayer', `Retrying stream extraction for "${finished.title}" at ${resumeAt}s`);
        const resolved = await this.resolveTrackStream(finished);
        if (resolved && !this.destroyed) {
          await this.startTrackInternal(finished, resumeAt, true, true);
          return;
        }
      }

      if (finished && this.loopMode === 'track' && !this.forceAdvanceOnce) {
        await this.startTrackInternal(finished, 0, true);
        return;
      }

      this.forceAdvanceOnce = false;
      if (finished) {
        this.pushHistory(finished);
        if (this.loopMode === 'queue') {
          this.queue.push(finished.clone());
        }
      }
      this.current = null;

      await this.playNextInternal(finished);
    });
  }

  private async playNextInternal(previousTrack?: MusicTrack | null): Promise<MusicTrack | null> {
    if (this.destroyed) return null;

    while (this.queue.length > 0) {
      const candidate = this.queue.shift()!;
      const ok = await this.startTrackInternal(candidate, 0, false);
      if (ok) {
        return candidate;
      }
      void Promise.resolve(
        this.getHooks().onTrackError?.(this, candidate, `Could not load stream for **${candidate.title}**. Skipped.`),
      ).catch(() => undefined);
    }

    if (this.autoplay && previousTrack) {
      const recommended = await this.findAutoplayTrack(previousTrack);
      if (recommended) {
        const ok = await this.startTrackInternal(recommended, 0, false);
        if (ok) {
          return recommended;
        }
      }
    }

    this.current = null;
    this.startIdleTimer();
    void Promise.resolve(this.getHooks().onQueueEnd?.(this)).catch(() => undefined);
    return null;
  }

  private async resolveTrackStream(track: MusicTrack): Promise<boolean> {
    if (track.streamUrl) return true;
    const temp: ExtractedTrackInfo = {
      title: track.title,
      webpageUrl: track.url,
      streamUrl: track.streamUrl,
      duration: track.duration,
      thumbnail: track.thumbnail,
      author: track.author,
      httpHeaders: track.httpHeaders,
      source: track.source,
    };
    const ok = await resolveDeferredStream(temp);
    if (!ok) return false;
    track.streamUrl = temp.streamUrl;
    track.httpHeaders = temp.httpHeaders;
    if (!track.thumbnail && temp.thumbnail) track.thumbnail = temp.thumbnail;
    if (track.duration <= 0 && temp.duration > 0) track.duration = temp.duration;
    if (track.author === 'Unknown Artist' && temp.author) track.author = temp.author;
    return true;
  }

  private async findAutoplayTrack(seed: MusicTrack): Promise<MusicTrack | null> {
    try {
      const query = seed.author !== 'Unknown Artist' ? `${seed.author} top songs` : `${seed.title} music`;
      const results = await searchYouTubeSongs(query, 10);
      const seenUrls = new Set<string>([seed.url, ...this.history.map((h) => h.url)]);
      const nextChoice = results.find((item) => !seenUrls.has(item.url));
      if (!nextChoice) return null;

      const info = await extractTrackInfo(nextChoice.url);
      if (!info) return null;
      return MusicTrack.fromExtracted(info, {
        id: seed.requesterId,
        tag: `Autoplay (via ${seed.requesterTag})`,
      });
    } catch (error) {
      logger.warn('MusicAutoplay', `Autoplay lookup failed in guild ${this.guildId}`, error);
      return null;
    }
  }

  private async startTrackInternal(
    track: MusicTrack,
    seekSeconds: number,
    isRestart: boolean,
    preserveRetryFlag = false,
  ): Promise<boolean> {
    if (this.destroyed) return false;

    if (!track.streamUrl) {
      const ok = await this.resolveTrackStream(track);
      if (!ok || !track.streamUrl) {
        return false;
      }
    }

    this.cancelIdleTimer();
    const filterSpec = AUDIO_FILTERS[this.currentFilter]?.filter ?? '';
    const args = buildFfmpegArgs({
      streamUrl: track.streamUrl,
      seekSeconds,
      filterSpec,
      httpHeaders: track.httpHeaders,
    });

    this.playGeneration += 1;
    const gen = this.playGeneration;
    this.lastProcessFailed = false;
    if (!preserveRetryFlag) {
      this.streamRetriedForTrack = false;
    }

    let stderrTail = '';
    const proc = spawn('ffmpeg', args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const bridge = new PassThrough();

    this.activeProcess = proc;
    this.activeBridge = bridge;
    this.current = track;
    track.resetPlaybackTiming(seekSeconds);

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-400);
    });

    proc.stderr.on('error', () => undefined);
    proc.stdout.on('error', () => undefined);
    bridge.on('error', () => undefined);

    proc.stdout.on('end', () => {
      if (!bridge.writableEnded) {
        bridge.end();
      }
    });
    proc.stdout.on('close', () => {
      if (!bridge.writableEnded) {
        bridge.end();
      }
    });
    proc.stdout.pipe(bridge, { end: false });

    proc.on('error', (err) => {
      if (this.destroyed || gen !== this.playGeneration) return;
      this.lastProcessFailed = true;
      logger.warn('MusicFFmpeg', `ffmpeg spawn error for "${track.title}": ${err.message}`);
    });
    proc.on('exit', (code) => {
      if (this.destroyed || gen !== this.playGeneration) return;
      if (code !== 0 && code !== null) {
        this.lastProcessFailed = true;
        if (stderrTail.trim()) {
          logger.debug('MusicFFmpeg', `ffmpeg exited (${code}) for "${track.title}": ${stderrTail.trim()}`);
        }
      }
    });

    const resource = createAudioResource(bridge, {
      inputType: StreamType.Raw,
      inlineVolume: true,
      metadata: { track, generation: gen },
    });
    resource.playStream?.on('error', () => undefined);
    resource.volume?.on('error', () => undefined);
    resource.encoder?.on('error', () => undefined);
    resource.volume?.setVolume(this.volumeRatio);
    this.activeResource = resource;

    this.voiceConnection?.subscribe(this.audioPlayer);
    this.audioPlayer.play(resource);

    void Promise.resolve(this.getHooks().onTrackStart?.(this, track, isRestart)).catch(() => undefined);
    return true;
  }
}

export class MusicService {
  private readonly players = new Map<string, GuildMusicPlayer>();
  private hooks: MusicUiHooks = {};

  constructor(
    private readonly db: BotDatabase | null,
    readonly client: Client,
  ) {}

  setHooks(hooks: MusicUiHooks): void {
    this.hooks = hooks;
  }

  getPlayer(guildId: string): GuildMusicPlayer | undefined {
    return this.players.get(guildId);
  }

  async getOrCreatePlayer(guildId: string): Promise<GuildMusicPlayer> {
    const existing = this.players.get(guildId);
    if (existing) {
      return existing;
    }

    const player = new GuildMusicPlayer(
      guildId,
      () => this.hooks,
      (patch) => this.saveSettings(guildId, patch),
    );
    this.players.set(guildId, player);

    const saved = await this.getSettings(guildId);
    if (saved) {
      player.volumePercent = Math.min(
        MAX_VOLUME_PERCENT,
        Math.max(MIN_VOLUME_PERCENT, saved.defaultVolume),
      );
      player.is247 = saved.twentyFourSeven;
      player.autoplay = saved.autoplay;
      player.currentFilter = isValidFilterKey(saved.defaultFilter) ? saved.defaultFilter : 'clear';
      player.voiceChannelId = saved.voiceChannelId;
      player.textChannelId = saved.textChannelId;
      player.cardBackgroundUrl = saved.cardBackgroundUrl ?? null;
      player.cardAccentColor = saved.cardAccentColor || '#8b5cf6';
      player.cardAnimated = saved.cardAnimated ?? false;
      player.cardStyle = normalizeMusicCardStyle(saved.cardStyle);
      player.enforceMusicChannel = saved.enforceMusicChannel ?? true;
    }

    return player;
  }

  async getSettings(guildId: string) {
    if (!this.db) return null;
    try {
      const [row] = await this.db
        .select()
        .from(musicSettings)
        .where(eq(musicSettings.guildId, guildId))
        .limit(1);
      return row ?? null;
    } catch (error) {
      logger.warn('MusicService', `Failed to read music_settings for ${guildId}`, error);
      return null;
    }
  }

  async saveSettings(guildId: string, patch: MusicSettingsPatch): Promise<void> {
    if (!this.db) return;
    try {
      const now = new Date();
      await this.db
        .insert(musicSettings)
        .values({
          guildId,
          defaultVolume: patch.defaultVolume ?? DEFAULT_VOLUME_PERCENT,
          twentyFourSeven: patch.twentyFourSeven ?? false,
          autoplay: patch.autoplay ?? false,
          defaultFilter: patch.defaultFilter ?? 'clear',
          voiceChannelId: patch.voiceChannelId ?? null,
          textChannelId: patch.textChannelId ?? null,
          cardBackgroundUrl: patch.cardBackgroundUrl ?? null,
          cardAccentColor: patch.cardAccentColor ?? '#8b5cf6',
          cardAnimated: patch.cardAnimated ?? false,
          cardStyle: patch.cardStyle ?? 'native',
          enforceMusicChannel: patch.enforceMusicChannel ?? true,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: musicSettings.guildId,
          set: {
            ...(patch.defaultVolume !== undefined ? { defaultVolume: patch.defaultVolume } : {}),
            ...(patch.twentyFourSeven !== undefined ? { twentyFourSeven: patch.twentyFourSeven } : {}),
            ...(patch.autoplay !== undefined ? { autoplay: patch.autoplay } : {}),
            ...(patch.defaultFilter !== undefined ? { defaultFilter: patch.defaultFilter } : {}),
            ...(patch.voiceChannelId !== undefined ? { voiceChannelId: patch.voiceChannelId } : {}),
            ...(patch.textChannelId !== undefined ? { textChannelId: patch.textChannelId } : {}),
            ...(patch.cardBackgroundUrl !== undefined ? { cardBackgroundUrl: patch.cardBackgroundUrl } : {}),
            ...(patch.cardAccentColor !== undefined ? { cardAccentColor: patch.cardAccentColor } : {}),
            ...(patch.cardAnimated !== undefined ? { cardAnimated: patch.cardAnimated } : {}),
            ...(patch.cardStyle !== undefined ? { cardStyle: patch.cardStyle } : {}),
            ...(patch.enforceMusicChannel !== undefined
              ? { enforceMusicChannel: patch.enforceMusicChannel }
              : {}),
            updatedAt: now,
          },
        });
    } catch (error) {
      logger.warn('MusicService', `Failed to persist music_settings for ${guildId}`, error);
    }
  }

  destroyGuildPlayer(guildId: string): void {
    const player = this.players.get(guildId);
    if (!player) return;
    this.players.delete(guildId);
    player.destroy();
  }

  destroyAllPlayers(): void {
    for (const [guildId, player] of this.players.entries()) {
      this.players.delete(guildId);
      player.destroy();
    }
  }
}
