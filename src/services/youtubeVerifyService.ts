import { createHash } from 'node:crypto';
import { isValidHttpUrl } from '../utils/validation.js';
import { logger } from '../utils/logger.js';

export interface YouTubeVerifyTarget {
  readonly channelName: string;
  readonly channelHandle: string;
  readonly channelUrl?: string | null;
}

export interface ScreenshotAttachmentInput {
  readonly url: string;
  readonly contentType?: string | null;
  readonly filename?: string | null;
  readonly size?: number | null;
}

export interface DownloadedScreenshot {
  readonly buffer: Buffer;
  readonly mimeType: string;
  readonly sha256: string;
  readonly filename: string;
}

export type YouTubeVerifyVerdict = 'verified' | 'rejected' | 'needs_staff';

export interface YouTubeVerifyResult {
  readonly verdict: YouTubeVerifyVerdict;
  readonly confidence: number;
  readonly reason: string;
  readonly screenshotHash: string | null;
  readonly matchedChannel?: string | null;
  readonly modelUsed?: string | null;
}

export type FetchLike = typeof fetch;

const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024; // 10 MB

const GEMINI_VISION_MODELS = [
  'gemini-2.5-flash',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-2.0-flash',
] as const;

export function detectImageMimeType(
  buffer: Buffer,
  contentType?: string | null,
  filename?: string | null,
): string | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF89a' ||
      buffer.subarray(0, 6).toString('ascii') === 'GIF87a')
  ) {
    return 'image/gif';
  }

  const lowerType = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (lowerType.startsWith('image/')) {
    return lowerType;
  }

  const lowerName = (filename ?? '').toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  return null;
}

export async function downloadAndHashScreenshot(
  attachment: ScreenshotAttachmentInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; data: DownloadedScreenshot } | { ok: false; reason: string }> {
  if (!isValidHttpUrl(attachment.url)) {
    return { ok: false, reason: 'Invalid image attachment URL.' };
  }

  if (attachment.size && attachment.size > MAX_SCREENSHOT_BYTES) {
    return { ok: false, reason: 'Screenshot file exceeds 10 MB limit. Upload a standard screenshot.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetchImpl(attachment.url, { signal: controller.signal });
    if (!response.ok) {
      return { ok: false, reason: `Could not download screenshot image (HTTP ${response.status}).` };
    }

    const arrayBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.byteLength === 0) {
      return { ok: false, reason: 'Uploaded image file is empty.' };
    }
    if (buffer.byteLength > MAX_SCREENSHOT_BYTES) {
      return { ok: false, reason: 'Screenshot file exceeds 10 MB limit.' };
    }

    const mimeType = detectImageMimeType(
      buffer,
      response.headers.get('content-type') ?? attachment.contentType,
      attachment.filename,
    );
    if (!mimeType) {
      return {
        ok: false,
        reason: 'File does not appear to be a PNG, JPG, or WEBP screenshot image.',
      };
    }

    const sha256 = createHash('sha256').update(buffer).digest('hex');
    return {
      ok: true,
      data: {
        buffer,
        mimeType,
        sha256,
        filename: attachment.filename ?? 'screenshot.png',
      },
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Download timed out';
    return { ok: false, reason: `Failed downloading screenshot: ${msg}` };
  } finally {
    clearTimeout(timeout);
  }
}

interface RawGeminiJson {
  verdict?: string;
  confidence?: number;
  is_youtube_ui?: boolean;
  matches_target_channel?: boolean;
  shows_subscribed?: boolean;
  detected_channel?: string;
  reason?: string;
}

function buildVisionPrompt(target: YouTubeVerifyTarget): string {
  return [
    'You are a strict giveaway verification moderator inspecting a Discord user screenshot.',
    `Target YouTube Channel Name: "${target.channelName}"`,
    `Target YouTube Handle: "${target.channelHandle}"`,
    target.channelUrl ? `Target YouTube URL: "${target.channelUrl}"` : null,
    '',
    'Inspect the screenshot carefully and verify ALL three criteria:',
    '1. is_youtube_ui: Is this clearly a genuine YouTube webpage or YouTube mobile app UI (not an unrelated desktop app, fake text note, or cropped blank image)?',
    `2. matches_target_channel: Does the screenshot clearly display the target channel "${target.channelName}" or "${target.channelHandle}" (either as the main channel header/URL/video creator OR highlighted under the user's Subscriptions list on YouTube)? Case-insensitive match is fine.`,
    '3. shows_subscribed: Does the subscribe button clearly show a subscribed state ("Subscribed" / bell icon / localized equivalent such as "Suscrito", "Abone olundu", "सदस्यता ली") OR clearly appear in their active Subscriptions section while viewing the channel? IMPORTANT: If the button clearly says "Subscribe" (unsubscribed), set shows_subscribed = false and verdict = "rejected".',
    '',
    'Rules:',
    '- Return JSON matching this exact schema:',
    '{"verdict":"verified"|"rejected"|"needs_staff","confidence":0-100,"is_youtube_ui":boolean,"matches_target_channel":boolean,"shows_subscribed":boolean,"detected_channel":string,"reason":string}',
    '- Set verdict="verified" ONLY if is_youtube_ui=true AND matches_target_channel=true AND shows_subscribed=true AND image looks authentic.',
    '- Set verdict="rejected" if the image shows unsubscribed "Subscribe" button, shows a completely different YouTube channel, or is not a YouTube screenshot.',
    '- Set verdict="needs_staff" ONLY if the image is blurry, cropped, too dark/uncertain, or you cannot confidently tell.',
    '- Keep "reason" concise (1 short sentence).',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function extractGeminiJson(text: string): RawGeminiJson | null {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as RawGeminiJson;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as RawGeminiJson;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function discoverFlashModel(
  apiKey: string,
  fetchImpl: FetchLike,
): Promise<string | null> {
  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const candidates = (data.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter((name) => name.includes('gemini') && name.includes('flash') && !name.includes('thinking'));
    return candidates[0] ?? null;
  } catch {
    return null;
  }
}

export async function analyzeScreenshotWithGemini(input: {
  readonly apiKey: string | null | undefined;
  readonly image: DownloadedScreenshot;
  readonly target: YouTubeVerifyTarget;
  readonly fetchImpl?: FetchLike;
}): Promise<YouTubeVerifyResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const trimmedKey = input.apiKey?.trim() || '';

  if (!trimmedKey) {
    return {
      verdict: 'needs_staff',
      confidence: 0,
      reason: 'Google AI (Gemini) API key is not configured yet — queued for quick Staff approval.',
      screenshotHash: input.image.sha256,
    };
  }

  const prompt = buildVisionPrompt(input.target);
  const requestBody = JSON.stringify({
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: input.image.mimeType,
              data: input.image.buffer.toString('base64'),
            },
          },
          { text: prompt },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 320,
      responseMimeType: 'application/json',
    },
  });

  const triedModels: string[] = [];
  let candidateList: string[] = [...GEMINI_VISION_MODELS];

  for (let i = 0; i < candidateList.length; i += 1) {
    const model = candidateList[i]!;
    if (triedModels.includes(model)) continue;
    triedModels.push(model);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(trimmedKey)}`;
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      });

      if (response.status === 404) {
        if (i === candidateList.length - 1) {
          const discovered = await discoverFlashModel(trimmedKey, fetchImpl);
          if (discovered && !triedModels.includes(discovered)) {
            candidateList = [...candidateList, discovered];
          }
        }
        continue;
      }

      if (response.status === 429) {
        return {
          verdict: 'needs_staff',
          confidence: 0,
          reason: 'Google AI free-tier rate limit reached right now — queued for Staff manual verification.',
          screenshotHash: input.image.sha256,
          modelUsed: model,
        };
      }

      if (response.status === 400 || response.status === 401 || response.status === 403) {
        const errText = await response.text().catch(() => '');
        logger.warn('YouTubeVerify', `Gemini API auth/request error (${response.status}): ${errText.slice(0, 200)}`);
        return {
          verdict: 'needs_staff',
          confidence: 0,
          reason: `Google AI API key needs checking (HTTP ${response.status}) — queued for Staff verification.`,
          screenshotHash: input.image.sha256,
          modelUsed: model,
        };
      }

      if (!response.ok) {
        return {
          verdict: 'needs_staff',
          confidence: 0,
          reason: `AI verification temporarily unavailable (HTTP ${response.status}) — queued for Staff review.`,
          screenshotHash: input.image.sha256,
          modelUsed: model,
        };
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText = payload.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      const parsed = extractGeminiJson(rawText);

      if (!parsed) {
        return {
          verdict: 'needs_staff',
          confidence: 0,
          reason: 'AI response could not be parsed cleanly — queued for Staff confirmation.',
          screenshotHash: input.image.sha256,
          modelUsed: model,
        };
      }

      const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence ?? 0))));
      const matchedChannel = typeof parsed.detected_channel === 'string' ? parsed.detected_channel.slice(0, 80) : null;
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim().length > 0
          ? parsed.reason.trim().slice(0, 280)
          : 'Inspection complete.';

      if (
        parsed.verdict === 'verified' &&
        parsed.is_youtube_ui === true &&
        parsed.matches_target_channel === true &&
        parsed.shows_subscribed === true &&
        confidence >= 70
      ) {
        return {
          verdict: 'verified',
          confidence,
          reason,
          screenshotHash: input.image.sha256,
          matchedChannel,
          modelUsed: model,
        };
      }

      if (parsed.verdict === 'rejected' && confidence >= 65) {
        return {
          verdict: 'rejected',
          confidence,
          reason,
          screenshotHash: input.image.sha256,
          matchedChannel,
          modelUsed: model,
        };
      }

      return {
        verdict: 'needs_staff',
        confidence,
        reason: `${reason} (Sent to Staff for double-check.)`.slice(0, 280),
        screenshotHash: input.image.sha256,
        matchedChannel,
        modelUsed: model,
      };
    } catch (error) {
      logger.warn('YouTubeVerify', `Gemini model ${model} call failed`, error);
      return {
        verdict: 'needs_staff',
        confidence: 0,
        reason: 'AI check timed out — Staff can approve your screenshot with one click.',
        screenshotHash: input.image.sha256,
        modelUsed: model,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    verdict: 'needs_staff',
    confidence: 0,
    reason: 'No compatible Gemini Vision model responded — queued for Staff confirmation.',
    screenshotHash: input.image.sha256,
  };
}

export async function testGeminiApiKey(
  apiKey: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: boolean; model?: string; message: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { ok: false, message: 'No Gemini API key provided.' };
  }

  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(trimmed)}`,
    );
    if (!res.ok) {
      return {
        ok: false,
        message: `Google AI rejected the key (HTTP ${res.status}). Double-check your Gemini API key in Google AI Studio.`,
      };
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const flash = (data.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .find((name) => name.includes('gemini') && name.includes('flash'));
    return {
      ok: true,
      model: flash ?? 'gemini-2.5-flash',
      message: `Connected cleanly to Google AI Studio (${flash ?? 'gemini-flash'} ready).`,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Network error testing Gemini API key.',
    };
  }
}
