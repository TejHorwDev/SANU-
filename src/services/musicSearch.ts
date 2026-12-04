import { execFile } from 'node:child_process';
import { TtlCache } from '../utils/cache.js';
import { logger } from '../utils/logger.js';

export type FilterKey =
  | 'clear'
  | 'bassboost'
  | 'bassboost_high'
  | 'nightcore'
  | 'vaporwave'
  | '8d'
  | 'karaoke'
  | 'echo'
  | 'surround'
  | 'tremolo'
  | 'pop'
  | 'soft'
  | 'treble'
  | 'earrape';

export interface AudioFilterSpec {
  readonly name: string;
  readonly emoji: string;
  readonly filter: string;
  readonly desc: string;
}

export const AUDIO_FILTERS: Record<FilterKey, AudioFilterSpec> = {
  clear: {
    name: 'Normal (Off)',
    emoji: '🎧',
    filter: '',
    desc: 'Original studio sound without audio manipulation',
  },
  bassboost: {
    name: 'Bass Boost',
    emoji: '🔊',
    filter: 'bass=g=12,dynaudnorm=f=200',
    desc: '+12dB low-end enhancement with dynamic normalization',
  },
  bassboost_high: {
    name: 'Extreme Bass',
    emoji: '💥',
    filter: 'bass=g=20,dynaudnorm=f=200',
    desc: '+20dB heavy bass shaking effect',
  },
  nightcore: {
    name: 'Nightcore',
    emoji: '⚡',
    filter: 'asetrate=48000*1.25,aresample=48000,atempo=1.05',
    desc: 'High pitch and accelerated tempo (+25% rate)',
  },
  vaporwave: {
    name: 'Vaporwave',
    emoji: '🌊',
    filter: 'asetrate=48000*0.8,aresample=48000,atempo=0.9,aecho=0.8:0.88:60:0.4',
    desc: 'Slowed tempo with dreamy nostalgic reverb',
  },
  '8d': {
    name: '8D Audio',
    emoji: '🌀',
    filter: 'apulsator=hz=0.125',
    desc: '360-degree rotating binaural spatial audio',
  },
  karaoke: {
    name: 'Karaoke',
    emoji: '🎤',
    filter: 'stereotools=mlev=0.015625',
    desc: 'Center-vocal suppression for singing along',
  },
  echo: {
    name: 'Echo & Reverb',
    emoji: '🏰',
    filter: 'aecho=0.8:0.9:1000:0.3',
    desc: 'Grand stadium concert hall acoustic reflection',
  },
  surround: {
    name: 'Surround 3D',
    emoji: '📻',
    filter: 'surround',
    desc: 'Expansive multi-channel surround soundfield',
  },
  tremolo: {
    name: 'Tremolo',
    emoji: '〰️',
    filter: 'tremolo=f=5:d=0.5',
    desc: 'Rapid undulating volume modulation',
  },
  pop: {
    name: 'Pop Booster',
    emoji: '✨',
    filter: 'equalizer=f=1000:t=q:w=1:g=4,equalizer=f=2500:t=q:w=1:g=3',
    desc: 'Enhanced vocal presence and crisp percussion',
  },
  soft: {
    name: 'Soft / Lo-Fi',
    emoji: '☕',
    filter: 'lowpass=f=1000',
    desc: 'Mellow low-pass filter with gentle highs',
  },
  treble: {
    name: 'Treble Boost',
    emoji: '🔺',
    filter: 'treble=g=6',
    desc: 'Crisp high-frequency clarity',
  },
  earrape: {
    name: 'Earrape',
    emoji: '⚠️',
    filter: 'volume=10',
    desc: 'Extreme 1000% gain overload',
  },
};

export const RANDOM_GENRES: Record<string, readonly string[]> = {
  phonk: [
    'METAMORPHOSIS INTERWORLD',
    'RAVE Dxrk',
    'Murder In My Mind Kordhell',
    'Disaster KSLV Noh',
    'MIDNIGHT PLAYAMANE',
    'Close Eyes DVRST',
    'Montagem Mysterious Game',
    'Vendetta Sadfriendd',
    'Automotivo Bibi Fogosa',
    'GigaChad Theme Phonk',
    'NEON BLADE MoonDeity',
  ],
  lofi: [
    'Lofi hip hop radio beats to relax study to',
    'ChilledCow lofi hip hop',
    "Kudasaian The Girl I Haven't Met",
    'Jinsang Affection',
    "potsu i'm closing my eyes",
    'Tatsuro Yamashita Sparkle lofi remix',
    'Idealism Lonely',
    'Kupla Sleepy Fish',
  ],
  gaming: [
    'TheFatRat Unity',
    'Alan Walker Faded',
    'Cartoon On & On NCS',
    'DEAF KEV Invincible NCS',
    'Different Heaven & EH!DE My Heart NCS',
    'Vicetone & Tony Igy Astronomia',
    'Sub Urban Cradles',
    'KDA POP STARS',
  ],
  edm: [
    'Avicii The Nights',
    'Martin Garrix Animals',
    'Marshmello Alone',
    'David Guetta Titanium',
    'Calvin Harris Summer',
    "Swedish House Mafia Don't You Worry Child",
    'Zedd Clarity',
    'Alan Walker Spectre',
  ],
  pop: [
    'The Weeknd Blinding Lights',
    'Dua Lipa Levitating',
    'Post Malone Circles',
    'Harry Styles As It Was',
    'Ed Sheeran Shape of You',
    'Billie Eilish bad guy',
    "Bruno Mars That's What I Like",
    'Imagine Dragons Believer',
  ],
  chill: [
    'Coldplay Yellow',
    'Tom Odell Another Love',
    'Lewis Capaldi Someone You Loved',
    'Adele Easy On Me',
    'Kodaline All I Want',
    'Passenger Let Her Go',
  ],
  hiphop: [
    'Travis Scott SICKO MODE',
    "Drake God's Plan",
    'Eminem Lose Yourself',
    'Kendrick Lamar HUMBLE',
    'XXXTENTACION Jocelyn Flores',
    'Juice WRLD Lucid Dreams',
  ],
  rock: [
    'Queen Bohemian Rhapsody',
    'Linkin Park In The End',
    'Nirvana Smells Like Teen Spirit',
    'Bon Jovi Livin On A Prayer',
    'AC/DC Back In Black',
    'Guns N Roses Sweet Child O Mine',
  ],
  nepali: [
    'Bartika Eam Rai Najeek',
    'Sajjan Raj Vaidya Chitthi Bhitra',
    'Bipul Chettri Syndicate',
    'Albatross Sagar',
    'Tribal Rain Bhanai',
    'Sushant KC Maya',
    'Yabesh Thapa Lakhau Hajarau',
    'John Chamling Rai Hawa Ko Jhonka',
  ],
};

export interface PopularTrackItem {
  readonly name: string;
  readonly url: string;
  readonly query: string;
}

export const POPULAR_YOUTUBE_TRACKS: readonly PopularTrackItem[] = [
  { name: 'Alan Walker - Faded [3:33] • Alan Walker', url: 'https://www.youtube.com/watch?v=60ItHLz5WEA', query: 'Alan Walker - Faded' },
  { name: 'The Weeknd - Blinding Lights [3:23] • The Weeknd', url: 'https://www.youtube.com/watch?v=4NRXx6U8ABQ', query: 'The Weeknd - Blinding Lights' },
  { name: 'Eminem - Mockingbird [4:18] • EminemMusic', url: 'https://www.youtube.com/watch?v=S9bCLPwzSC0', query: 'Eminem - Mockingbird' },
  { name: 'Imagine Dragons - Believer [3:24] • ImagineDragons', url: 'https://www.youtube.com/watch?v=7wtfhZwyrcc', query: 'Imagine Dragons - Believer' },
  { name: 'Kordhell - Murder In My Mind [2:24] • Kordhell', url: 'https://www.youtube.com/watch?v=w-sQRS-Mun8', query: 'Kordhell - Murder In My Mind' },
  { name: 'DVRST - Close Eyes [2:12] • DVRST', url: 'https://www.youtube.com/watch?v=1-xGerv5FOk', query: 'DVRST - Close Eyes' },
  { name: 'Interworld - Metamorphosis [2:22] • INTERWORLD', url: 'https://www.youtube.com/watch?v=qenE_mK-xGE', query: 'Interworld - Metamorphosis' },
  { name: 'Post Malone, Swae Lee - Sunflower [2:38] • Post Malone', url: 'https://www.youtube.com/watch?v=ApXoWvfEYVU', query: 'Post Malone Sunflower' },
  { name: 'Coldplay - Viva La Vida [4:02] • Coldplay', url: 'https://www.youtube.com/watch?v=dvgZkm1xWPE', query: 'Coldplay - Viva La Vida' },
  { name: 'JVKE - golden hour [3:29] • JVKE', url: 'https://www.youtube.com/watch?v=PEM0Vs8jf1w', query: 'JVKE - golden hour' },
  { name: 'Billie Eilish - Birds of a Feather [3:10] • Billie Eilish', url: 'https://www.youtube.com/watch?v=d5gf9dXbPi0', query: 'Billie Eilish - Birds of a Feather' },
  { name: 'Arctic Monkeys - Do I Wanna Know? [4:26] • Arctic Monkeys', url: 'https://www.youtube.com/watch?v=bpOSxM079Cg', query: 'Arctic Monkeys - Do I Wanna Know' },
  { name: 'Linkin Park - In the End [3:39] • Linkin Park', url: 'https://www.youtube.com/watch?v=eVTXPUF4Oz4', query: 'Linkin Park - In the End' },
  { name: 'Queen - Bohemian Rhapsody [5:59] • Queen Official', url: 'https://www.youtube.com/watch?v=fJ9rUzIMcZQ', query: 'Queen - Bohemian Rhapsody' },
  { name: 'Nirvana - Smells Like Teen Spirit [4:38] • Nirvana', url: 'https://www.youtube.com/watch?v=hTWKbfoikeg', query: 'Nirvana - Smells Like Teen Spirit' },
  { name: 'Travis Scott - Goosebumps [4:03] • Travis Scott', url: 'https://www.youtube.com/watch?v=Dst9gZkq1a8', query: 'Travis Scott - Goosebumps' },
  { name: 'Kendrick Lamar - Not Like Us [4:34] • Kendrick Lamar', url: 'https://www.youtube.com/watch?v=T6eK-2OQtew', query: 'Kendrick Lamar - Not Like Us' },
  { name: 'Dua Lipa - Levitating [3:23] • Dua Lipa', url: 'https://www.youtube.com/watch?v=TUVcZfQe-Kw', query: 'Dua Lipa - Levitating' },
  { name: 'Avicii - Wake Me Up [4:32] • Avicii', url: 'https://www.youtube.com/watch?v=IcrbM1l_BoI', query: 'Avicii - Wake Me Up' },
  { name: 'Lofi Girl - 24/7 lofi hip hop radio [Live] • Lofi Girl', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk', query: 'Lofi Girl 24/7 lofi hip hop radio' },
];

export interface SongSearchResult {
  readonly id: string;
  readonly title: string;
  readonly channel: string;
  readonly uploader: string;
  readonly duration: string;
  readonly url: string;
  readonly thumbnail: string;
  readonly display: string;
  readonly source: 'ytm' | 'ytm_suggest' | 'itunes' | 'yt' | 'ytdlp';
  _score?: number;
}

export interface ExtractedTrackInfo {
  title: string;
  webpageUrl: string;
  streamUrl: string;
  duration: number;
  thumbnail: string | null;
  author: string;
  httpHeaders: Record<string, string> | null;
  source: string;
  lavalinkEncoded?: string;
  lavalinkNodeName?: string;
}

export type LavalinkTrackResolver = (
  query: string,
  maxPlaylistItems?: number,
) => Promise<{ tracks: ExtractedTrackInfo[]; playlistTitle: string | null } | null>;

let lavalinkResolver: LavalinkTrackResolver | null = null;

export function setLavalinkTrackResolver(resolver: LavalinkTrackResolver | null): void {
  lavalinkResolver = resolver;
}

const YTM_CLIENT_CONTEXT = {
  client: {
    clientName: 'WEB_REMIX',
    clientVersion: '1.20240101.01.00',
    hl: 'en',
  },
};
const YTM_SONGS_PARAMS = 'EgWKAQIIAWoKEAMQBBAJEAoQBQ==';

const NON_SONG_PATTERN =
  /\b(interview|podcast|vlog|reaction|trailer|teaser|guitar lesson|piano lesson|tutorial|karaoke|lesson|unboxing|review|explained|speech|roast|comedy|prank|biography|net worth|lifestyle|episode|full movie|serial|tiktok|dance cover|viral dance|choreography|behind the scenes|making of|q&a|controversy|documentary|press conference|standup|stand up|gameplay|whatsapp status|ringtone|dance performance|shorts)\b/i;

const songSearchCache = new TtlCache<string, SongSearchResult[]>(600_000);
const autocompleteCache = new TtlCache<string, Array<{ name: string; value: string }>>(300_000);

export function formatDurationSeconds(
  seconds: number,
  options?: { allowZero?: boolean },
): string {
  if (!Number.isFinite(seconds) || seconds < 0 || (!options?.allowZero && seconds === 0)) {
    return 'Live Stream 🔴';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function isNonSongText(text: string | undefined | null): boolean {
  return Boolean(text && NON_SONG_PATTERN.test(text));
}

export function formatSongDisplay(title: string, artist: string, dur = ''): string {
  const durStr = dur ? `[${dur}]` : '';
  const artistStr = artist.trim() ? `• ${artist.trim()}` : '';
  const combined = [title.trim(), durStr, artistStr].filter(Boolean).join(' ');
  return combined.length > 100 ? `${combined.slice(0, 97)}...` : combined;
}

function upgradeYtmThumb(thumbs: ReadonlyArray<{ url?: string }>, vid: string): string {
  if (thumbs.length > 0) {
    const raw = thumbs[thumbs.length - 1]?.url;
    if (raw) {
      return raw.replace(/=w\d+-h\d+/, '=w544-h544');
    }
  }
  return `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
}

function parseYtmSubtitle(subRuns: ReadonlyArray<{ text?: string }>): {
  artist: string;
  dur: string;
} {
  let parts = subRuns
    .map((r) => (r.text ?? '').trim())
    .filter((t) => t.length > 0 && t !== '•')
    .filter((t) => !/\b(views|plays)\b/i.test(t));

  let dur = '';
  const last = parts[parts.length - 1];
  if (last && /^\d+:\d{2}(?::\d{2})?$/.test(last)) {
    dur = parts.pop()!;
  }
  if (parts[0] && (parts[0].toLowerCase() === 'song' || parts[0].toLowerCase() === 'video')) {
    parts = parts.slice(1);
  }
  const artist = parts[0] ?? 'YouTube Music';
  return { artist, dur };
}

interface YtmRendererNode {
  playlistItemData?: { videoId?: string };
  flexColumns?: Array<{
    musicResponsiveListItemFlexColumnRenderer?: {
      text?: { runs?: Array<{ text?: string }> };
    };
  }>;
  thumbnail?: {
    musicThumbnailRenderer?: {
      thumbnail?: { thumbnails?: Array<{ url?: string }> };
    };
  };
}

export function parseYtmSongsPayload(data: Record<string, unknown>, maxResults = 15): SongSearchResult[] {
  const results: SongSearchResult[] = [];
  const seenVids = new Set<string>();
  const tabs =
    (data.contents as { tabbedSearchResultsRenderer?: { tabs?: Array<Record<string, unknown>> } })
      ?.tabbedSearchResultsRenderer?.tabs ?? [];
  if (tabs.length === 0) {
    return results;
  }

  const sections =
    (
      tabs[0]?.tabRenderer as {
        content?: { sectionListRenderer?: { contents?: Array<{ musicShelfRenderer?: { contents?: Array<{ musicResponsiveListItemRenderer?: YtmRendererNode }> } }> } };
      }
    )?.content?.sectionListRenderer?.contents ?? [];

  for (const sec of sections) {
    for (const item of sec.musicShelfRenderer?.contents ?? []) {
      const mrlir = item.musicResponsiveListItemRenderer;
      const vid = mrlir?.playlistItemData?.videoId;
      if (!vid || seenVids.has(vid)) {
        continue;
      }

      const flex = mrlir?.flexColumns ?? [];
      const titleRuns = flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
      const title = titleRuns.map((r) => r.text ?? '').join('').trim();
      if (!title || isNonSongText(title)) {
        continue;
      }

      const subRuns = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
      const { artist, dur } = parseYtmSubtitle(subRuns);
      if (isNonSongText(artist)) {
        continue;
      }

      const thumbs = mrlir?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
      seenVids.add(vid);
      results.push({
        id: vid,
        title,
        channel: artist,
        uploader: artist,
        duration: dur,
        url: `https://www.youtube.com/watch?v=${vid}`,
        thumbnail: upgradeYtmThumb(thumbs, vid),
        display: formatSongDisplay(title, artist, dur),
        source: 'ytm',
      });
      if (results.length >= maxResults) {
        return results;
      }
    }
  }
  return results;
}

export function parseYtmSuggestTracks(
  data: Record<string, unknown>,
  maxResults = 10,
): SongSearchResult[] {
  const results: SongSearchResult[] = [];
  const sections =
    (data.contents as Array<{
      searchSuggestionsSectionRenderer?: {
        contents?: Array<{ musicResponsiveListItemRenderer?: YtmRendererNode }>;
      };
    }>) ?? [];

  for (const sec of sections) {
    for (const item of sec.searchSuggestionsSectionRenderer?.contents ?? []) {
      const mrlir = item.musicResponsiveListItemRenderer;
      if (!mrlir) continue;
      const vid = mrlir.playlistItemData?.videoId;
      if (!vid) continue;

      const flex = mrlir.flexColumns ?? [];
      const title = (flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [])
        .map((r) => r.text ?? '')
        .join('')
        .trim();
      const subRuns = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
      const rawSub = subRuns.map((r) => r.text ?? '').join('').toLowerCase();

      if (!title || isNonSongText(title) || isNonSongText(rawSub)) {
        continue;
      }
      if (!rawSub.includes('song') && !rawSub.includes('video')) {
        continue;
      }

      const { artist, dur } = parseYtmSubtitle(subRuns);
      if (isNonSongText(artist)) {
        continue;
      }

      const thumbs = mrlir.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
      results.push({
        id: vid,
        title,
        channel: artist,
        uploader: artist,
        duration: dur,
        url: `https://www.youtube.com/watch?v=${vid}`,
        thumbnail: upgradeYtmThumb(thumbs, vid),
        display: formatSongDisplay(title, artist, dur),
        source: 'ytm_suggest',
      });
      if (results.length >= maxResults) {
        return results;
      }
    }
  }
  return results;
}

export function rankAndMergeSongs(
  query: string,
  songLists: ReadonlyArray<ReadonlyArray<SongSearchResult>>,
  maxResults = 23,
): SongSearchResult[] {
  const qLow = query.trim().toLowerCase();
  const qTokens = qLow.split(/\s+/).filter((t) => t.length >= 2);
  const merged: SongSearchResult[] = [];
  const seenKeys = new Set<string>();

  for (const list of songLists) {
    for (const song of list) {
      const title = song.title.trim();
      const artist = song.channel.trim();
      if (!title || isNonSongText(title) || isNonSongText(artist)) {
        continue;
      }

      const normTitle = title
        .toLowerCase()
        .replace(/\(.*?\)|\[.*?\]|[^a-z0-9]/g, '');
      const baseArtist = artist
        .toLowerCase()
        .split(',')[0]!
        .split('&')[0]!
        .split('feat')[0]!
        .replace(/[^a-z0-9]/g, '');
      const dedupKey = `${normTitle.slice(0, 30)}|${baseArtist.slice(0, 15)}`;
      if (seenKeys.has(dedupKey)) {
        continue;
      }
      seenKeys.add(dedupKey);

      const haystack = `${title} ${artist}`.toLowerCase();
      let score = 0;
      if (title.toLowerCase().includes(qLow)) score += 40;
      if (artist.toLowerCase().includes(qLow)) score += 35;
      if (title.toLowerCase().startsWith(qLow) || artist.toLowerCase().startsWith(qLow)) score += 20;
      for (const tok of qTokens) {
        if (haystack.includes(tok)) score += 10;
      }
      if (song.url.startsWith('https://www.youtube.com/watch?v=')) {
        score += 12;
      }

      merged.push({ ...song, _score: score });
    }
  }

  merged.sort((a, b) => (b._score ?? 0) - (a._score ?? 0));
  return merged.slice(0, maxResults);
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

export async function fetchDedicatedSongs(
  query: string,
  maxResults = 23,
): Promise<SongSearchResult[]> {
  const cleanQ = query.trim();
  if (!cleanQ) {
    return [];
  }

  const getYtmSongs = async (): Promise<SongSearchResult[]> => {
    try {
      const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: { 'User-Agent': BROWSER_UA, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: YTM_CLIENT_CONTEXT,
          query: cleanQ,
          params: YTM_SONGS_PARAMS,
        }),
        signal: AbortSignal.timeout(1200),
      });
      if (res.ok) {
        return parseYtmSongsPayload((await res.json()) as Record<string, unknown>, 12);
      }
    } catch {
      // Ignore transient autocomplete timeouts.
    }
    return [];
  };

  const getYtmSuggest = async (): Promise<SongSearchResult[]> => {
    try {
      const res = await fetch(
        'https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false',
        {
          method: 'POST',
          headers: { 'User-Agent': BROWSER_UA, 'Content-Type': 'application/json' },
          body: JSON.stringify({ context: YTM_CLIENT_CONTEXT, input: cleanQ }),
          signal: AbortSignal.timeout(900),
        },
      );
      if (res.ok) {
        return parseYtmSuggestTracks((await res.json()) as Record<string, unknown>, 8);
      }
    } catch {
      // Ignore transient autocomplete timeouts.
    }
    return [];
  };

  const getItunesSongs = async (): Promise<SongSearchResult[]> => {
    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(cleanQ)}&entity=song&limit=12`;
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{
            trackName?: string;
            artistName?: string;
            trackTimeMillis?: number;
            artworkUrl100?: string;
          }>;
        };
        const out: SongSearchResult[] = [];
        for (const item of data.results ?? []) {
          const title = (item.trackName ?? '').trim();
          const artist = (item.artistName ?? '').trim();
          if (!title || !artist || isNonSongText(title)) {
            continue;
          }
          const secs = Math.floor((item.trackTimeMillis ?? 0) / 1000);
          const m = Math.floor(secs / 60);
          const s = secs % 60;
          const dur = secs > 0 ? `${m}:${String(s).padStart(2, '0')}` : '';
          out.push({
            id: '',
            title,
            channel: artist,
            uploader: artist,
            duration: dur,
            url: `${title} - ${artist}`.slice(0, 100),
            thumbnail: (item.artworkUrl100 ?? '').replace('100x100', '600x600'),
            display: formatSongDisplay(title, artist, dur),
            source: 'itunes',
          });
        }
        return out;
      }
    } catch {
      // Ignore iTunes lookup timeouts.
    }
    return [];
  };

  const [ytmSuggest, ytmSongs, itunesSongs] = await Promise.all([
    getYtmSuggest(),
    getYtmSongs(),
    getItunesSongs(),
  ]);
  return rankAndMergeSongs(cleanQ, [ytmSuggest, ytmSongs, itunesSongs], maxResults);
}

/**
 * Instant autocomplete helper matching SNOW CHEATS behavior cleanly in <1.3s.
 */
export async function buildPlayAutocompleteChoices(
  current: string,
): Promise<Array<{ name: string; value: string }>> {
  const query = (current ?? '').trim();
  if (!query) {
    return [
      { name: '🎲 Random Track (Surprise Hit)', value: 'random' },
      { name: '🎲 Random Phonk Hit', value: 'random phonk' },
      { name: '🎲 Random Lofi Beats', value: 'random lofi' },
      { name: '🎲 Random Gaming Mix', value: 'random gaming' },
      ...POPULAR_YOUTUBE_TRACKS.slice(0, 21).map((item) => ({
        name: item.name.slice(0, 100),
        value: item.name.slice(0, 100),
      })),
    ];
  }

  const cacheKey = `ac:${query.toLowerCase()}`;
  const cached = autocompleteCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const choices: Array<{ name: string; value: string }> = [];
  const seenNames = new Set<string>();
  const seenValues = new Set<string>();

  const addChoice = (name: string, value: string): void => {
    const n = name.trim().slice(0, 100);
    const v = value.trim().slice(0, 100);
    if (!n || !v) return;
    if (seenNames.has(n.toLowerCase()) || seenValues.has(v.toLowerCase())) return;
    seenNames.add(n.toLowerCase());
    seenValues.add(v.toLowerCase());
    choices.push({ name: n, value: v });
  };

  const qLower = query.toLowerCase();
  if ('random'.startsWith(qLower) || ['ran', 'rand', 'shuffle', 'surprise'].includes(qLower)) {
    addChoice('🎲 Random Track (Surprise Hit)', 'random');
    for (const g of Object.keys(RANDOM_GENRES)) {
      addChoice(`🎲 Random ${g.charAt(0).toUpperCase() + g.slice(1)} Track`, `random ${g}`);
    }
  }

  addChoice(`Photo Preview: ${query}`, `preview:${query}`);
  addChoice(`Play Song: ${query}`, query);

  const songs = await fetchDedicatedSongs(query, 22);
  for (const song of songs) {
    if (choices.length >= 24) break;
    addChoice(song.display, song.url);
  }

  for (const item of POPULAR_YOUTUBE_TRACKS) {
    if (choices.length >= 25) break;
    if (item.name.toLowerCase().includes(qLower)) {
      addChoice(item.name, item.url);
    }
  }

  const trimmed = choices.slice(0, 25);
  autocompleteCache.set(cacheKey, trimmed);
  return trimmed;
}

function getYtDlpBinary(): string {
  return process.env.YTDLP_PATH?.trim() || 'yt-dlp';
}

interface YtDlpRawEntry {
  id?: string;
  title?: string;
  url?: string;
  webpage_url?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  thumbnail?: string;
  http_headers?: Record<string, string>;
  entries?: YtDlpRawEntry[];
}

function runYtDlpJson(args: readonly string[], timeoutMs = 15_000): Promise<YtDlpRawEntry | null> {
  return new Promise((resolve) => {
    execFile(
      getYtDlpBinary(),
      [...args],
      {
        timeout: timeoutMs,
        maxBuffer: 15 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error || !stdout) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as YtDlpRawEntry;
          resolve(parsed);
        } catch {
          resolve(null);
        }
      },
    );
  });
}

export async function extractFlatSearchResults(
  query: string,
  maxResults = 5,
): Promise<SongSearchResult[]> {
  const clean = query.trim();
  const target = /^https?:\/\//i.test(clean) ? clean : `ytsearch${maxResults}:${clean}`;
  const info = await runYtDlpJson(
    [
      '--js-runtimes',
      'node',
      '--remote-components',
      'ejs:github',
      '--dump-single-json',
      '--flat-playlist',
      '--no-playlist',
      '--quiet',
      '--no-warnings',
      '--no-check-certificate',
      '--extractor-args',
      'youtube:player_client=tv_samsung,visionos,android,mweb,web',
      target,
    ],
    9_000,
  );
  if (!info) {
    return [];
  }
  const entries = Array.isArray(info.entries) ? info.entries : [info];
  const results: SongSearchResult[] = [];
  for (const entry of entries) {
    if (!entry) continue;
    const title = entry.title || 'Unknown Title';
    let url = entry.url || entry.webpage_url || entry.id || 'https://youtube.com';
    if (!url.startsWith('http')) {
      url = `https://www.youtube.com/watch?v=${url}`;
    }
    const uploader = entry.uploader || entry.channel || 'YouTube';
    const dur = Math.floor(entry.duration ?? 0);
    const m = Math.floor(dur / 60);
    const s = dur % 60;
    const durStr = dur > 0 ? `${m}:${String(s).padStart(2, '0')}` : 'Live';
    const vid = entry.id ?? '';
    results.push({
      id: vid,
      title,
      channel: uploader,
      uploader,
      duration: durStr,
      url,
      thumbnail: entry.thumbnail || (vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : ''),
      display: formatSongDisplay(title, uploader, durStr),
      source: 'ytdlp',
    });
    if (results.length >= maxResults) {
      break;
    }
  }
  return results;
}

export async function searchYouTubeSongs(
  query: string,
  maxResults = 10,
): Promise<SongSearchResult[]> {
  const cleanQ = query.trim();
  if (!cleanQ) {
    return [];
  }

  const cacheKey = `songs:${cleanQ.toLowerCase()}`;
  const cached = songSearchCache.get(cacheKey);
  if (cached) {
    return cached.slice(0, maxResults);
  }

  let results: SongSearchResult[] = [];

  // 1. Primary: YouTube Music Dedicated Songs
  try {
    const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'User-Agent': BROWSER_UA, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: YTM_CLIENT_CONTEXT,
        query: cleanQ,
        params: YTM_SONGS_PARAMS,
      }),
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      results = parseYtmSongsPayload((await res.json()) as Record<string, unknown>, maxResults);
    }
  } catch (error) {
    logger.debug('Music', `YTM dedicated search warning for "${cleanQ}": ${error}`);
  }

  // 2. Secondary fallback: YouTube HTML search
  if (results.length < maxResults) {
    const seenIds = new Set(results.map((r) => r.id).filter(Boolean));
    const songQ = cleanQ.toLowerCase().includes('song') ? cleanQ : `${cleanQ} song`;
    try {
      const res = await fetch(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(songQ)}`,
        {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(3500),
        },
      );
      if (res.ok) {
        const html = await res.text();
        const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
        if (match) {
          const data = JSON.parse(match[1]!) as Record<string, unknown>;
          const contents =
            (
              data.contents as {
                twoColumnSearchResultsRenderer?: {
                  primaryContents?: {
                    sectionListRenderer?: {
                      contents?: Array<{
                        itemSectionRenderer?: {
                          contents?: Array<{
                            videoRenderer?: {
                              videoId?: string;
                              title?: { runs?: Array<{ text?: string }> };
                              ownerText?: { runs?: Array<{ text?: string }> };
                              lengthText?: { simpleText?: string };
                            };
                          }>;
                        };
                      }>;
                    };
                  };
                };
              }
            )?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]
              ?.itemSectionRenderer?.contents ?? [];

          for (const item of contents) {
            const vr = item.videoRenderer;
            const vid = vr?.videoId;
            if (!vid || seenIds.has(vid)) continue;
            const title = vr?.title?.runs?.[0]?.text ?? 'Unknown';
            const channel = vr?.ownerText?.runs?.[0]?.text ?? 'YouTube';
            if (isNonSongText(title) || isNonSongText(channel)) continue;
            const dur = vr?.lengthText?.simpleText ?? '';
            seenIds.add(vid);
            results.push({
              id: vid,
              title,
              channel,
              uploader: channel,
              duration: dur,
              url: `https://www.youtube.com/watch?v=${vid}`,
              thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
              display: formatSongDisplay(title, channel, dur),
              source: 'yt',
            });
            if (results.length >= maxResults) break;
          }
        }
      }
    } catch {
      // Ignore fallback HTML errors.
    }
  }

  if (results.length === 0) {
    results = await extractFlatSearchResults(`${cleanQ} song`, maxResults);
  }

  if (results.length > 0) {
    songSearchCache.set(cacheKey, results);
  }
  return results.slice(0, maxResults);
}

export async function resolveSpotifyTitle(url: string): Promise<string | null> {
  try {
    const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string };
    return data.title ?? null;
  } catch {
    return null;
  }
}

export async function resolveYouTubeTitleOembed(url: string): Promise<string | null> {
  const results = await Promise.allSettled(
    [
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      `https://noembed.com/embed?url=${encodeURIComponent(url)}`,
    ].map(async (endpoint) => {
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { title?: string; author_name?: string };
      return data.title ? `${data.title} ${data.author_name ?? ''}`.trim() : null;
    }),
  );
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) {
      return r.value;
    }
  }
  return null;
}

async function tryYtDlpSingleExtract(
  target: string,
  playerClients: string,
  formatSelector = 'bestaudio/bestaudio*/best',
  defaultSearch = 'ytsearch',
  timeoutMs = 10_000,
): Promise<ExtractedTrackInfo | null> {
  const args = [
    '--js-runtimes',
    'node',
    '--remote-components',
    'ejs:github',
    '--dump-single-json',
    '--no-playlist',
    '--quiet',
    '--no-warnings',
    '--no-check-certificate',
    '--socket-timeout',
    '4',
    '--retries',
    '1',
    '--default-search',
    defaultSearch,
    '-f',
    formatSelector,
  ];
  if (defaultSearch !== 'scsearch') {
    args.push('--extractor-args', `youtube:player_client=${playerClients}`);
  }
  args.push(target);

  const info = await runYtDlpJson(args, timeoutMs);

  if (!info) return null;
  const entry = Array.isArray(info.entries) ? info.entries[0] : info;
  if (!entry?.url) return null;

  return {
    title: entry.title || 'Unknown Title',
    webpageUrl: entry.webpage_url || target,
    streamUrl: entry.url,
    duration: Math.floor(entry.duration ?? 0),
    thumbnail: entry.thumbnail ?? null,
    author: entry.uploader || entry.channel || 'Unknown Artist',
    httpHeaders: entry.http_headers ?? null,
    source: defaultSearch === 'scsearch' ? 'soundcloud' : 'youtube',
  };
}

/**
 * Multi-engine track resolver: Lavalink v4 primary (<1s) + fast Node-enabled yt-dlp & SoundCloud fallback.
 */
export async function extractTrackInfo(
  query: string,
  options?: { skipLavalink?: boolean },
): Promise<ExtractedTrackInfo | null> {
  const rawTrimmed = query.trim();
  if (!rawTrimmed) return null;

  // Tier 0: Fast Lavalink v4 resolution (zero local yt-dlp/CPU, datacenter IP immune)
  if (!options?.skipLavalink && lavalinkResolver) {
    try {
      const lavaRes = await lavalinkResolver(rawTrimmed, 1);
      if (lavaRes?.tracks[0]) {
        return lavaRes.tracks[0];
      }
    } catch (err) {
      logger.debug('Music', `Lavalink resolve fallback for "${rawTrimmed}": ${err}`);
    }
  }

  let searchTerm = rawTrimmed;
  if (searchTerm.includes('open.spotify.com/track')) {
    const resolved = await resolveSpotifyTitle(searchTerm);
    if (resolved) {
      searchTerm = resolved;
    }
  }

  if (!/^https?:\/\//i.test(searchTerm)) {
    const hits = await searchYouTubeSongs(searchTerm, 1);
    if (hits[0]?.url?.startsWith('http')) {
      searchTerm = hits[0].url;
    } else {
      searchTerm = `ytsearch1:${searchTerm} official audio`;
    }
  }

  // Tier 1: Fast primary yt-dlp with Node JS runtime
  let track = await tryYtDlpSingleExtract(
    searchTerm,
    'tv_samsung,android_vr,visionos,android,mweb,web',
    'bestaudio/bestaudio*/best',
    'ytsearch',
    10_000,
  );
  if (track) return track;

  // Tier 2: Resolve title cleanly for SoundCloud + YTM alternate race (never hangs 72s on blocked IPs)
  const isYtUrl = searchTerm.includes('youtube.com/watch') || searchTerm.includes('youtu.be/');
  let fallbackQuery = searchTerm.replace(/https?:\/\/\S+/g, '').trim();
  if (isYtUrl) {
    const oembedTitle = await resolveYouTubeTitleOembed(searchTerm);
    if (oembedTitle) {
      fallbackQuery = oembedTitle;
    }
  }
  if (!fallbackQuery) {
    fallbackQuery = rawTrimmed.replace(/https?:\/\/\S+/g, '').trim();
  }

  if (fallbackQuery) {
    const scFallbackPromise = tryYtDlpSingleExtract(
      `scsearch1:${fallbackQuery}`,
      'web',
      'bestaudio/best',
      'scsearch',
      8_000,
    );
    const ytAltPromise = (async () => {
      const hits = await searchYouTubeSongs(fallbackQuery, 1);
      const targetUrl = hits[0]?.url || `ytsearch1:${fallbackQuery} audio`;
      return tryYtDlpSingleExtract(
        targetUrl,
        'ios,android,mweb,tv_embedded',
        'bestaudio/best',
        'ytsearch',
        8_000,
      );
    })();

    const [ytAlt, scFallback] = await Promise.all([ytAltPromise, scFallbackPromise]);
    track = ytAlt ?? scFallback;
    if (track) return track;
  }

  logger.error('Music', `Could not extract audio for "${query}" across all extraction tiers.`);
  return null;
}

export async function extractTracksInfo(
  query: string,
  maxPlaylistItems = 50,
): Promise<{ tracks: ExtractedTrackInfo[]; playlistTitle: string | null }> {
  let cleanQ = query.trim();
  if (!cleanQ) {
    return { tracks: [], playlistTitle: null };
  }

  // Tier 0: Fast Lavalink v4 extraction (supports YouTube, YTM, Spotify, SoundCloud & full playlists in ~0.8s)
  if (lavalinkResolver) {
    try {
      const lavaRes = await lavalinkResolver(cleanQ, maxPlaylistItems);
      if (lavaRes && lavaRes.tracks.length > 0) {
        return lavaRes;
      }
    } catch (err) {
      logger.debug('Music', `Lavalink extractTracks fallback for "${cleanQ}": ${err}`);
    }
  }

  const isYtPlaylist =
    cleanQ.includes('youtube.com/playlist') ||
    (cleanQ.includes('list=') && cleanQ.includes('watch'));

  if (isYtPlaylist) {
    const info = await runYtDlpJson(
      [
        '--js-runtimes',
        'node',
        '--remote-components',
        'ejs:github',
        '--dump-single-json',
        '--flat-playlist',
        '--yes-playlist',
        '--quiet',
        '--no-warnings',
        '--no-check-certificate',
        cleanQ,
      ],
      12_000,
    );
    if (info && Array.isArray(info.entries) && info.entries.length > 0) {
      const plTitle = info.title || 'YouTube Playlist';
      const tracks: ExtractedTrackInfo[] = [];
      for (const entry of info.entries.slice(0, maxPlaylistItems)) {
        if (!entry) continue;
        let vidUrl =
          entry.url ||
          (entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : undefined);
        if (!vidUrl) continue;
        if (!vidUrl.startsWith('http')) {
          vidUrl = `https://www.youtube.com/watch?v=${vidUrl}`;
        }
        tracks.push({
          title: entry.title || 'Track',
          webpageUrl: vidUrl,
          streamUrl: '',
          duration: Math.floor(entry.duration ?? 0),
          thumbnail:
            entry.thumbnail || (entry.id ? `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg` : null),
          author: entry.uploader || entry.channel || info.uploader || 'YouTube Playlist',
          httpHeaders: null,
          source: 'playlist',
        });
      }
      if (tracks.length > 0) {
        return { tracks, playlistTitle: plTitle };
      }
    }
  }

  if (cleanQ.includes('open.spotify.com/album') || cleanQ.includes('open.spotify.com/playlist')) {
    const resolved = await resolveSpotifyTitle(cleanQ);
    if (resolved) {
      cleanQ = resolved;
    }
  }

  const single = await extractTrackInfo(cleanQ);
  return single ? { tracks: [single], playlistTitle: null } : { tracks: [], playlistTitle: null };
}

export async function resolveDeferredStream(
  track: ExtractedTrackInfo,
  options?: { skipLavalink?: boolean },
): Promise<boolean> {
  if (!options?.skipLavalink && (track.streamUrl || track.lavalinkEncoded)) {
    return true;
  }
  if (options?.skipLavalink && track.streamUrl && !track.lavalinkEncoded) {
    return true;
  }
  const fresh = await extractTrackInfo(track.webpageUrl, {
    skipLavalink: options?.skipLavalink,
  });
  if (!fresh || (!fresh.streamUrl && !fresh.lavalinkEncoded)) {
    return false;
  }
  track.streamUrl = fresh.streamUrl;
  track.httpHeaders = fresh.httpHeaders;
  if (fresh.lavalinkEncoded) track.lavalinkEncoded = fresh.lavalinkEncoded;
  if (fresh.lavalinkNodeName) track.lavalinkNodeName = fresh.lavalinkNodeName;
  if (!track.thumbnail && fresh.thumbnail) track.thumbnail = fresh.thumbnail;
  if (track.duration <= 0 && fresh.duration > 0) track.duration = fresh.duration;
  if (track.author === 'Unknown Artist' && fresh.author) track.author = fresh.author;
  return true;
}

/**
 * Multi-source high-accuracy lyrics resolver (LRCLIB exact -> LRCLIB search -> Lyrics.ovh).
 */
export async function fetchLyrics(artist: string, song: string): Promise<string | null> {
  const headers = { 'User-Agent': 'SANU/2.0 (DiscordBot; MusicEngine)' };

  try {
    const url = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(song)}`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { plainLyrics?: string; syncedLyrics?: string };
      const plain = data.plainLyrics || data.syncedLyrics;
      if (plain && plain.trim().length > 30) {
        return plain.trim();
      }
    }
  } catch {
    // Fallback below.
  }

  try {
    const queryStr = `${artist} ${song}`.trim();
    const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(queryStr)}`, {
      headers,
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const hits = (await res.json()) as Array<{ plainLyrics?: string; syncedLyrics?: string }>;
      if (Array.isArray(hits)) {
        for (const hit of hits.slice(0, 3)) {
          const plain = hit.plainLyrics || hit.syncedLyrics;
          if (plain && plain.trim().length > 30) {
            return plain.trim();
          }
        }
      }
    }
  } catch {
    // Fallback below.
  }

  try {
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(song)}`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { lyrics?: string };
      if (data.lyrics && data.lyrics.trim().length > 30) {
        return data.lyrics.trim();
      }
    }
  } catch {
    // All sources exhausted.
  }

  return null;
}

export function resolveRandomQuery(rawQuery: string): {
  query: string;
  isRandom: boolean;
  label: string;
} {
  let cleanQ = rawQuery.trim();
  const low = cleanQ.toLowerCase();

  if (cleanQ.startsWith('random:')) {
    const parts = cleanQ.split(':');
    const label = parts.length >= 3 ? parts[1]! : 'Surprise Track';
    const query = parts.length >= 3 ? parts.slice(2).join(':') : parts[parts.length - 1]!;
    return { query, isRandom: true, label };
  }

  const allSongs = Object.values(RANDOM_GENRES).flat();
  if (['random', 'shuffle', 'surprise', 'any', 'random song', 'mix', 'random music'].includes(low)) {
    const pick = allSongs[Math.floor(Math.random() * allSongs.length)]!;
    return { query: pick, isRandom: true, label: 'Surprise Mix' };
  }

  if (low.startsWith('random ') || low.startsWith('surprise ')) {
    const subGenre = low.split(/\s+/, 2)[1]?.trim() ?? '';
    const pool = RANDOM_GENRES[subGenre];
    if (pool && pool.length > 0) {
      const pick = pool[Math.floor(Math.random() * pool.length)]!;
      return {
        query: pick,
        isRandom: true,
        label: subGenre.charAt(0).toUpperCase() + subGenre.slice(1),
      };
    }
    const pick = allSongs[Math.floor(Math.random() * allSongs.length)]!;
    return { query: pick, isRandom: true, label: 'Surprise Mix' };
  }

  return { query: cleanQ, isRandom: false, label: '' };
}
