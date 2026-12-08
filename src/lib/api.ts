import { MediaAttachment, ChatAttachment, ModelMediaType, ModelModality, ChannelGroup, ReasoningEffort } from '../types';
import { createTinyImageThumbnail, saveTempMediaBlob } from './mediaCache';
import {
  ApiReasoningEffortValue,
  ModelReasoningProfile,
  REASONING_EFFORT_META,
  buildUniversalReasoningSystemPrompt,
  detectModelReasoningProfile,
  isReasoningParamError,
  resolveApiReasoningEffort
} from './reasoning';

export type { ChannelGroup };

const BASE_URLS = [
  'https://scout-ai.pp.ua/v1'
];

export const DEFAULT_SEARCH_URL = 'https://search-engine-el09.onrender.com/search';

export const SCOUT_CHANNEL_META: Record<
  ChannelGroup,
  { label: string; title: string; priceRange: string; markup: string; shortBadge: string }
> = {
  lower: {
    label: 'lower',
    title: 'Канал 1 · lower (Дешеві моделі)',
    priceRange: 'до 120 грн',
    markup: '×2',
    shortBadge: 'lower · ×2',
  },
  medium: {
    label: 'medium',
    title: 'Канал 2 · medium (Середні моделі)',
    priceRange: '120–300 грн',
    markup: '×1.5',
    shortBadge: 'medium · ×1.5',
  },
  high: {
    label: 'high',
    title: 'Канал 3 · high (Дорогі моделі)',
    priceRange: 'від 300 грн',
    markup: '×1.2',
    shortBadge: 'high · ×1.2',
  },
};

export interface Message {
  id: string;
  role: 'user' | 'model';
  text: string;
  searchQueries?: string[];
  readUrls?: string[];
  wikipediaQueries?: string[];
  calculations?: string[];
  youtubeUrls?: string[];
  mediaItems?: MediaAttachment[];
  attachments?: ChatAttachment[];
}

export interface Model {
  id: string;
  name: string;
  modelType?: ModelMediaType;
  supportedEndpoints?: string[];
  supportedParameters?: string[];
  contextLength?: string;
  inputModalities?: ModelModality[];
  outputModalities?: ModelModality[];
  channelGroup?: ChannelGroup;
  channelGroups?: ChannelGroup[];
}

export interface ChatRequestOptions {
  systemPrompt?: string;
  webSearchEnabled?: boolean;
  webReaderEnabled?: boolean;
  wikipediaEnabled?: boolean;
  calculatorEnabled?: boolean;
  youtubeReaderEnabled?: boolean;
  searchUrl?: string;
  onStatusChange?: (status: string | null) => void;
  onSearchQueries?: (queries: string[]) => void;
  onReadUrls?: (urls: string[]) => void;
  onWikipediaQueries?: (queries: string[]) => void;
  onCalculations?: (items: string[]) => void;
  onYoutubeUrls?: (urls: string[]) => void;
  channelGroup?: ChannelGroup | ChannelGroup[];
  attachments?: ChatAttachment[];
  reasoningEffort?: ReasoningEffort;
  reasoningProfile?: ModelReasoningProfile;
  supportedParameters?: string[];
}

export const WEB_SEARCH_TOOL = {
  type: 'function' as const,
  function: {
    name: 'web_search',
    description: 'Пошук актуальної інформації в інтернеті у форматі JSON. Використовуй цей інструмент для пошуку новин, свіжих даних, курсів валют, погоди та будь-яких фактів в інтернеті.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Пошуковий запит (рядок пошуку)'
        }
      },
      required: ['query']
    }
  }
};

export const READ_WEBPAGE_TOOL = {
  type: 'function' as const,
  function: {
    name: 'read_webpage',
    description: 'Читає та повертає повний текстовий вміст веб-сторінки за вказаним URL-посиланням. Обов’язково використовуй цей інструмент, коли користувач просить прочитати новину/статтю, переказати деталі чи розділ із сайту або дає URL (після web_search відкривай найкраще посилання з results через read_webpage).',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Повна адреса веб-сторінки (наприклад, https://example.com/article)'
        }
      },
      required: ['url']
    }
  }
};

export const SEARCH_WIKIPEDIA_TOOL = {
  type: 'function' as const,
  function: {
    name: 'search_wikipedia',
    description: 'Шукає статті у Вікіпедії та повертає їхній короткий текстовий зміст. Використовуй для перевірки фактів, енциклопедичних довідок, біографій, історичних подій, термінів та географії.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Пошуковий запит або назва статті'
        },
        lang: {
          type: 'string',
          description: 'Код мови Вікіпедії (наприклад, "uk" або "en"), за замовчуванням "uk"'
        }
      },
      required: ['query']
    }
  }
};

export const CALCULATE_JS_TOOL = {
  type: 'function' as const,
  function: {
    name: 'calculate_js',
    description: 'Виконує математичні обчислення та невеликі JavaScript-вирази для 100% точності. Використовуй для будь-якої математики, відсотків, податків, розрахунку бюджетів, дат, конвертацій одиниць або обробки масивів чисел замість усного рахунку.',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Математичний вираз або короткий JS-код/функція (наприклад, "(12500 * 0.18) + 450" або "(() => { const items = [120, 340, 55]; return items.reduce((a, b) => a + b, 0) * 1.2; })()")'
        },
        description: {
          type: 'string',
          description: 'Короткий опис того, що саме рахується (наприклад, "Розрахунок суми з ПДВ")'
        }
      },
      required: ['expression']
    }
  }
};

export const READ_YOUTUBE_TOOL = {
  type: 'function' as const,
  function: {
    name: 'read_youtube',
    description: 'Отримує назву, опис та текстовий зміст/субтитри відео з YouTube за посиланням. Використовуй завжди, коли користувач надсилає посилання на YouTube (youtube.com або youtu.be) і просить зробити конспект, переказ, знайти певний момент або відповісти на питання за змістом відео.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Повне посилання на YouTube-відео (наприклад, https://www.youtube.com/watch?v=... або https://youtu.be/...)'
        }
      },
      required: ['url']
    }
  }
};

interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

function createFetchSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Час очікування запиту вичерпано')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}

function getCurrentDateTimeContext() {
  const now = new Date();
  let kyivDateTime = now.toISOString();
  try {
    kyivDateTime = new Intl.DateTimeFormat('uk-UA', {
      timeZone: 'Europe/Kyiv',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(now);
  } catch {}
  return {
    kyivDateTime,
    isoDate: now.toISOString().split('T')[0],
    year: now.getFullYear()
  };
}

function isCurrencyRelatedQuery(query: string): boolean {
  return /(курс|валют|нбу|долар|євро|злотий|злотих|фунт|гривн|usd|eur|pln|gbp|uah|chf|czk|jpy|nbu|exchange|rate)/i.test(query);
}

async function fetchLiveNbuRates(externalSignal?: AbortSignal): Promise<{
  exchangeDate?: string;
  rates: Array<{ code: string; name: string; rate: number }>;
} | null> {
  const { signal, cleanup } = createFetchSignal(6000, externalSignal);
  try {
    const res = await fetch('https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json', {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;

    const priorityCodes = new Set(['USD', 'EUR', 'PLN', 'GBP', 'CHF', 'CZK', 'CAD', 'TRY', 'JPY']);
    const filtered = data
      .filter((item: any) => priorityCodes.has(String(item.cc || '').toUpperCase()))
      .map((item: any) => ({
        code: String(item.cc),
        name: String(item.txt || item.cc),
        rate: Number(item.rate)
      }));

    return {
      exchangeDate: data[0]?.exchangedate,
      rates: filtered.length > 0 ? filtered : data.slice(0, 10).map((item: any) => ({
        code: String(item.cc),
        name: String(item.txt || item.cc),
        rate: Number(item.rate)
      }))
    };
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

async function fetchTargetSearchJson(targetUrl: string, externalSignal?: AbortSignal): Promise<any> {
  // 1. Direct browser fetch (succeeds if the search service sends CORS headers)
  {
    const { signal, cleanup } = createFetchSignal(8000, externalSignal);
    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && contentType.includes('application/json')) {
        return await res.json();
      }
      if (res.ok) {
        const text = await res.text();
        try {
          return JSON.parse(text);
        } catch {}
      }
    } catch (err: any) {
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  // 2. Local Node/Vite backend proxy (/api/web-search) when hosted on a server
  {
    const { signal, cleanup } = createFetchSignal(22000, externalSignal);
    try {
      const proxyRes = await fetch(`/api/web-search?url=${encodeURIComponent(targetUrl)}`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal
      });
      const contentType = (proxyRes.headers.get('content-type') || '').toLowerCase();
      // Ignore static hosting HTML 404/SPA fallback responses (e.g. GitHub Pages)
      if (proxyRes.ok && contentType.includes('application/json')) {
        const parsed = await proxyRes.json();
        if (parsed && !parsed.error) {
          return parsed;
        }
      }
    } catch (err: any) {
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  // 3. CORS-enabled Jina Reader proxy (works on static hosts like GitHub Pages in Telegram Mini App)
  {
    const { signal, cleanup } = createFetchSignal(22000, externalSignal);
    try {
      const jinaRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal
      });
      if (jinaRes.ok) {
        const wrapped = await jinaRes.json();
        const innerContent = wrapped?.data?.content;
        if (typeof innerContent === 'string' && innerContent.trim()) {
          try {
            return JSON.parse(innerContent);
          } catch {
            return { rawContent: innerContent.slice(0, 8000) };
          }
        }
      }
    } catch (err: any) {
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  // 4. Emergency CORS-enabled fallback (DuckDuckGo HTML via Jina + Wikipedia) if custom search endpoint is down
  {
    const urlObj = new URL(targetUrl);
    const q = urlObj.searchParams.get('q') || '';
    if (q) {
      const { signal, cleanup } = createFetchSignal(12000, externalSignal);
      try {
        const ddgRes = await fetch(`https://r.jina.ai/https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
          method: 'GET',
          headers: { 'Accept': 'application/json' },
          signal
        });
        if (ddgRes.ok) {
          const wrapped = await ddgRes.json();
          if (typeof wrapped?.data?.content === 'string' && wrapped.data.content.trim()) {
            return { fallbackSource: 'duckduckgo', rawContent: wrapped.data.content.slice(0, 8000) };
          }
        }
      } catch (err: any) {
        if (externalSignal?.aborted) throw err;
      } finally {
        cleanup();
      }
    }
  }

  throw new Error('Пошуковий сервіс тимчасово недоступний');
}

/**
 * Executes a web search request against the configured search service URL in JSON format.
 * Supports direct fetch, /api/web-search backend proxy, and CORS-enabled static-host proxy fallback,
 * plus live official NBU exchange rate enrichment for currency queries.
 */
export async function executeWebSearch(
  searchUrl: string,
  query: string,
  signal?: AbortSignal,
  includeReaderHint?: boolean
): Promise<string> {
  const cleanBase = (searchUrl || DEFAULT_SEARCH_URL).trim();
  const separator = cleanBase.includes('?') ? '&' : '?';
  const targetUrl = `${cleanBase}${separator}q=${encodeURIComponent(query)}&format=json`;
  const { kyivDateTime, isoDate } = getCurrentDateTimeContext();

  const shouldEnrichNbu = isCurrencyRelatedQuery(query);
  const nbuPromise = shouldEnrichNbu ? fetchLiveNbuRates(signal) : Promise.resolve(null);

  let rawData: any = null;
  let searchError: string | null = null;

  try {
    rawData = await fetchTargetSearchJson(targetUrl, signal);
  } catch (err: any) {
    if (err?.name === 'AbortError' && signal?.aborted) {
      throw err;
    }
    searchError = err?.message || 'мережева помилка';
  }

  const nbuData = await nbuPromise;

  // Format search JSON concisely for optimal LLM context consumption
  try {
    if (rawData && Array.isArray(rawData.results)) {
      const mappedResults = rawData.results.slice(0, 10).map((item: any) => ({
        title: String(item.title || '').slice(0, 160),
        url: item.url || item.link || '',
        content: String(item.content || item.snippet || item.description || '').slice(0, 360),
        ...(item.publishedDate ? { publishedDate: item.publishedDate } : {})
      }));
      const isLowPriorityUrl = (u: string) =>
        /(youtube\.com|youtu\.be|instagram\.com|facebook\.com|tiktok\.com|twitter\.com|x\.com|\/video\/|\/reel\/)/i.test(u);
      const sortedResults = includeReaderHint
        ? [
            ...mappedResults.filter((r: any) => r.url && !isLowPriorityUrl(r.url)),
            ...mappedResults.filter((r: any) => !r.url || isLowPriorityUrl(r.url))
          ]
        : mappedResults;
      const compactResults = sortedResults.slice(0, 6);
      return JSON.stringify({
        query,
        currentDateTime: kyivDateTime,
        isoDate,
        ...(Array.isArray(rawData.answers) && rawData.answers.length > 0 ? { answers: rawData.answers.slice(0, 3) } : {}),
        ...(Array.isArray(rawData.infoboxes) && rawData.infoboxes.length > 0 ? { infoboxes: rawData.infoboxes.slice(0, 2) } : {}),
        ...(nbuData ? { officialNbuRates: nbuData } : {}),
        ...(includeReaderHint && compactResults.length > 0
          ? {
              note: 'Поля content містять лише короткі фрагменти. Щоб прочитати повний текст новини чи статті — виклич read_webpage(url) для текстової статті з results (оминай соцмережі, YouTube та /video/ сторінки; якщо сайт поверне помилку 403/404 — спробуй інше посилання або зроби точніший пошук без зайвих років).'
            }
          : {}),
        results: compactResults
      });
    }

    if (rawData && typeof rawData === 'object') {
      return JSON.stringify({
        query,
        currentDateTime: kyivDateTime,
        isoDate,
        ...(nbuData ? { officialNbuRates: nbuData } : {}),
        ...rawData
      }).slice(0, 12000);
    }

    if (nbuData) {
      return JSON.stringify({
        query,
        currentDateTime: kyivDateTime,
        isoDate,
        officialNbuRates: nbuData,
        results: []
      });
    }

    return JSON.stringify({
      error: `Не вдалося виконати пошук: ${searchError || 'порожня відповідь'}`,
      query,
      currentDateTime: kyivDateTime,
      isoDate
    });
  } catch {
    return JSON.stringify({
      query,
      currentDateTime: kyivDateTime,
      isoDate,
      ...(nbuData ? { officialNbuRates: nbuData } : {}),
      results: []
    });
  }
}

async function fetchWithFallback(path: string, options: RequestInit) {
  let lastError: any = null;
  for (const baseUrl of BASE_URLS) {
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        credentials: 'omit',
        ...options
      });
      if (response.status === 401) {
        const authErr: any = new Error("Невірний API ключ (помилка 401). Перевірте налаштування.");
        authErr.statusCode = 401;
        throw authErr;
      }
      if (response.status === 402) {
        const payErr: any = new Error("Недостатньо коштів на балансі (помилка 402). Поповніть рахунок.");
        payErr.statusCode = 402;
        throw payErr;
      }
      if (!response.ok) {
        let errData: any = null;
        try {
          errData = await response.json();
        } catch {
          errData = await response.text().catch(() => '');
        }
        const err: any = new Error(formatApiError(errData, response.status));
        err.statusCode = response.status;
        err.rawErrorData = errData;
        err.isRateLimit = isRateLimitError(errData, response.status);
        err.isGroupAccess = isGroupAccessError(errData, response.status);
        throw err;
      }
      return await response.json();
    } catch (error: any) {
      console.warn(`Запит не вдався для ${baseUrl}:`, error);
      lastError = error;
      if (
        error?.statusCode === 401 ||
        error?.statusCode === 402 ||
        error?.statusCode === 429 ||
        error?.isRateLimit ||
        error?.isGroupAccess ||
        (error?.message && (error.message.includes("401") || error.message.includes("402")))
      ) {
        throw error;
      }
    }
  }
  throw lastError || new Error("Сервер API тимчасово недоступний");
}

/**
 * Infers whether a New API model is for text chat, image generation, or video generation.
 * Respects explicit admin overrides first, then New API `supported_endpoint_types`, then model ID patterns.
 */
export function inferModelMediaType(
  modelId: string,
  explicitType?: ModelMediaType,
  supportedEndpoints?: string[]
): ModelMediaType {
  if (explicitType === 'image' || explicitType === 'video' || explicitType === 'text') {
    return explicitType;
  }

  const endpoints = Array.isArray(supportedEndpoints)
    ? supportedEndpoints.map((e) => String(e).toLowerCase())
    : [];

  if (endpoints.length > 0) {
    const hasVideoEndpoint = endpoints.some((e) =>
      /(video|openai-video|kling|jimeng|vidu|sora|veo|runway|luma|minimax-video)/.test(e)
    );
    const hasImageEndpoint = endpoints.some((e) =>
      /(image-generation|images|dall-e|midjourney|mj|flux)/.test(e)
    );
    const hasChatEndpoint = endpoints.some((e) =>
      e === 'openai' || e === 'openai-response' || e === 'anthropic' || e === 'gemini'
    );

    if (hasVideoEndpoint && !hasChatEndpoint) return 'video';
    if (hasImageEndpoint && !hasChatEndpoint) return 'image';
  }

  const id = (modelId || '').toLowerCase();
  if (
    /(sora|veo|kling|runway|gen-?[34]|luma|dream-?machine|pika|hailuo|minimax-?video|wanx?|seedance|vidu|jimeng|cogvideo|hunyuan-?video|grok-?(?:imagine-)?video)/i.test(
      id
    )
  ) {
    return 'video';
  }
  if (
    /(dall-?e|gpt-image|gpt-4o-image|imagen|flux|sdxl|sd3|stable-diffusion|midjourney|mj-|ideogram|recraft|seedream|kolors|qwen-?image|grok-?2-?image|grok-?imagine|nano-?banana|gemini-[^/]*-image)/i.test(
      id
    )
  ) {
    return 'image';
  }

  return 'text';
}

export async function fetchModels(apiKey: string): Promise<Model[]> {
  try {
    const data = await fetchWithFallback('/models', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      }
    });
    
    if (data && data.data) {
      const parseModalities = (arr: unknown): ModelModality[] | undefined => {
        if (!Array.isArray(arr)) return undefined;
        const out: ModelModality[] = [];
        for (const item of arr) {
          const val = String(item || '').trim().toLowerCase();
          let mapped: ModelModality | null = null;
          if (val === 'text' || val === 'txt') mapped = 'text';
          else if (val === 'image' || val === 'images' || val === 'vision') mapped = 'image';
          else if (val === 'file' || val === 'files' || val === 'pdf' || val === 'document') mapped = 'file';
          else if (val === 'audio' || val === 'speech') mapped = 'audio';
          else if (val === 'video' || val === 'videos') mapped = 'video';
          if (mapped && !out.includes(mapped)) out.push(mapped);
        }
        return out.length > 0 ? out : undefined;
      };

      return data.data.map((m: any) => {
        const endpoints = Array.isArray(m.supported_endpoint_types)
          ? m.supported_endpoint_types.map(String)
          : undefined;
        const supportedParameters = Array.isArray(m.supported_parameters)
          ? m.supported_parameters.map(String)
          : undefined;
        const rawCtx = m.context_length ?? m.max_context_length ?? m.context_window;
        const contextLength = rawCtx ? String(rawCtx) : undefined;
        const inputModalities = parseModalities(m.architecture?.input_modalities ?? m.input_modalities);
        const outputModalities = parseModalities(m.architecture?.output_modalities ?? m.output_modalities);

        return {
          id: m.id,
          name: m.id,
          supportedEndpoints: endpoints,
          ...(supportedParameters && supportedParameters.length > 0 ? { supportedParameters } : {}),
          modelType: inferModelMediaType(m.id, undefined, endpoints),
          contextLength,
          inputModalities,
          outputModalities,
        };
      });
    }
    return [];
  } catch (error) {
    console.error("Помилка завантаження моделей:", error);
    throw error;
  }
}

export interface ChannelSyncStat {
  count: number;
  ok: boolean;
  error?: string;
}

export function getSavedAdminChannelKeys(): Record<ChannelGroup, string> {
  if (typeof window === 'undefined') {
    return { lower: '', medium: '', high: '' };
  }
  try {
    const lower =
      localStorage.getItem('adminApiKeyLower') ||
      localStorage.getItem('adminApiKey') ||
      localStorage.getItem('app_api_key') ||
      '';
    const medium = localStorage.getItem('adminApiKeyMedium') || '';
    const high = localStorage.getItem('adminApiKeyHigh') || '';
    return { lower, medium, high };
  } catch {
    return { lower: '', medium: '', high: '' };
  }
}

export function saveAdminChannelKeys(keys: Record<ChannelGroup, string>): void {
  if (typeof window === 'undefined') return;
  try {
    const lower = (keys.lower || '').trim();
    const medium = (keys.medium || '').trim();
    const high = (keys.high || '').trim();
    localStorage.setItem('adminApiKeyLower', lower);
    localStorage.setItem('adminApiKey', lower); // backwards compatibility
    localStorage.setItem('adminApiKeyMedium', medium);
    localStorage.setItem('adminApiKeyHigh', high);
  } catch (e) {
    console.warn('Could not persist admin channel keys:', e);
  }
}

const modelChannelRegistry = new Map<string, ChannelGroup[]>();
const modelChannelLowerRegistry = new Map<string, ChannelGroup[]>();

function registerModelChannels(modelId: string, groups?: ChannelGroup[]) {
  if (!modelId || !groups || groups.length === 0) return;
  const existing = modelChannelRegistry.get(modelId) || [];
  const merged = Array.from(new Set<ChannelGroup>([...existing, ...groups]));
  modelChannelRegistry.set(modelId, merged);
  modelChannelLowerRegistry.set(modelId.toLowerCase(), merged);
}

export function getSavedUserChannelKeys(): Record<ChannelGroup, string> {
  if (typeof window === 'undefined') {
    return { lower: '', medium: '', high: '' };
  }
  try {
    return {
      lower: localStorage.getItem('userApiKeyLower') || '',
      medium: localStorage.getItem('userApiKeyMedium') || '',
      high: localStorage.getItem('userApiKeyHigh') || '',
    };
  } catch {
    return { lower: '', medium: '', high: '' };
  }
}

export function saveUserChannelKeys(keys: Partial<Record<ChannelGroup, string>>): void {
  if (typeof window === 'undefined') return;
  try {
    if (keys.lower !== undefined) localStorage.setItem('userApiKeyLower', (keys.lower || '').trim());
    if (keys.medium !== undefined) localStorage.setItem('userApiKeyMedium', (keys.medium || '').trim());
    if (keys.high !== undefined) localStorage.setItem('userApiKeyHigh', (keys.high || '').trim());
  } catch (e) {
    console.warn('Could not persist user channel keys:', e);
  }
}

export function getEffectivePrimaryApiKey(primaryApiKey?: string): string {
  const direct = (primaryApiKey || '').trim();
  if (direct) return direct;
  const userCh = getSavedUserChannelKeys();
  if (userCh.lower.trim()) return userCh.lower.trim();
  if (userCh.medium.trim()) return userCh.medium.trim();
  if (userCh.high.trim()) return userCh.high.trim();
  return '';
}

export function getCandidateApiKeysForModel(
  primaryApiKey: string,
  modelId: string,
  preferredGroup?: ChannelGroup | ChannelGroup[]
): string[] {
  // Strictly use ONLY the user's own keys (never admin channel keys) so billing always charges the user.
  const primary = (primaryApiKey || '').trim();
  const userCh = getSavedUserChannelKeys();

  const explicitGroups = Array.isArray(preferredGroup)
    ? preferredGroup
    : preferredGroup
      ? [preferredGroup]
      : [];
  const cachedGroups =
    modelChannelRegistry.get(modelId) ||
    modelChannelLowerRegistry.get((modelId || '').toLowerCase()) ||
    [];
  const targetGroups = Array.from(new Set<ChannelGroup>([...explicitGroups, ...cachedGroups]));

  const userSpecificKeySet = new Set<string>(
    [userCh.lower, userCh.medium, userCh.high]
      .map((k) => (k || '').trim())
      .filter(Boolean)
  );

  const primaryChannelMatchesTarget =
    targetGroups.length > 0 &&
    targetGroups.some((g) => userCh[g] && userCh[g].trim() === primary);

  const primaryIsKnownUserChannelKey = Boolean(primary && userSpecificKeySet.has(primary));

  const candidates: string[] = [];
  const pushUnique = (k?: string) => {
    const clean = (k || '').trim();
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  // Prioritize the user's matching channel key if primary is explicitly one of the user's other single-channel keys
  const preferTargetFirst =
    targetGroups.length > 0 &&
    primaryIsKnownUserChannelKey &&
    !primaryChannelMatchesTarget;

  if (!preferTargetFirst) {
    pushUnique(primary);
  }

  for (const g of targetGroups) {
    pushUnique(userCh[g]);
  }

  if (preferTargetFirst) {
    pushUnique(primary);
  }

  const allOrder: ChannelGroup[] = ['lower', 'medium', 'high'];
  for (const g of allOrder) {
    pushUnique(userCh[g]);
  }

  return candidates;
}

export function mergeChannelModels(
  batches: Array<{ group?: ChannelGroup; models: Model[] }>
): Model[] {
  const byId = new Map<string, Model>();

  for (const batch of batches) {
    for (const m of batch.models) {
      if (!m?.id) continue;
      const existing = byId.get(m.id);
      const groupTag = batch.group || m.channelGroup;
      const incomingGroups: ChannelGroup[] = Array.from(
        new Set([
          ...(m.channelGroups || []),
          ...(groupTag ? [groupTag] : [])
        ])
      );
      registerModelChannels(m.id, incomingGroups);

      if (!existing) {
        byId.set(m.id, {
          ...m,
          ...(groupTag ? { channelGroup: groupTag } : {}),
          ...(incomingGroups.length > 0 ? { channelGroups: incomingGroups } : {})
        });
      } else {
        const mergedGroups: ChannelGroup[] = Array.from(
          new Set([
            ...(existing.channelGroups || (existing.channelGroup ? [existing.channelGroup] : [])),
            ...incomingGroups
          ])
        );
        const mergedEndpoints = Array.from(
          new Set([...(existing.supportedEndpoints || []), ...(m.supportedEndpoints || [])])
        );
        const mergedParams = Array.from(
          new Set([...(existing.supportedParameters || []), ...(m.supportedParameters || [])])
        );
        const mergedInputs = Array.from(
          new Set([...(existing.inputModalities || []), ...(m.inputModalities || [])])
        );
        const mergedOutputs = Array.from(
          new Set([...(existing.outputModalities || []), ...(m.outputModalities || [])])
        );

        byId.set(m.id, {
          ...existing,
          ...m,
          supportedEndpoints: mergedEndpoints.length > 0 ? mergedEndpoints : undefined,
          supportedParameters: mergedParams.length > 0 ? mergedParams : undefined,
          inputModalities: mergedInputs.length > 0 ? mergedInputs : undefined,
          outputModalities: mergedOutputs.length > 0 ? mergedOutputs : undefined,
          contextLength: existing.contextLength || m.contextLength,
          channelGroup: existing.channelGroup || groupTag,
          ...(mergedGroups.length > 0 ? { channelGroups: mergedGroups } : {})
        });
      }
    }
  }

  return Array.from(byId.values());
}

/**
 * Fetches /v1/models sequentially with gentle spacing across configured scout-ai.pp.ua channels
 * (lower, medium, high), deduplicating identical keys to avoid tripping server 429 rate limits.
 */
export async function fetchModelsFromChannels(
  keys: Partial<Record<ChannelGroup, string>>
): Promise<{
  models: Model[];
  perChannel: Partial<Record<ChannelGroup, ChannelSyncStat>>;
}> {
  const order: ChannelGroup[] = ['lower', 'medium', 'high'];
  const activeEntries = order
    .map((group) => ({ group, apiKey: (keys[group] || '').trim() }))
    .filter((entry) => Boolean(entry.apiKey));

  if (activeEntries.length === 0) {
    return { models: [], perChannel: {} };
  }

  const perChannel: Partial<Record<ChannelGroup, ChannelSyncStat>> = {};
  const successfulBatches: Array<{ group: ChannelGroup; models: Model[] }> = [];
  const keyCache = new Map<string, Model[]>();
  let firstError: Error | null = null;
  let rateLimited = false;

  for (let idx = 0; idx < activeEntries.length; idx++) {
    const entry = activeEntries[idx];

    if (keyCache.has(entry.apiKey)) {
      const cached = keyCache.get(entry.apiKey)!;
      perChannel[entry.group] = { count: cached.length, ok: true };
      successfulBatches.push({ group: entry.group, models: cached });
      continue;
    }

    if (rateLimited) {
      perChannel[entry.group] = { count: 0, ok: false, error: 'Тимчасове обмеження запитів (429)' };
      continue;
    }

    if (idx > 0) {
      await sleepWithAbort(180);
    }

    try {
      const models = await fetchModels(entry.apiKey);
      keyCache.set(entry.apiKey, models);
      perChannel[entry.group] = { count: models.length, ok: true };
      successfulBatches.push({ group: entry.group, models });
    } catch (err: any) {
      const msg = err?.message || 'Помилка завантаження';
      perChannel[entry.group] = { count: 0, ok: false, error: msg };
      if (!firstError) {
        firstError = err instanceof Error ? err : new Error(msg);
      }
      if (err?.statusCode === 429 || err?.isRateLimit || /429|перевантажена/i.test(msg)) {
        rateLimited = true;
      }
    }
  }

  if (successfulBatches.length === 0 && firstError) {
    throw firstError;
  }

  return {
    models: mergeChannelModels(successfulBatches),
    perChannel
  };
}

export const SCOUT_QUOTA_PER_UNIT = 500000;
export const SCOUT_UAH_EXCHANGE_RATE = 44.37;

export interface ApiBalanceInfo {
  remainingUsd: number | null;
  remainingUah: number | null;
  usedUsd?: number;
  usedUah?: number;
  source: 'user_quota' | 'subscription' | 'token_quota' | 'usage_only';
  updatedAt: number;
}

/**
 * Fetches live remaining balance for a personal API key from scout-ai.pp.ua (New API).
 * Note: New API /api/usage/token/ returns raw internal quota units (500,000 = $1 USD).
 * When a token has unlimited_quota enabled, that only disables the per-key cap ("fuse")
 * so requests draw directly from the user's real account balance (d.user_quota.total_available).
 * Never fires extra requests if 429 rate limit is returned.
 */
export async function fetchApiBalance(apiKey: string): Promise<ApiBalanceInfo | null> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) return null;

  const baseRoot = BASE_URLS[0].replace(/\/v1\/?$/, '');
  const authHeaders = {
    'Authorization': `Bearer ${cleanKey}`,
    'Accept': 'application/json'
  };

  const quotaToUsd = (quota: number) => Math.max(0, quota / SCOUT_QUOTA_PER_UNIT);
  const usdToUah = (usd: number) => Math.max(0, usd * SCOUT_UAH_EXCHANGE_RATE);

  const fetchOpenAiStyleBilling = async (): Promise<{
    remainingUsd: number | null;
    usedUsd: number;
  } | null> => {
    const subRes = await fetch(`${baseRoot}/v1/dashboard/billing/subscription`, {
      method: 'GET',
      credentials: 'omit',
      headers: authHeaders
    });
    if (subRes.status === 401) {
      throw new Error('Невірний API ключ');
    }
    if (subRes.status === 429) {
      const rlErr: any = new Error('Ліміт запитів (429)');
      rlErr.statusCode = 429;
      throw rlErr;
    }
    if (!subRes.ok) return null;

    const subData = await subRes.json();
    if (subData?.error) return null;

    const hardLimit = Number(subData?.hard_limit_usd ?? subData?.system_hard_limit_usd);
    if (!Number.isFinite(hardLimit)) return null;

    // 100000000 is New API's sentinel when token.UnlimitedQuota hides account balance here
    if (hardLimit >= 10000000) {
      return {
        remainingUsd: null,
        usedUsd: 0
      };
    }

    const end = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const start = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const fmt = (d: Date) => d.toISOString().split('T')[0];

    let usedUsd = 0;
    try {
      const usageRes = await fetch(
        `${baseRoot}/v1/dashboard/billing/usage?start_date=${fmt(start)}&end_date=${fmt(end)}`,
        { method: 'GET', credentials: 'omit', headers: authHeaders }
      );
      if (usageRes.ok) {
        const usageData = await usageRes.json();
        const totalCents = Number(usageData?.total_usage);
        if (Number.isFinite(totalCents)) {
          usedUsd = Math.max(0, totalCents / 100);
        }
      }
    } catch {}

    return {
      remainingUsd: Math.max(0, hardLimit - usedUsd),
      usedUsd
    };
  };

  // 1. Primary: New API /api/usage/token/ (CORS-enabled, TokenAuthReadOnly)
  try {
    const res = await fetch(`${baseRoot}/api/usage/token/`, {
      method: 'GET',
      credentials: 'omit',
      headers: authHeaders
    });
    if (res.status === 401) {
      throw new Error('Невірний API ключ');
    }
    if (res.status === 429) {
      const rlErr: any = new Error('Ліміт запитів (429)');
      rlErr.statusCode = 429;
      throw rlErr;
    }
    if (res.ok) {
      const json = await res.json();
      const d = json?.data ?? json;

      const userAvailRaw = Number(d?.user_quota?.total_available);
      const userUsedRaw = Number(d?.user_quota?.total_used);
      const tokenAvailRaw = Number(d?.total_available);
      const tokenUsedRaw = Number(d?.total_used ?? 0);
      const isUnlimitedFlag = Boolean(d?.unlimited_quota);

      const usedUsd = Number.isFinite(userUsedRaw)
        ? quotaToUsd(userUsedRaw)
        : (Number.isFinite(tokenUsedRaw) ? quotaToUsd(tokenUsedRaw) : 0);

      // Prefer user_quota.total_available — real account balance even when token has unlimited_quota=true
      if (d?.user_quota && Number.isFinite(userAvailRaw)) {
        const remainingUsd = quotaToUsd(userAvailRaw);
        return {
          remainingUsd,
          remainingUah: usdToUah(remainingUsd),
          usedUsd,
          usedUah: usdToUah(usedUsd),
          source: 'user_quota',
          updatedAt: Date.now()
        };
      }

      // If key has a finite token cap and user_quota wasn't exposed
      if (!isUnlimitedFlag && Number.isFinite(tokenAvailRaw)) {
        const remainingUsd = quotaToUsd(tokenAvailRaw);
        return {
          remainingUsd,
          remainingUah: usdToUah(remainingUsd),
          usedUsd,
          usedUah: usdToUah(usedUsd),
          source: 'token_quota',
          updatedAt: Date.now()
        };
      }

      // Key is unlimited and server withheld user_quota from this token (do not fire 2 extra billing calls)
      return {
        remainingUsd: null,
        remainingUah: null,
        usedUsd,
        usedUah: usdToUah(usedUsd),
        source: 'usage_only',
        updatedAt: Date.now()
      };
    }
  } catch (err: any) {
    if (err?.message?.includes('Невірний API ключ') || err?.statusCode === 429 || err?.message?.includes('429')) {
      throw err;
    }
  }

  // 2. Fallback: OpenAI-compatible billing endpoints (only if /api/usage/token/ was unavailable)
  try {
    const subBilling = await fetchOpenAiStyleBilling();
    if (!subBilling) return null;
    if (subBilling.remainingUsd !== null) {
      return {
        remainingUsd: subBilling.remainingUsd,
        remainingUah: usdToUah(subBilling.remainingUsd),
        usedUsd: subBilling.usedUsd,
        usedUah: usdToUah(subBilling.usedUsd),
        source: 'subscription',
        updatedAt: Date.now()
      };
    }
    return {
      remainingUsd: null,
      remainingUah: null,
      usedUsd: subBilling.usedUsd,
      usedUah: usdToUah(subBilling.usedUsd),
      source: 'usage_only',
      updatedAt: Date.now()
    };
  } catch (err: any) {
    if (err?.message?.includes('Невірний API ключ') || err?.statusCode === 429 || err?.message?.includes('429')) {
      throw err;
    }
    return null;
  }
}

/**
 * Checks the user's configured keys (primary + lower/medium/high) sequentially until one returns
 * the numeric account balance, avoiding redundant requests and aborting immediately on 429.
 */
export async function fetchBestUserApiBalance(primaryApiKey?: string): Promise<ApiBalanceInfo | null> {
  const userCh = getSavedUserChannelKeys();
  const candidates = Array.from(
    new Set(
      [primaryApiKey, userCh.lower, userCh.medium, userCh.high]
        .map((k) => (k || '').trim())
        .filter(Boolean)
    )
  );
  if (candidates.length === 0) return null;

  let fallbackInfo: ApiBalanceInfo | null = null;
  let lastAuthErr: Error | null = null;

  for (let i = 0; i < candidates.length; i++) {
    if (i > 0) {
      await sleepWithAbort(180);
    }
    try {
      const info = await fetchApiBalance(candidates[i]);
      if (info && info.remainingUah !== null) {
        return info;
      }
      if (info && !fallbackInfo) {
        fallbackInfo = info;
      }
    } catch (err: any) {
      if (err?.statusCode === 429 || err?.message?.includes('429')) {
        throw err;
      }
      if (err?.message?.includes('Невірний API ключ')) {
        lastAuthErr = err;
        continue;
      }
    }
  }

  if (fallbackInfo) return fallbackInfo;
  if (lastAuthErr) throw lastAuthErr;
  return null;
}

/**
 * Sanitizes conversation history for strict LLM providers (Google AI Studio, Claude, OpenAI).
 * - Strips error messages so failed requests don't poison subsequent prompts
 * - Removes empty messages
 * - Enforces strict alternation (merges consecutive user or assistant messages)
 * - Limits context length to avoid token overflow
 */
function buildAttachmentBlocks(
  rawText: string,
  attachments: ChatAttachment[] | undefined,
  includeImageDataUrls: boolean
): { text: string; imageUrls: string[] } {
  const textParts: string[] = [];
  const trimmed = (rawText || '').trim();
  if (trimmed) {
    textParts.push(trimmed);
  }

  const imageUrls: string[] = [];
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att) continue;
      if (att.kind === 'image') {
        if (includeImageDataUrls && att.dataUrl && att.dataUrl.startsWith('data:image/')) {
          imageUrls.push(att.dataUrl);
        } else {
          textParts.push(`[Прикріплене зображення: ${att.name}]`);
        }
      } else if (att.extractedText) {
        textParts.push(`[Прикріплений файл: ${att.name}]\n\`\`\`\n${att.extractedText}\n\`\`\``);
      } else {
        textParts.push(
          `[Прикріплений файл: ${att.name}${att.note ? ` — ${att.note}` : ''}]`
        );
      }
    }
  }

  return {
    text: textParts.join('\n\n').trim(),
    imageUrls,
  };
}

function mergeSanitizedEntry(
  sanitized: { role: 'user' | 'assistant'; content: string | any[] }[],
  role: 'user' | 'assistant',
  text: string,
  imageUrls: string[]
) {
  if (!text && imageUrls.length === 0) return;

  const last = sanitized.length > 0 ? sanitized[sanitized.length - 1] : null;
  if (last && last.role === role) {
    if (typeof last.content === 'string') {
      if (imageUrls.length === 0) {
        last.content = text ? `${last.content}\n\n${text}` : last.content;
      } else {
        const mergedText = [last.content, text].filter(Boolean).join('\n\n');
        last.content = [
          { type: 'text', text: mergedText || 'Проаналізуй зображення.' },
          ...imageUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
        ];
      }
    } else if (Array.isArray(last.content)) {
      if (text) {
        const firstTextPart = last.content.find((p: any) => p?.type === 'text');
        if (firstTextPart) {
          firstTextPart.text = `${firstTextPart.text}\n\n${text}`;
        } else {
          last.content.unshift({ type: 'text', text });
        }
      }
      for (const url of imageUrls) {
        last.content.push({ type: 'image_url', image_url: { url } });
      }
    }
    return;
  }

  if (imageUrls.length === 0) {
    sanitized.push({ role, content: text });
  } else {
    sanitized.push({
      role,
      content: [
        { type: 'text', text: text || 'Проаналізуй це зображення.' },
        ...imageUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
    });
  }
}

export function sanitizeConversationHistory(
  history: Message[],
  currentPrompt: string,
  currentAttachments?: ChatAttachment[]
) {
  const sanitized: { role: 'user' | 'assistant'; content: string | any[] }[] = [];
  const recentThreshold = Math.max(0, history.length - 4);

  for (let i = 0; i < history.length; i++) {
    const msg = history[i];
    const rawText = (msg.text || '').trim();
    if (
      rawText.startsWith('Помилка:') ||
      rawText.startsWith('Error:') ||
      rawText.includes('Provider returned error')
    ) {
      continue;
    }

    const { text, imageUrls } = buildAttachmentBlocks(
      rawText,
      msg.attachments,
      i >= recentThreshold
    );
    if (!text && imageUrls.length === 0) {
      continue;
    }

    const role = msg.role === 'model' ? 'assistant' : 'user';
    mergeSanitizedEntry(sanitized, role, text, imageUrls);
  }

  const currentBlock = buildAttachmentBlocks(currentPrompt, currentAttachments, true);
  if (currentBlock.text || currentBlock.imageUrls.length > 0) {
    mergeSanitizedEntry(sanitized, 'user', currentBlock.text, currentBlock.imageUrls);
  }

  // Ensure history starts with user message
  while (sanitized.length > 0 && sanitized[0].role !== 'user') {
    sanitized.shift();
  }

  // Keep last 14 turns
  const trimmed = sanitized.slice(-14);
  if (trimmed.length > 0 && trimmed[0].role !== 'user') {
    trimmed.shift();
  }

  return trimmed;
}

const MAX_WEBPAGE_CHARS = 9500;

function normalizeTargetUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim().replace(/^["'<]+|["'>]+$/g, '');
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Fetches clean readable text/markdown of any web page via Jina Reader API (https://r.jina.ai/<url>),
 * truncates to MAX_WEBPAGE_CHARS to stay within model context limits, and returns friendly errors on blocks.
 */
export async function executeReadWebpage(
  rawUrl: string,
  signal?: AbortSignal
): Promise<string> {
  const normalizedUrl = normalizeTargetUrl(rawUrl);
  if (!normalizedUrl) {
    return 'Помилка: не вдалося завантажити вміст сторінки (некоректне або порожнє URL-посилання).';
  }

  const jinaEndpoint = `https://r.jina.ai/${normalizedUrl}`;
  const { signal: fetchSignal, cleanup } = createFetchSignal(22000, signal);

  try {
    const res = await fetch(jinaEndpoint, {
      method: 'GET',
      headers: {
        'Accept': 'text/plain',
        'X-Return-Format': 'markdown'
      },
      signal: fetchSignal
    });

    if (!res.ok) {
      const errDetail = await res.text().catch(() => '');
      return `Помилка: не вдалося завантажити вміст сторінки (HTTP ${res.status}${errDetail ? `: ${errDetail.slice(0, 140)}` : ''}).`;
    }

    const rawText = (await res.text()).trim();
    if (!rawText) {
      return 'Помилка: не вдалося завантажити вміст сторінки (сервіс повернув порожню відповідь).';
    }

    const targetErrorMatch = rawText.match(/Warning:\s*Target URL returned error\s+(\d{3})[^\n]*/i);
    if (targetErrorMatch) {
      return `Помилка: не вдалося прочитати сторінку ${normalizedUrl} (сайт повернув ${targetErrorMatch[1]} або обмежив доступ). Спробуй інше посилання з результатів пошуку або знайди іншу статтю.`;
    }

    const headSample = rawText.slice(0, 600);
    if (
      rawText.length < 1800 &&
      /(Title:\s*(Access Denied|404|Page Not Found)|#\s*Access Denied|The page you are looking for can['’]?t be found|404\s+Not\s+Found)/i.test(headSample)
    ) {
      return `Помилка: сторінка ${normalizedUrl} недоступна (403 Access Denied або 404 Not Found). Спробуй відкрити інше посилання з результатів пошуку.`;
    }

    const header = `Джерело: ${normalizedUrl}\n\n`;
    const remainingLimit = Math.max(2000, MAX_WEBPAGE_CHARS - header.length);
    if (rawText.length > remainingLimit) {
      return `${header}${rawText.slice(0, remainingLimit)}\n\n[...Текст сторінки скорочено до ${MAX_WEBPAGE_CHARS} символів для економії контексту...]`;
    }

    return `${header}${rawText}`;
  } catch (err: any) {
    if (signal?.aborted) {
      throw err;
    }
    const reason = err?.message || 'мережева помилка або сайт заблокував доступ';
    return `Помилка: не вдалося завантажити вміст сторінки (${reason}).`;
  } finally {
    cleanup();
  }
}

const MAX_YOUTUBE_CHARS = 16500;

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const cleaned = (rawUrl || '')
    .trim()
    .replace(/^["'<(\[]+|["'>)\]]+$/g, '');
  if (!cleaned) return null;

  const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();
  const isYoutubeHost =
    host === 'youtu.be' ||
    host === 'www.youtu.be' ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com');

  if (!isYoutubeHost) return null;

  let videoId: string | null = null;
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = segments[0] || null;
  } else {
    const queryV = parsed.searchParams.get('v');
    if (queryV) {
      videoId = queryV;
    } else if (segments.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(segments[0].toLowerCase())) {
      videoId = segments[1];
    } else if (segments[0]?.toLowerCase() === 'attribution_link') {
      const innerU = parsed.searchParams.get('u');
      if (innerU) {
        return extractYouTubeVideoId(`https://www.youtube.com${innerU.startsWith('/') ? '' : '/'}${innerU}`);
      }
    }
  }

  if (!videoId) return null;
  const cleanId = videoId.trim();
  return /^[A-Za-z0-9_-]{6,20}$/.test(cleanId) ? cleanId : null;
}

function cleanYouTubeJinaMarkdown(rawText: string): { jinaTitle: string; cleanedBody: string } {
  const titleMatch = rawText.match(/^Title:\s*(.+)$/m);
  const jinaTitle = titleMatch?.[1]?.trim() || '';

  // Strip Jina metadata prefix headers before cleaning markdown content
  let body = rawText
    .replace(/^Title:.*\n?/m, '')
    .replace(/^URL Source:.*\n?/m, '')
    .replace(/^Warning:.*\n?/m, '')
    .replace(/^Markdown Content:\s*/m, '');

  // Strip markdown image tags, empty links, and verbose YouTube tracking/redirect URLs
  body = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\s*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, href: string) => {
      const cleanLabel = label.trim();
      if (!cleanLabel) return '';
      if (
        href.includes('youtube.com/redirect') ||
        href.includes('youtube.com/watch') ||
        href.includes('accounts.google.com/') ||
        href.includes('support.google.com/')
      ) {
        return cleanLabel;
      }
      const cleanHref = href.split(/[?&](?:utm_|srsltid=|pp=)/)[0];
      return cleanHref.length <= 120 ? `${cleanLabel} (${cleanHref})` : cleanLabel;
    });

  // Remove common YouTube player/consent boilerplate
  body = body
    .replace(/If playback doesn't begin shortly, try restarting your device\./gi, '')
    .replace(/You're signed out\s*Videos you watch may be added to the TV's watch history[^]*?Cancel Confirm/gi, '')
    .replace(/Sign in to confirm you[’']?re not a bot\s*This helps protect our community\s*Sign in\s*Learn more/gi, '')
    .replace(/Tap to unmute2x/gi, '')
    .replace(/An error occurred while retrieving sharing information\. Please try again later\./gi, '');

  // Jump past top navigation bar / player shell when the main `# Video Title` heading appears later
  const mainHeadingIdx = body.search(/\n#\s+\S/);
  if (mainHeadingIdx > 0 && mainHeadingIdx < body.length * 0.55) {
    body = body.slice(mainHeadingIdx).trim();
  }

  const normalized = body
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { jinaTitle, cleanedBody: normalized };
}

/**
 * Fetches YouTube video metadata (via official keyless oEmbed API) and page content / description / chapters / transcripts
 * (via Jina Reader) in parallel, returning a clean combined summary capped at MAX_YOUTUBE_CHARS.
 */
export async function executeReadYoutube(
  rawUrl: string,
  signal?: AbortSignal
): Promise<string> {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    return 'Помилка: некоректне посилання на YouTube-відео. Підтримуються формати youtube.com/watch?v=..., youtu.be/... та youtube.com/shorts/...';
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const jinaEndpoint = `https://r.jina.ai/${canonicalUrl}`;
  const oembedEndpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;

  const jinaTimer = createFetchSignal(22000, signal);
  const oembedTimer = createFetchSignal(10000, signal);

  try {
    const [jinaOutcome, oembedOutcome] = await Promise.allSettled([
      fetch(jinaEndpoint, {
        method: 'GET',
        headers: {
          'Accept': 'text/plain',
          'X-Return-Format': 'markdown'
        },
        signal: jinaTimer.signal
      }).then(async (res) => {
        const text = await res.text().catch(() => '');
        return { ok: res.ok, status: res.status, text };
      }),
      fetch(oembedEndpoint, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: oembedTimer.signal
      }).then(async (res) => {
        if (!res.ok) {
          return { ok: false as const, status: res.status, data: null };
        }
        const data = await res.json().catch(() => null);
        return { ok: true as const, status: res.status, data };
      })
    ]);

    if (signal?.aborted) {
      throw signal.reason || new DOMException('Запит скасовано', 'AbortError');
    }

    let oembedTitle = '';
    let oembedAuthor = '';
    let oembedStatus = 0;

    if (oembedOutcome.status === 'fulfilled') {
      oembedStatus = oembedOutcome.value.status;
      if (oembedOutcome.value.ok && oembedOutcome.value.data) {
        oembedTitle = String(oembedOutcome.value.data.title || '').trim();
        oembedAuthor = String(oembedOutcome.value.data.author_name || '').trim();
      }
    }

    let jinaTitle = '';
    let jinaBody = '';
    let jinaErrorReason = '';

    if (jinaOutcome.status === 'fulfilled') {
      const { ok, status, text } = jinaOutcome.value;
      if (!ok) {
        jinaErrorReason = `Jina Reader HTTP ${status}`;
      } else if (!text.trim()) {
        jinaErrorReason = 'Jina Reader повернув порожню відповідь';
      } else {
        const parsed = cleanYouTubeJinaMarkdown(text);
        jinaTitle = parsed.jinaTitle;
        jinaBody = parsed.cleanedBody;
      }
    } else {
      jinaErrorReason = jinaOutcome.reason?.message || 'помилка зʼєднання з Jina Reader';
    }

    const combinedTitle = oembedTitle || jinaTitle;
    const isUnavailableBody =
      !oembedTitle &&
      /(this video isn['’]?t available anymore|video unavailable|private video|this video is private)/i.test(jinaBody);

    if (isUnavailableBody || (!combinedTitle && jinaBody.length < 120)) {
      const extraStatus =
        oembedStatus === 404 || oembedStatus === 401 || oembedStatus === 403
          ? ` (код YouTube oEmbed: ${oembedStatus})`
          : jinaErrorReason
          ? ` (${jinaErrorReason})`
          : '';
      return `Помилка: не вдалося отримати зміст YouTube-відео ${canonicalUrl}${extraStatus}. Відео може бути приватним, видаленим або тимчасово недоступним.`;
    }

    const headerLines = [
      `Назва відео: ${combinedTitle || 'Не вдалося визначити назву'}`,
      ...(oembedAuthor ? [`Автор / Канал: ${oembedAuthor}`] : []),
      `Посилання: ${canonicalUrl}`
    ];

    const header = headerLines.join('\n') + '\n\n';
    const hasMeaningfulContent = jinaBody.length >= 160;

    if (!hasMeaningfulContent) {
      return (
        header +
        `Примітка: не вдалося витягти повний текстовий опис або субтитри відео${jinaErrorReason ? ` (${jinaErrorReason})` : ''}. ` +
        `Нижче доступні лише офіційні метадані (назва та автор). Чесно повідом про це користувачу і не вигадуй деталі змісту.`
      );
    }

    const contentLabel = 'Зміст сторінки, опис, розділи та коментарі:\n';
    const availableChars = MAX_YOUTUBE_CHARS - header.length - contentLabel.length;

    if (jinaBody.length > availableChars) {
      return (
        `${header}${contentLabel}${jinaBody.slice(0, Math.max(2000, availableChars)).trim()}` +
        `\n\n[...Текст відео скорочено до ${MAX_YOUTUBE_CHARS} символів для економії контексту...]`
      );
    }

    return `${header}${contentLabel}${jinaBody}`;
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    const reason = err?.message || 'мережева помилка при читанні YouTube-відео';
    return `Помилка: не вдалося прочитати YouTube-відео (${reason}).`;
  } finally {
    jinaTimer.cleanup();
    oembedTimer.cleanup();
  }
}

function normalizeWikiLang(rawLang?: string): string {
  const cleaned = String(rawLang || '').trim().toLowerCase();
  if (!cleaned) return 'uk';
  if (cleaned === 'ua' || cleaned === 'ukr' || cleaned === 'ukrainian') return 'uk';
  if (cleaned === 'eng' || cleaned === 'english') return 'en';
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(cleaned)) {
    return cleaned;
  }
  return 'uk';
}

const MAX_WIKI_EXTRACT_CHARS = 2600;

/**
 * Queries the official MediaWiki Action API directly from the browser/TMA (CORS enabled via origin=*),
 * returning the top 3 matching articles with clean intro extracts and direct curid links.
 */
export async function executeWikipediaSearch(
  rawQuery: string,
  rawLang?: string,
  signal?: AbortSignal
): Promise<string> {
  const cleanQuery = (rawQuery || '').trim();
  if (!cleanQuery) {
    return 'Помилка: пошуковий запит для Вікіпедії не може бути порожнім.';
  }

  const safeLang = normalizeWikiLang(rawLang);
  const endpoint =
    `https://${safeLang}.wikipedia.org/w/api.php` +
    `?action=query&generator=search&gsrsearch=${encodeURIComponent(cleanQuery)}` +
    `&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&format=json&origin=*`;

  const { signal: fetchSignal, cleanup } = createFetchSignal(15000, signal);

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'Accept': 'application/json'
      },
      signal: fetchSignal
    });

    if (!res.ok) {
      return `Помилка звернення до API Вікіпедії (${safeLang}.wikipedia.org): HTTP ${res.status}.`;
    }

    let data: any;
    try {
      data = await res.json();
    } catch {
      return 'Помилка: не вдалося розпізнати JSON-відповідь від Вікіпедії.';
    }

    if (data?.error?.info) {
      return `Помилка API Вікіпедії: ${String(data.error.info)}`;
    }

    const pagesObj = data?.query?.pages;
    if (!pagesObj || typeof pagesObj !== 'object' || Object.keys(pagesObj).length === 0) {
      return 'За цим запитом у Вікіпедії статей не знайдено';
    }

    const pages = Object.values(pagesObj)
      .filter((p: any) => p && (p.title || p.extract))
      .sort((a: any, b: any) => (Number(a.index) || 999) - (Number(b.index) || 999));

    if (pages.length === 0) {
      return 'За цим запитом у Вікіпедії статей не знайдено';
    }

    const formattedArticles = pages.map((page: any, idx: number) => {
      const title = String(page.title || 'Без назви').trim();
      const rawExtract = String(page.extract || '').trim();
      const extract = rawExtract
        ? rawExtract.length > MAX_WIKI_EXTRACT_CHARS
          ? `${rawExtract.slice(0, MAX_WIKI_EXTRACT_CHARS).trim()}…`
          : rawExtract
        : 'Короткий текстовий вступ до цієї статті відсутній.';
      const pageUrl = page.pageid
        ? `https://${safeLang}.wikipedia.org/?curid=${page.pageid}`
        : `https://${safeLang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;

      return `${idx + 1}. ${title}\n${extract}\nПосилання: ${pageUrl}`;
    });

    return `Результати пошуку у Вікіпедії (${safeLang}) за запитом «${cleanQuery}»:\n\n${formattedArticles.join('\n\n---\n\n')}`;
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    const reason = err?.message || 'мережева помилка при зверненні до Вікіпедії';
    return `Помилка: не вдалося виконати пошук у Вікіпедії (${reason}).`;
  } finally {
    cleanup();
  }
}

const DANGEROUS_JS_IDENTIFIERS = [
  'fetch',
  'XMLHttpRequest',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'cookie',
  'document',
  'window',
  'globalThis',
  'self',
  'parent',
  'top',
  'frames',
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'import',
  'importScripts',
  'require',
  'process',
  'location',
  'navigator',
  'history',
  'WebSocket',
  'Worker',
  'SharedWorker',
  'ServiceWorker',
  'Blob',
  'URL',
  'alert',
  'confirm',
  'prompt',
  'open',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'clearTimeout',
  'clearInterval',
  'constructor',
  '__proto__',
  'prototype',
  'Reflect',
  'Proxy'
];

const DANGEROUS_JS_REGEX = new RegExp(`\\b(?:${DANGEROUS_JS_IDENTIFIERS.join('|')})\\b`, 'i');

const CALC_SHADOW_GLOBALS = [
  'window',
  'document',
  'globalThis',
  'self',
  'fetch',
  'XMLHttpRequest',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'Function',
  'importScripts',
  'process',
  'navigator',
  'location',
  'WebSocket',
  'Worker',
  'setTimeout',
  'setInterval'
];

function stripQuotedStringLiterals(code: string): string {
  // Replace single- and double-quoted string contents with empty quotes so benign text labels
  // (e.g. { label: "document fee" }) don't trigger identifier false positives, while template
  // literals remain scanned because ${...} executes code.
  return code
    .replace(/'(?:\\[\s\S]|[^'\\])*'/g, "''")
    .replace(/"(?:\\[\s\S]|[^"\\])*"/g, '""');
}

function normalizeCalcNumber(num: number): number {
  if (Object.is(num, -0) || num === 0) return 0;
  if (Number.isInteger(num) && Math.abs(num) <= Number.MAX_SAFE_INTEGER) {
    return num;
  }
  return Number(num.toPrecision(12));
}

function normalizeCalcValue(value: any, depth = 0): any {
  if (depth > 8) return '[Глибина обʼєкта обмежена]';
  if (typeof value === 'number') {
    return normalizeCalcNumber(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeCalcValue(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = normalizeCalcValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

function formatCalcResult(value: any): string {
  if (value === undefined) {
    return 'undefined (вираз нічого не повернув; використайте return або чистий вираз)';
  }
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return 'Помилка обчислення: результат не є числом (NaN).';
    }
    if (!Number.isFinite(value)) {
      return 'Помилка обчислення: результат виходить за межі скінченного числа (Infinity).';
    }
    return String(normalizeCalcNumber(value));
  }
  if (typeof value === 'bigint' || typeof value === 'boolean') {
    return String(value);
  }
  if (typeof value === 'string') {
    return value;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Помилка: некоректна дата (Invalid Date).' : value.toISOString();
  }
  try {
    const normalized = normalizeCalcValue(value);
    const json = JSON.stringify(normalized, null, 2);
    if (!json) return String(value);
    return json.length > 8000 ? `${json.slice(0, 8000)}\n...[результат скорочено]` : json;
  } catch {
    return String(value);
  }
}

function buildExecutableFunctionBody(rawExpression: string): { body: string; error?: string } {
  const expr = rawExpression.trim();

  // 1. Try compiling directly as a JS expression (handles math, expressions, and IIFEs with internal `return`)
  try {
    new Function(...CALC_SHADOW_GLOBALS, `'use strict'; return (\n${expr}\n);`);
    return { body: `'use strict';\nreturn (\n${expr}\n);` };
  } catch {
    // 2. Fallback: compile as a block/statements body (handles `const a = 5; return a * 2;`)
    try {
      new Function(...CALC_SHADOW_GLOBALS, `'use strict';\n${expr}`);
      return { body: `'use strict';\n${expr}` };
    } catch (syntaxErr: any) {
      return {
        body: '',
        error: `Синтаксична помилка у JS-виразі: ${syntaxErr?.message || 'некоректний синтаксис'}`
      };
    }
  }
}

function instrumentLoopGuards(body: string): string {
  const cleanBody = body.replace(/^['"]use strict['"];\s*\n?/, '');
  const preamble =
    `'use strict';\n` +
    `const __calcStart = Date.now();\n` +
    `let __calcOps = 0;\n` +
    `const __tick = () => {\n` +
    `  if (++__calcOps > 250000 || Date.now() - __calcStart > 1000) {\n` +
    `    throw new Error('Перевищено ліміт ітерацій або часу виконання (захист від зависання)');\n` +
    `  }\n` +
    `};\n`;

  // Inject __tick() into braced loops (for / while / do) to stop runaway loops synchronously
  const guarded = cleanBody
    .replace(/\b(for|while)\s*\(([^()]*|\([^()]*\))*\)\s*\{/g, (m) => `${m} __tick();`)
    .replace(/\bdo\s*\{/g, 'do { __tick();');

  return preamble + guarded;
}

async function runBodyInWorkerWithTimeout(
  executableBody: string,
  timeoutMs = 1500,
  signal?: AbortSignal
): Promise<{ handled: boolean; value?: any; error?: string }> {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return { handled: false };
  }

  let workerUrl = '';
  let worker: Worker | null = null;

  try {
    const workerCode = `
      self.onmessage = function(e) {
        try {
          var body = e.data.body;
          var shadows = e.data.shadows;
          var fn = new Function(...shadows, body);
          var result = fn();
          if (typeof result === 'number') {
            if (Number.isNaN(result)) {
              self.postMessage({ ok: false, error: 'Результат не є числом (NaN).' });
              return;
            }
            if (!Number.isFinite(result)) {
              self.postMessage({ ok: false, error: 'Результат виходить за межі скінченного числа (Infinity).' });
              return;
            }
          }
          self.postMessage({ ok: true, result: result });
        } catch (err) {
          self.postMessage({ ok: false, error: (err && err.message) ? err.message : String(err) });
        }
      };
    `;
    const blob = new Blob([workerCode], { type: 'application/javascript' });
    workerUrl = URL.createObjectURL(blob);
    worker = new Worker(workerUrl);
  } catch {
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    return { handled: false };
  }

  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (worker) {
        try {
          worker.terminate();
        } catch {}
      }
      if (workerUrl) {
        try {
          URL.revokeObjectURL(workerUrl);
        } catch {}
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(signal?.reason || new DOMException('Обчислення скасовано', 'AbortError'));
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        handled: true,
        error: 'Перевищено ліміт часу виконання (1.5 с) — можливий нескінченний цикл або надто важке обчислення.'
      });
    }, timeoutMs);

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker!.onmessage = (evt: MessageEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (evt.data?.ok) {
        resolve({ handled: true, value: evt.data.result });
      } else {
        resolve({ handled: true, error: evt.data?.error || 'Невідома помилка виконання' });
      }
    };

    worker!.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      // Fall back to main-thread loop-guarded execution if CSP blocks Blob Worker execution
      resolve({ handled: false });
    };

    worker!.postMessage({ body: executableBody, shadows: CALC_SHADOW_GLOBALS });
  });
}

/**
 * Safely evaluates math expressions and small JavaScript calculations locally in the client/TMA.
 * Enforces dangerous API blocklists, global shadowing, loop/timeout guards, and IEEE-754 number formatting.
 */
export async function executeCalculateJs(
  rawExpression: string,
  description?: string,
  signal?: AbortSignal
): Promise<string> {
  const expr = (rawExpression || '').trim();
  if (!expr) {
    return 'Помилка: вираз для обчислення порожній.';
  }
  if (expr.length > 4000) {
    return 'Помилка: вираз перевищує максимальну довжину (4000 символів).';
  }

  // Block dangerous browser/Node globals and dynamic imports
  const stripped = stripQuotedStringLiterals(expr);
  const matchedDanger = stripped.match(DANGEROUS_JS_REGEX);
  if (matchedDanger) {
    return `Помилка безпеки: заборонена конструкція або ідентифікатор «${matchedDanger[0]}» в обчислювальному виразі.`;
  }
  if (/\bimport\s*\(/.test(expr)) {
    return 'Помилка безпеки: динамічний import() заборонено.';
  }
  if (/\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}/.test(stripped)) {
    return 'Помилка безпеки: екрановані escape-послідовності в ідентифікаторах заборонені.';
  }

  const compiled = buildExecutableFunctionBody(expr);
  if (compiled.error) {
    return compiled.error;
  }

  const guardedBody = instrumentLoopGuards(compiled.body);

  try {
    // 1. Prefer isolated Blob Web Worker with hard 1.5s termination timeout in browser/TMA
    const workerOutcome = await runBodyInWorkerWithTimeout(guardedBody, 1500, signal);
    if (workerOutcome.handled) {
      if (workerOutcome.error) {
        return `Помилка виконання: ${workerOutcome.error}`;
      }
      const formatted = formatCalcResult(workerOutcome.value);
      if (formatted.startsWith('Помилка')) return formatted;
      return description?.trim()
        ? `${description.trim()}: ${formatted}`
        : formatted;
    }

    // 2. Fallback: synchronous loop-guarded `new Function(...)` with shadowed globals
    const fn = new Function(...CALC_SHADOW_GLOBALS, guardedBody);
    const result = fn();
    const formatted = formatCalcResult(result);
    if (formatted.startsWith('Помилка')) return formatted;
    return description?.trim()
      ? `${description.trim()}: ${formatted}`
      : formatted;
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    return `Помилка виконання: ${err?.message || 'не вдалося обчислити вираз'}`;
  }
}

function buildInitialApiMessages(
  history: Message[],
  prompt: string,
  options?: ChatRequestOptions
): any[] {
  const conversation = sanitizeConversationHistory(history, prompt, options?.attachments);
  const messages: any[] = [];
  const systemParts: string[] = [];

  if (options?.systemPrompt && options.systemPrompt.trim()) {
    systemParts.push(options.systemPrompt.trim());
  }

  if (
    options?.webSearchEnabled ||
    options?.webReaderEnabled ||
    options?.wikipediaEnabled ||
    options?.calculatorEnabled ||
    options?.youtubeReaderEnabled ||
    (options?.systemPrompt && options.systemPrompt.trim())
  ) {
    const { kyivDateTime, isoDate, year } = getCurrentDateTimeContext();
    let contextBlock = `[Системний контекст актуальності]\nПоточна дата та час (Київ): ${kyivDateTime} (ISO: ${isoDate}).`;
    if (options?.webSearchEnabled && options?.webReaderEnabled) {
      contextBlock +=
        `\nУ тебе активні два інструменти: \`web_search\` (пошук посилань і коротких сніпетів) та \`read_webpage\` (читання повного тексту сторінки за URL).` +
        `\n- Якщо користувач запитує сьогоднішню дату або час — відповідай за вказаною вище датою (${kyivDateTime}).` +
        `\n- Для пошуку фактів, новин, курсів валют чи подій викликай \`web_search\` (формулюй чіткий запит без переліку кількох років на кшталт "2024 2025 2026" — за потреби вказуй лише ${year}).` +
        `\n- ВАЖЛИВО: \`web_search\` повертає лише короткі уривки (1–2 речення). Якщо користувач просить прочитати новину/статтю/розділ або переказати деталі — НЕ роби повторний \`web_search\` зі словами "details", а виклич \`read_webpage(url)\` для текстової статті з \`results\` (${options?.youtubeReaderEnabled ? 'для YouTube-посилань використовуй `read_youtube(url)`, а ' : 'оминай YouTube, '}оминай Instagram, Facebook та посилання з \`/video/\`).` +
        `\n- Якщо \`read_webpage\` повернув помилку 403/404, спробуй інше посилання з \`results\` або уточни запит у \`web_search\`, щоб знайти відкриту статтю; якщо жодну сторінку прочитати не вдалося, чесно скажи про це і не вигадуй текст.`;
    } else if (options?.webSearchEnabled) {
      contextBlock +=
        `\nУ тебе активний інструмент веб-пошуку \`web_search\`.` +
        `\n- Якщо користувач запитує сьогоднішню дату, день тижня або поточний час — відповідай точно за вказаною вище датою (${kyivDateTime}).` +
        `\n- Для актуальних фактів, новин, курсів валют, погоди чи подій викликай \`web_search\` (за потреби додавай у пошуковий запит ${year} рік).` +
        `\n- Отримавши відповідь \`web_search\`, спирайся на її реальні дані (\`results\`, \`answers\`, \`officialNbuRates\`, \`currentDateTime\`) і наводь конкретні цифри та факти.`;
    } else if (options?.webReaderEnabled) {
      contextBlock +=
        `\nУ тебе активний інструмент читання веб-сторінок \`read_webpage\`.` +
        `\n- Викликай \`read_webpage(url)\`, коли користувач надає посилання або просить прочитати чи переказати вміст веб-сторінки.` +
        `\n- Якщо \`read_webpage\` повернув повідомлення про помилку, чесно повідом користувача, що сторінку не вдалося прочитати, і не вигадуй її вміст.`;
    }
    if (options?.wikipediaEnabled) {
      contextBlock +=
        `\nУ тебе активний інструмент пошуку у Вікіпедії \`search_wikipedia(query, lang?)\`.` +
        `\n- Використовуй \`search_wikipedia\` для перевірки фактів, енциклопедичних довідок, біографій, історичних подій, наукових термінів та географії.` +
        `\n- За замовчуванням вказуй \`lang: "uk"\` (або \`"en"\` для міжнародних тем, якщо в українській Вікіпедії бракує статті).`;
    }
    if (options?.calculatorEnabled) {
      contextBlock +=
        `\nУ тебе активний точний калькулятор / виконавець JS \`calculate_js(expression, description?)\`.` +
        `\n- ОБОВʼЯЗКОВО викликай \`calculate_js\` для будь-яких математичних обчислень, відсотків, податків, бюджетів, дат, конвертацій одиниць чи роботи з масивами чисел замість усного підрахунку, щоб гарантувати 100% точність.`;
    }
    if (options?.youtubeReaderEnabled) {
      contextBlock +=
        `\nУ тебе активний інструмент аналізу YouTube-відео \`read_youtube(url)\`.` +
        `\n- Викликай \`read_youtube(url)\` щоразу, коли користувач надсилає посилання на YouTube (youtube.com або youtu.be) і просить зробити конспект, переказ, знайти момент чи відповісти на запитання за змістом відео.` +
        `\n- Якщо вдалося отримати лише метадані/опис без повних субтитрів — чесно зазнач це користувачу й не вигадуй деталі.`;
    }
    systemParts.push(contextBlock);
  }

  if (systemParts.length > 0) {
    messages.push({
      role: 'system',
      content: systemParts.join('\n\n')
    });
  }

  return [...messages, ...conversation];
}

function mergeStreamToolCalls(toolCallsMap: Map<number, OpenAIToolCall>, deltaToolCalls: any[]) {
  for (const tc of deltaToolCalls) {
    let targetIdx: number = typeof tc.index === 'number' ? tc.index : 0;

    if (tc.id) {
      // Check if an entry with this exact id already exists
      let matchedById: number | null = null;
      for (const [k, v] of toolCallsMap.entries()) {
        if (v.id === tc.id) {
          matchedById = k;
          break;
        }
      }
      if (matchedById !== null) {
        targetIdx = matchedById;
      } else if (toolCallsMap.has(targetIdx)) {
        const existingAtIdx = toolCallsMap.get(targetIdx)!;
        if (existingAtIdx.function.name && existingAtIdx.id !== tc.id) {
          // Provider reused index 0 for a new tool call — allocate a fresh slot
          targetIdx = Math.max(-1, ...Array.from(toolCallsMap.keys())) + 1;
        }
      }
    }

    const existing = toolCallsMap.get(targetIdx) || {
      id: tc.id || `call_${Date.now()}_${targetIdx}`,
      type: 'function',
      function: { name: '', arguments: '' }
    };
    if (tc.id) existing.id = tc.id;
    if (tc.function?.name) {
      if (!existing.function.name) {
        existing.function.name = tc.function.name;
      } else if (
        existing.function.name !== tc.function.name &&
        !existing.function.name.endsWith(tc.function.name)
      ) {
        existing.function.name += tc.function.name;
      }
    }
    if (tc.function?.arguments !== undefined) {
      const argChunk = typeof tc.function.arguments === 'string'
        ? tc.function.arguments
        : JSON.stringify(tc.function.arguments);
      existing.function.arguments += argChunk;
    }
    toolCallsMap.set(targetIdx, existing);
  }
}

function parseToolQuery(rawArgs: string): string {
  try {
    const parsed = JSON.parse(rawArgs || '{}');
    if (typeof parsed.query === 'string') return parsed.query;
    if (typeof parsed.q === 'string') return parsed.q;
    if (typeof parsed.search_query === 'string') return parsed.search_query;
    return String(Object.values(parsed)[0] || '');
  } catch {
    const match = (rawArgs || '').match(/"(?:query|q|search_query)"\s*:\s*"([^"]+)"/);
    if (match?.[1]) return match[1];
    return (rawArgs || '').trim();
  }
}

function parseToolUrl(rawArgs: string): string {
  try {
    const parsed = JSON.parse(rawArgs || '{}');
    if (typeof parsed.url === 'string') return parsed.url;
    if (typeof parsed.link === 'string') return parsed.link;
    if (typeof parsed.href === 'string') return parsed.href;
    if (typeof parsed.page_url === 'string') return parsed.page_url;
    return String(Object.values(parsed)[0] || '');
  } catch {
    const match = (rawArgs || '').match(/"(?:url|link|href|page_url)"\s*:\s*"([^"]+)"/);
    if (match?.[1]) return match[1];
    return (rawArgs || '').trim();
  }
}

function parseWikipediaArgs(rawArgs: string): { query: string; lang: string } {
  try {
    const parsed = JSON.parse(rawArgs || '{}');
    const query =
      typeof parsed.query === 'string'
        ? parsed.query
        : typeof parsed.q === 'string'
        ? parsed.q
        : typeof parsed.title === 'string'
        ? parsed.title
        : String(Object.values(parsed)[0] || '');
    const lang = typeof parsed.lang === 'string' ? parsed.lang : 'uk';
    return { query, lang };
  } catch {
    const queryMatch = (rawArgs || '').match(/"(?:query|q|title)"\s*:\s*"([^"]+)"/);
    const langMatch = (rawArgs || '').match(/"lang"\s*:\s*"([^"]+)"/);
    return {
      query: queryMatch?.[1] || (rawArgs || '').trim(),
      lang: langMatch?.[1] || 'uk',
    };
  }
}

function parseCalculateArgs(rawArgs: string): { expression: string; description: string } {
  try {
    const parsed = JSON.parse(rawArgs || '{}');
    const expression =
      typeof parsed.expression === 'string'
        ? parsed.expression
        : typeof parsed.code === 'string'
        ? parsed.code
        : typeof parsed.expr === 'string'
        ? parsed.expr
        : String(Object.values(parsed)[0] || '');
    const description = typeof parsed.description === 'string' ? parsed.description : '';
    return { expression, description };
  } catch {
    const exprMatch = (rawArgs || '').match(/"(?:expression|code|expr)"\s*:\s*"([^"]+)"/);
    const descMatch = (rawArgs || '').match(/"description"\s*:\s*"([^"]+)"/);
    return {
      expression: exprMatch?.[1] || (rawArgs || '').trim(),
      description: descMatch?.[1] || ''
    };
  }
}

function getEnabledTools(options?: ChatRequestOptions): any[] {
  const tools: any[] = [];
  if (options?.webSearchEnabled) tools.push(WEB_SEARCH_TOOL);
  if (options?.webReaderEnabled) tools.push(READ_WEBPAGE_TOOL);
  if (options?.wikipediaEnabled) tools.push(SEARCH_WIKIPEDIA_TOOL);
  if (options?.calculatorEnabled) tools.push(CALCULATE_JS_TOOL);
  if (options?.youtubeReaderEnabled) tools.push(READ_YOUTUBE_TOOL);
  return tools;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('Запит скасовано', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason || new DOMException('Запит скасовано', 'AbortError'));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function isRateLimitError(rawError: any, statusCode?: number): boolean {
  if (statusCode === 429) return true;
  const str = typeof rawError === 'string' ? rawError : JSON.stringify(rawError || '');
  return /(rate-?limit|429|too many requests|resource_exhausted|quota)/i.test(str);
}

export function isGroupAccessError(rawError: any, statusCode?: number): boolean {
  const str = typeof rawError === 'string' ? rawError : JSON.stringify(rawError || '');
  return /(not configured for any group|group available to this request|group_not_allowed)/i.test(str);
}

function isNoChannelError(rawError: any, statusCode?: number): boolean {
  const str = typeof rawError === 'string' ? rawError : JSON.stringify(rawError || '');
  return (
    /(no available channel|无可用渠道)/i.test(str) ||
    (statusCode === 503 && /group/i.test(str))
  );
}

function extractRawErrorDetail(rawError: any): string {
  if (!rawError) return '';
  if (typeof rawError === 'string') return rawError.trim();
  const msg = rawError?.error?.message || rawError?.message;
  if (typeof msg === 'string' && msg.trim()) return msg.trim();
  try {
    return JSON.stringify(rawError);
  } catch {
    return '';
  }
}

/**
 * Transforms cryptic JSON/upstream rate-limit errors into clear Ukrainian messages
 */
export function formatApiError(rawError: any, statusCode?: number): string {
  if (!rawError && !statusCode) return 'Невідома помилка підключення до моделі';
  
  const str = typeof rawError === 'string' ? rawError : JSON.stringify(rawError || '');
  const rawDetail = extractRawErrorDetail(rawError);
  const shortDetail = rawDetail ? rawDetail.slice(0, 160) : '';

  if (isGroupAccessError(str, statusCode)) {
    const modelMatch = str.match(/Model\s+([^\s"'`]+)\s+is not configured/i);
    const modelLabel = modelMatch?.[1] ? ` «${modelMatch[1]}»` : '';
    return `Сервер scout-ai.pp.ua відхилив запит до моделі${modelLabel} через налаштування груп${shortDetail ? ` (${shortDetail})` : ''}. Перевірте групу API ключа на сайті або додайте ключі каналів (lower / medium / high) у Налаштуваннях.`;
  }
  if (isNoChannelError(str, statusCode)) {
    return `На сервері тимчасово немає вільного активного каналу для цієї моделі${shortDetail ? ` (${shortDetail})` : ''}. Спробуйте повторити запит через кілька секунд.`;
  }
  if (isRateLimitError(str, statusCode)) {
    return 'Модель тимчасово перевантажена запитами (ліміт запитів). Зачекайте 10–20 секунд і спробуйте знову, або перемкніться на іншу доступну модель.';
  }
  if (statusCode && statusCode >= 500 || str.includes('Internal error encountered') || str.includes('INTERNAL') || str.includes('"code": 500')) {
    return 'Сервер моделі тимчасово повернув помилку (500). Спробуйте повторити запит або обрати іншу модель зі списку.';
  }
  if (statusCode === 401 || str.includes('401') || str.includes('Invalid token')) {
    return 'Невірний API ключ або токен доступу. Перевірте налаштування ключа.';
  }
  if (statusCode === 402 || str.includes('402')) {
    return 'Недостатньо коштів на балансі API ключа.';
  }

  if (typeof rawError === 'object') {
    return rawError?.error?.message || rawError?.message || str.slice(0, 200);
  }

  return str.slice(0, 250);
}

/**
 * Streams chat completion in real-time (stream: true) via SSE
 * Supports custom System Prompts, multi-channel key routing (lower/medium/high), and Tool Calling.
 * Uses per-round retry with backoff so collected tool results are preserved across transient 429/5xx errors.
 */
export async function streamChatResponse(
  apiKey: string,
  modelId: string,
  prompt: string,
  history: Message[],
  onChunk: (chunk: string, accumulatedText: string) => void,
  signal?: AbortSignal,
  options?: ChatRequestOptions
): Promise<string> {
  const candidateKeys = getCandidateApiKeysForModel(apiKey, modelId, options?.channelGroup);
  if (candidateKeys.length === 0) {
    throw new Error('Не вказано API ключ. Додайте ключ у Налаштуваннях.');
  }

  let lastGroupErr: any = null;
  for (let keyIdx = 0; keyIdx < candidateKeys.length; keyIdx++) {
    const activeKey = candidateKeys[keyIdx];
    try {
      return await streamChatResponseWithKey(activeKey, modelId, prompt, history, onChunk, signal, options);
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw err;
      }
      const isGroupErr = Boolean(
        err?.isGroupAccess ||
        isGroupAccessError(err?.message, err?.statusCode) ||
        isNoChannelError(err?.message, err?.statusCode)
      );
      if (isGroupErr && keyIdx < candidateKeys.length - 1) {
        lastGroupErr = err;
        continue;
      }
      throw err;
    }
  }
  throw lastGroupErr || new Error('Модель недоступна для налаштованих ключів API');
}

function stripInlineThinkBlocks(rawText: string): string {
  if (!rawText) return '';
  return rawText.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>\s*/gi, '').trimStart();
}

function injectUniversalReasoningDirective(messagesList: any[], effort?: ReasoningEffort): void {
  const directive = buildUniversalReasoningSystemPrompt(effort);
  if (!directive) return;
  const marker = '[Режим покрокових міркувань]';
  if (messagesList.length > 0 && messagesList[0]?.role === 'system') {
    const existing = String(messagesList[0].content || '');
    if (!existing.includes(marker)) {
      messagesList[0] = {
        ...messagesList[0],
        content: existing ? `${existing}\n\n${directive}` : directive
      };
    }
  } else {
    messagesList.unshift({
      role: 'system',
      content: directive
    });
  }
}

function getThinkingStatusLabel(effort?: ReasoningEffort, defaultActive?: boolean, configurable?: boolean): string | null {
  if (effort && effort !== 'auto' && configurable) {
    return `Розмірковує · ${REASONING_EFFORT_META[effort].shortLabel}`;
  }
  if (defaultActive) {
    return 'Розмірковує...';
  }
  return null;
}

async function streamChatResponseWithKey(
  apiKey: string,
  modelId: string,
  prompt: string,
  history: Message[],
  onChunk: (chunk: string, accumulatedText: string) => void,
  signal?: AbortSignal,
  options?: ChatRequestOptions
): Promise<string> {
  const roundMessages: any[] = buildInitialApiMessages(history, prompt, options);
  const executedQueries: string[] = [];
  const executedReadUrls: string[] = [];
  const executedWikiQueries: string[] = [];
  const executedCalculations: string[] = [];
  const executedYoutubeUrls: string[] = [];
  const activeTools = getEnabledTools(options);

  const reasoningProfile =
    options?.reasoningProfile ||
    detectModelReasoningProfile({
      modelId,
      supportedParameters: options?.supportedParameters
    });
  let activeApiEffort: ApiReasoningEffortValue | undefined = resolveApiReasoningEffort(
    reasoningProfile,
    options?.reasoningEffort
  );
  if (
    reasoningProfile.reasoningMode === 'universal' &&
    options?.reasoningEffort &&
    options.reasoningEffort !== 'auto'
  ) {
    injectUniversalReasoningDirective(roundMessages, options.reasoningEffort);
  }
  const initialThinkingStatus = getThinkingStatusLabel(
    options?.reasoningEffort,
    reasoningProfile.defaultActive,
    reasoningProfile.configurable
  );

  const MAX_TOOL_ROUNDS = 5;
  const MAX_ROUND_RETRIES = 2;
  const baseUrl = BASE_URLS[0];
  let totalAccumulatedText = '';
  let lastApiCallAt = 0;
  let lastError: any = null;

  try {
    if (initialThinkingStatus) {
      options?.onStatusChange?.(initialThinkingStatus);
    }

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const enableToolsThisRound = activeTools.length > 0 && round < MAX_TOOL_ROUNDS;

      let roundText = '';
      const toolCallsMap = new Map<number, OpenAIToolCall>();
      let reasoningDowngradeCount = 0;

      for (let roundAttempt = 0; roundAttempt <= MAX_ROUND_RETRIES; roundAttempt++) {
        // Build fresh body per attempt so reasoning_effort fallback retries strip or downgrade cleanly
        const requestBody: Record<string, any> = {
          model: modelId,
          messages: roundMessages,
          stream: true
        };

        if (activeApiEffort) {
          requestBody.reasoning_effort = activeApiEffort;
        }

        if (enableToolsThisRound) {
          requestBody.tools = activeTools;
          requestBody.tool_choice = 'auto';
        }

        // Gentle spacing between consecutive tool-calling rounds to respect strict per-second RPM limits
        const elapsedSinceLastCall = Date.now() - lastApiCallAt;
        if (lastApiCallAt > 0 && elapsedSinceLastCall < 900) {
          await sleepWithAbort(900 - elapsedSinceLastCall, signal);
        }

        try {
          lastApiCallAt = Date.now();
          const response = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            credentials: 'omit',
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'Accept': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'X-Accel-Buffering': 'no'
            },
            body: JSON.stringify(requestBody),
            signal
          });

          if (response.status === 401) {
            const authErr: any = new Error("Невірний API ключ (помилка 401). Перевірте налаштування.");
            authErr.statusCode = 401;
            throw authErr;
          }
          if (response.status === 402) {
            const payErr: any = new Error("Недостатньо коштів на балансі (помилка 402). Поповніть рахунок.");
            payErr.statusCode = 402;
            throw payErr;
          }
          if (!response.ok) {
            let errData: any = null;
            try {
              errData = await response.json();
            } catch {
              errData = await response.text();
            }
            const formattedMsg = formatApiError(errData, response.status);
            const err: any = new Error(formattedMsg);
            err.statusCode = response.status;
            err.rawErrorData = errData;
            err.isRateLimit = isRateLimitError(errData, response.status);
            err.isGroupAccess = isGroupAccessError(errData, response.status);
            const retryAfterSec = Number(response.headers.get('retry-after'));
            if (Number.isFinite(retryAfterSec) && retryAfterSec > 0 && retryAfterSec <= 15) {
              err.retryAfterMs = retryAfterSec * 1000;
            }
            throw err;
          }

          if (!response.body) {
            throw new Error("Тіло відповіді порожнє");
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';
          roundText = '';
          toolCallsMap.clear();

          // Stateful filter for models/relays that emit <think>...</think> inline inside delta.content
          let insideThinkBlock = false;
          let tagCarry = '';
          let capturedThinkContent = '';
          let hasSentVisibleRoundChunk = false;

          const emitVisibleDelta = (visibleText: string) => {
            if (!visibleText) return;
            const cleanText = !hasSentVisibleRoundChunk ? visibleText.replace(/^\s+/, '') : visibleText;
            if (!cleanText) return;
            hasSentVisibleRoundChunk = true;
            options?.onStatusChange?.(null);
            roundText += cleanText;
            totalAccumulatedText += cleanText;
            onChunk(cleanText, totalAccumulatedText);
          };

          const pushContentWithThinkFilter = (chunk: string) => {
            let working = tagCarry + chunk;
            tagCarry = '';

            while (working.length > 0) {
              const lower = working.toLowerCase();
              if (insideThinkBlock) {
                const closeShort = lower.indexOf('</think>');
                const closeLong = lower.indexOf('</thinking>');
                let closeIdx = -1;
                let closeLen = 0;
                if (closeShort !== -1 && (closeLong === -1 || closeShort <= closeLong)) {
                  closeIdx = closeShort;
                  closeLen = 8;
                } else if (closeLong !== -1) {
                  closeIdx = closeLong;
                  closeLen = 11;
                }
                if (closeIdx !== -1) {
                  capturedThinkContent += working.slice(0, closeIdx);
                  insideThinkBlock = false;
                  working = working.slice(closeIdx + closeLen);
                  continue;
                }
                // Preserve potential partial '</think>' or '</thinking>' suffix at chunk boundary
                const maybeTagIdx = working.lastIndexOf('<');
                if (maybeTagIdx !== -1 && working.length - maybeTagIdx < 11) {
                  capturedThinkContent += working.slice(0, maybeTagIdx);
                  tagCarry = working.slice(maybeTagIdx);
                } else {
                  capturedThinkContent += working;
                }
                break;
              } else {
                const openShort = lower.indexOf('<think>');
                const openLong = lower.indexOf('<thinking>');
                let openIdx = -1;
                let openLen = 0;
                if (openShort !== -1 && (openLong === -1 || openShort <= openLong)) {
                  openIdx = openShort;
                  openLen = 7;
                } else if (openLong !== -1) {
                  openIdx = openLong;
                  openLen = 10;
                }
                if (openIdx !== -1) {
                  const before = working.slice(0, openIdx);
                  if (before) emitVisibleDelta(before);
                  insideThinkBlock = true;
                  options?.onStatusChange?.(initialThinkingStatus || 'Розмірковує...');
                  working = working.slice(openIdx + openLen);
                  continue;
                }
                const maybeTagIdx = working.lastIndexOf('<');
                if (maybeTagIdx !== -1 && working.length - maybeTagIdx < 10) {
                  const safePart = working.slice(0, maybeTagIdx);
                  if (safePart) emitVisibleDelta(safePart);
                  tagCarry = working.slice(maybeTagIdx);
                } else {
                  emitVisibleDelta(working);
                }
                break;
              }
            }
          };

          const processSsePayload = (jsonStr: string) => {
            const parsed = JSON.parse(jsonStr);
            if (parsed.error) {
              const formatted = formatApiError(parsed.error);
              const sseErr: any = new Error(formatted);
              sseErr.rawErrorData = parsed.error;
              sseErr.isRateLimit = isRateLimitError(parsed.error);
              sseErr.isGroupAccess = isGroupAccessError(parsed.error);
              throw sseErr;
            }
            const choice = parsed.choices?.[0];
            if (!choice) return;

            const delta = choice.delta;
            const messageObj = choice.message;

            // 0. Detect upstream reasoning token streaming (DeepSeek/OpenAI/Gemini/Qwen/Grok)
            const hasReasoningTokens = Boolean(
              (typeof delta?.reasoning_content === 'string' && delta.reasoning_content.length > 0) ||
              (typeof delta?.reasoning === 'string' && delta.reasoning.length > 0) ||
              (Array.isArray(delta?.reasoning_details) && delta.reasoning_details.length > 0) ||
              (typeof messageObj?.reasoning_content === 'string' && messageObj.reasoning_content.length > 0)
            );
            if (hasReasoningTokens && !hasSentVisibleRoundChunk) {
              options?.onStatusChange?.(initialThinkingStatus || 'Розмірковує...');
            }

            // 1. Collect streamed text content
            let deltaContent = '';
            if (typeof delta?.content === 'string') {
              deltaContent = delta.content;
            } else if (Array.isArray(delta?.content)) {
              deltaContent = delta.content.map((c: any) => (typeof c === 'string' ? c : c?.text || '')).join('');
            } else if (typeof choice.text === 'string') {
              deltaContent = choice.text;
            } else if (typeof messageObj?.content === 'string') {
              deltaContent = messageObj.content;
            }

            if (deltaContent) {
              pushContentWithThinkFilter(deltaContent);
            }

            // 2. Collect streamed delta.tool_calls
            if (Array.isArray(delta?.tool_calls)) {
              mergeStreamToolCalls(toolCallsMap, delta.tool_calls);
            }

            // 3. Collect full message.tool_calls if non-delta SSE chunk
            if (Array.isArray(messageObj?.tool_calls)) {
              messageObj.tool_calls.forEach((tc: any, idx: number) => {
                const rawArgs = tc.function?.arguments;
                toolCallsMap.set(idx, {
                  id: tc.id || `call_${Date.now()}_${idx}`,
                  type: 'function',
                  function: {
                    name: tc.function?.name || 'web_search',
                    arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs || {})
                  }
                });
              });
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
              if (trimmed.startsWith('data: ')) {
                try {
                  processSsePayload(trimmed.slice(6));
                } catch (err: any) {
                  if (err.message && !err.message.includes('JSON')) {
                    throw err;
                  }
                }
              }
            }
          }

          // Trailing chunk check
          if (buffer.trim().startsWith('data: ') && buffer.trim() !== 'data: [DONE]') {
            try {
              processSsePayload(buffer.trim().slice(6));
            } catch {}
          }

          // Flush any trailing partial tag fragment or unclosed <think> content so response is never lost
          if (tagCarry && !insideThinkBlock) {
            emitVisibleDelta(tagCarry);
            tagCarry = '';
          } else if (roundText.length === 0 && toolCallsMap.size === 0 && capturedThinkContent.trim().length > 0) {
            emitVisibleDelta(capturedThinkContent.trim());
          }

          // Round succeeded — break retry loop
          break;
        } catch (err: any) {
          if (err?.name === 'AbortError' || signal?.aborted) {
            throw err;
          }
          lastError = err;

          if (
            err?.statusCode === 401 ||
            err?.statusCode === 402 ||
            err?.isGroupAccess ||
            isGroupAccessError(err?.message, err?.statusCode) ||
            err?.message?.includes('401') ||
            err?.message?.includes('402')
          ) {
            throw err;
          }

          // Automatic fallback if upstream channel rejects reasoning_effort (400/422)
          if (
            activeApiEffort &&
            roundText.length === 0 &&
            reasoningDowngradeCount < 2 &&
            isReasoningParamError(err?.rawErrorData || err?.message, err?.statusCode, activeApiEffort)
          ) {
            reasoningDowngradeCount += 1;
            if (activeApiEffort === 'xhigh') {
              activeApiEffort = 'high';
              options?.onStatusChange?.('Розмірковує · Високий');
            } else {
              activeApiEffort = undefined;
              if (options?.reasoningEffort && options.reasoningEffort !== 'auto') {
                injectUniversalReasoningDirective(roundMessages, options.reasoningEffort);
              }
              options?.onStatusChange?.(initialThinkingStatus || (reasoningProfile.defaultActive ? 'Розмірковує...' : null));
            }
            roundAttempt = Math.max(-1, roundAttempt - 1);
            continue;
          }

          const canRetryRound = roundAttempt < MAX_ROUND_RETRIES && roundText.length === 0;
          if (!canRetryRound) {
            throw err;
          }

          const isRateErr = Boolean(err?.isRateLimit || isRateLimitError(err?.message, err?.statusCode));
          const backoffMs = isRateErr
            ? Math.max(err?.retryAfterMs || 0, (roundAttempt + 1) * 3500)
            : (roundAttempt + 1) * 1500;

          options?.onStatusChange?.(
            isRateErr
              ? 'Модель тимчасово зайнята, очікую кілька секунд і повторюю...'
              : 'Тимчасова помилка зʼєднання, повторюю запит...'
          );
          console.warn(`Раунд ${round} спроба ${roundAttempt + 1} не вдалася (${err?.message}). Повтор через ${backoffMs}мс`);
          await sleepWithAbort(backoffMs, signal);
          options?.onStatusChange?.(round > 0 ? 'Аналізую отримані дані...' : initialThinkingStatus);
        }
      }

      // Check if the model requested any tool_calls in this round
      const toolCallsList = Array.from(toolCallsMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([, tc]) => tc)
        .filter(tc => !!tc.function.name);

      if (toolCallsList.length > 0 && round < MAX_TOOL_ROUNDS) {
        roundMessages.push({
          role: 'assistant',
          content: roundText || null,
          tool_calls: toolCallsList
        });

        for (const tc of toolCallsList) {
          if (tc.function.name === 'web_search') {
            const searchQuery = parseToolQuery(tc.function.arguments);
            options?.onStatusChange?.(`Шукаю в мережі: «${searchQuery || '...'}»`);

            if (searchQuery && !executedQueries.includes(searchQuery)) {
              executedQueries.push(searchQuery);
              options?.onSearchQueries?.([...executedQueries]);
            }

            const searchResultJson = await executeWebSearch(
              options?.searchUrl || DEFAULT_SEARCH_URL,
              searchQuery,
              signal,
              !!options?.webReaderEnabled
            );

            roundMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: searchResultJson
            });
          } else if (tc.function.name === 'read_webpage') {
            const targetUrl = parseToolUrl(tc.function.arguments);
            options?.onStatusChange?.(`Читаю сторінку: ${targetUrl || '...'}`);

            const pageContent = await executeReadWebpage(targetUrl, signal);

            if (targetUrl && !pageContent.startsWith('Помилка:') && !executedReadUrls.includes(targetUrl)) {
              executedReadUrls.push(targetUrl);
              options?.onReadUrls?.([...executedReadUrls]);
            }

            roundMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: pageContent
            });
          } else if (tc.function.name === 'search_wikipedia') {
            const { query: wikiQuery, lang: wikiLang } = parseWikipediaArgs(tc.function.arguments);
            options?.onStatusChange?.(`Пошук у Вікіпедії: «${wikiQuery || '...'}»`);

            if (wikiQuery && !executedWikiQueries.includes(wikiQuery)) {
              executedWikiQueries.push(wikiQuery);
              options?.onWikipediaQueries?.([...executedWikiQueries]);
            }

            const wikiResult = await executeWikipediaSearch(wikiQuery, wikiLang, signal);

            roundMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: wikiResult
            });
          } else if (tc.function.name === 'calculate_js') {
            const { expression: calcExpr, description: calcDesc } = parseCalculateArgs(tc.function.arguments);
            const calcLabel = (calcDesc || calcExpr || '...').trim();
            const shortCalcLabel = calcLabel.length > 60 ? `${calcLabel.slice(0, 60)}…` : calcLabel;
            options?.onStatusChange?.(`Обчислення: ${shortCalcLabel}`);

            if (shortCalcLabel && !executedCalculations.includes(shortCalcLabel)) {
              executedCalculations.push(shortCalcLabel);
              options?.onCalculations?.([...executedCalculations]);
            }

            const calcOutput = await executeCalculateJs(calcExpr, calcDesc, signal);

            roundMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: calcOutput
            });
          } else if (tc.function.name === 'read_youtube') {
            const targetUrl = parseToolUrl(tc.function.arguments);
            options?.onStatusChange?.('Аналізую YouTube-відео...');

            const ytContent = await executeReadYoutube(targetUrl, signal);
            const normalizedVid = extractYouTubeVideoId(targetUrl);
            const displayYoutubeUrl = normalizedVid ? `https://youtu.be/${normalizedVid}` : targetUrl;

            if (displayYoutubeUrl && !ytContent.startsWith('Помилка:') && !executedYoutubeUrls.includes(displayYoutubeUrl)) {
              executedYoutubeUrls.push(displayYoutubeUrl);
              options?.onYoutubeUrls?.([...executedYoutubeUrls]);
            }

            roundMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: ytContent
            });
          } else {
            roundMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: JSON.stringify({ error: `Невідомий інструмент: ${tc.function.name}` })
            });
          }
        }

        options?.onStatusChange?.('Аналізую отримані дані...');
        continue;
      }

      options?.onStatusChange?.(null);

      if (totalAccumulatedText.length > 0) {
        return totalAccumulatedText;
      }

      throw new Error("Отримано порожній потік тексту від моделі");
    }
  } catch (err: any) {
    options?.onStatusChange?.(null);
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
    lastError = err;

    const skipNonStreamFallback =
      err?.statusCode === 401 ||
      err?.statusCode === 402 ||
      err?.isGroupAccess ||
      isGroupAccessError(err?.message, err?.statusCode) ||
      err?.isRateLimit ||
      isRateLimitError(err?.message, err?.statusCode) ||
      totalAccumulatedText.length > 0;

    if (skipNonStreamFallback) {
      throw err;
    }

    // Only attempt non-streaming fallback when streaming transport/parsing failed (never on 429/401/402/group error)
    try {
      const nonStreamResult = await generateChatResponseWithKey(apiKey, modelId, prompt, history, options);
      onChunk(nonStreamResult, nonStreamResult);
      return nonStreamResult;
    } catch (fallbackErr: any) {
      throw lastError || fallbackErr;
    }
  }

  throw lastError || new Error("Перевищено кількість викликів інструментів пошуку");
}

/**
 * Generates chat completion in non-streaming mode (with full tool_calls support)
 */
export async function generateChatResponse(
  apiKey: string,
  modelId: string,
  prompt: string,
  history: Message[],
  options?: ChatRequestOptions
): Promise<string> {
  const candidateKeys = getCandidateApiKeysForModel(apiKey, modelId, options?.channelGroup);
  if (candidateKeys.length === 0) {
    throw new Error('Не вказано API ключ. Додайте ключ у Налаштуваннях.');
  }

  let lastGroupErr: any = null;
  for (let keyIdx = 0; keyIdx < candidateKeys.length; keyIdx++) {
    try {
      return await generateChatResponseWithKey(candidateKeys[keyIdx], modelId, prompt, history, options);
    } catch (err: any) {
      const isGroupErr = Boolean(
        err?.isGroupAccess ||
        isGroupAccessError(err?.message, err?.statusCode) ||
        isNoChannelError(err?.message, err?.statusCode)
      );
      if (isGroupErr && keyIdx < candidateKeys.length - 1) {
        lastGroupErr = err;
        continue;
      }
      throw err;
    }
  }
  throw lastGroupErr || new Error('Модель недоступна для налаштованих ключів API');
}

async function generateChatResponseWithKey(
  apiKey: string,
  modelId: string,
  prompt: string,
  history: Message[],
  options?: ChatRequestOptions
): Promise<string> {
  const workingMessages: any[] = buildInitialApiMessages(history, prompt, options);
  const executedQueries: string[] = [];
  const executedReadUrls: string[] = [];
  const executedWikiQueries: string[] = [];
  const executedCalculations: string[] = [];
  const executedYoutubeUrls: string[] = [];
  const activeTools = getEnabledTools(options);
  const reasoningProfile =
    options?.reasoningProfile ||
    detectModelReasoningProfile({
      modelId,
      supportedParameters: options?.supportedParameters
    });
  let activeApiEffort: ApiReasoningEffortValue | undefined = resolveApiReasoningEffort(
    reasoningProfile,
    options?.reasoningEffort
  );
  if (
    reasoningProfile.reasoningMode === 'universal' &&
    options?.reasoningEffort &&
    options.reasoningEffort !== 'auto'
  ) {
    injectUniversalReasoningDirective(workingMessages, options.reasoningEffort);
  }
  const initialThinkingStatus = getThinkingStatusLabel(
    options?.reasoningEffort,
    reasoningProfile.defaultActive,
    reasoningProfile.configurable
  );
  if (initialThinkingStatus) {
    options?.onStatusChange?.(initialThinkingStatus);
  }
  const MAX_TOOL_ROUNDS = 5;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const enableTools = activeTools.length > 0 && round < MAX_TOOL_ROUNDS;

    if (round > 0) {
      await sleepWithAbort(900);
    }

    let data: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const bodyPayload: Record<string, any> = {
        model: modelId,
        messages: workingMessages,
        stream: false
      };
      if (activeApiEffort) {
        bodyPayload.reasoning_effort = activeApiEffort;
      }
      if (enableTools) {
        bodyPayload.tools = activeTools;
        bodyPayload.tool_choice = 'auto';
      }

      try {
        data = await fetchWithFallback('/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(bodyPayload)
        });
        break;
      } catch (err: any) {
        if (
          activeApiEffort &&
          attempt < 2 &&
          isReasoningParamError(err?.rawErrorData || err?.message, err?.statusCode, activeApiEffort)
        ) {
          if (activeApiEffort === 'xhigh') {
            activeApiEffort = 'high';
          } else {
            activeApiEffort = undefined;
            if (options?.reasoningEffort && options.reasoningEffort !== 'auto') {
              injectUniversalReasoningDirective(workingMessages, options.reasoningEffort);
            }
          }
          continue;
        }
        throw err;
      }
    }

    const choice = data?.choices?.[0];
    const message = choice?.message;

    if (message?.tool_calls && Array.isArray(message.tool_calls) && message.tool_calls.length > 0 && round < MAX_TOOL_ROUNDS) {
      workingMessages.push({
        role: 'assistant',
        content: message.content || null,
        tool_calls: message.tool_calls
      });

      for (const tc of message.tool_calls) {
        if (tc.function?.name === 'web_search') {
          const searchQuery = parseToolQuery(tc.function.arguments || '{}');
          options?.onStatusChange?.(`Шукаю в мережі: «${searchQuery || '...'}»`);

          if (searchQuery && !executedQueries.includes(searchQuery)) {
            executedQueries.push(searchQuery);
            options?.onSearchQueries?.([...executedQueries]);
          }

          const searchResultJson = await executeWebSearch(
            options?.searchUrl || DEFAULT_SEARCH_URL,
            searchQuery,
            undefined,
            !!options?.webReaderEnabled
          );

          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: searchResultJson
          });
        } else if (tc.function?.name === 'read_webpage') {
          const targetUrl = parseToolUrl(tc.function.arguments || '{}');
          options?.onStatusChange?.(`Читаю сторінку: ${targetUrl || '...'}`);

          const pageContent = await executeReadWebpage(targetUrl);

          if (targetUrl && !pageContent.startsWith('Помилка:') && !executedReadUrls.includes(targetUrl)) {
            executedReadUrls.push(targetUrl);
            options?.onReadUrls?.([...executedReadUrls]);
          }

          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: pageContent
          });
        } else if (tc.function?.name === 'search_wikipedia') {
          const { query: wikiQuery, lang: wikiLang } = parseWikipediaArgs(tc.function.arguments || '{}');
          options?.onStatusChange?.(`Пошук у Вікіпедії: «${wikiQuery || '...'}»`);

          if (wikiQuery && !executedWikiQueries.includes(wikiQuery)) {
            executedWikiQueries.push(wikiQuery);
            options?.onWikipediaQueries?.([...executedWikiQueries]);
          }

          const wikiResult = await executeWikipediaSearch(wikiQuery, wikiLang);

          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: wikiResult
          });
        } else if (tc.function?.name === 'calculate_js') {
          const { expression: calcExpr, description: calcDesc } = parseCalculateArgs(tc.function.arguments || '{}');
          const calcLabel = (calcDesc || calcExpr || '...').trim();
          const shortCalcLabel = calcLabel.length > 60 ? `${calcLabel.slice(0, 60)}…` : calcLabel;
          options?.onStatusChange?.(`Обчислення: ${shortCalcLabel}`);

          if (shortCalcLabel && !executedCalculations.includes(shortCalcLabel)) {
            executedCalculations.push(shortCalcLabel);
            options?.onCalculations?.([...executedCalculations]);
          }

          const calcOutput = await executeCalculateJs(calcExpr, calcDesc);

          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: calcOutput
          });
        } else if (tc.function?.name === 'read_youtube') {
          const targetUrl = parseToolUrl(tc.function.arguments || '{}');
          options?.onStatusChange?.('Аналізую YouTube-відео...');

          const ytContent = await executeReadYoutube(targetUrl);
          const normalizedVid = extractYouTubeVideoId(targetUrl);
          const displayYoutubeUrl = normalizedVid ? `https://youtu.be/${normalizedVid}` : targetUrl;

          if (displayYoutubeUrl && !ytContent.startsWith('Помилка:') && !executedYoutubeUrls.includes(displayYoutubeUrl)) {
            executedYoutubeUrls.push(displayYoutubeUrl);
            options?.onYoutubeUrls?.([...executedYoutubeUrls]);
          }

          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: ytContent
          });
        } else {
          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function?.name || 'unknown',
            content: JSON.stringify({ error: `Невідомий інструмент: ${tc.function?.name}` })
          });
        }
      }
      options?.onStatusChange?.('Аналізую отримані дані...');
      continue;
    }

    options?.onStatusChange?.(null);

    if (choice) {
      const rawText = message?.content || choice.text || "";
      const cleanedText = stripInlineThinkBlocks(rawText);
      return cleanedText || rawText;
    }
    throw new Error("Некоректна відповідь від API");
  }

  options?.onStatusChange?.(null);
  throw new Error("Перевищено кількість викликів інструментів пошуку");
}

/**
 * Helper to package a generated image or video URL / base64 into a Firestore-safe MediaAttachment.
 * Heavy Base64 blobs are stored in IndexedDB (3-day TTL) while Firestore holds only a URL or tiny <65KB preview.
 */
async function buildSafeMediaAttachment(
  rawSource: string,
  type: 'image' | 'video',
  prompt: string,
  mimeHint?: string
): Promise<MediaAttachment> {
  const mediaId = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const trimmed = (rawSource || '').trim();

  if (trimmed.startsWith('data:') || (!/^https?:\/\//i.test(trimmed) && trimmed.length > 256)) {
    const mime =
      mimeHint ||
      (trimmed.match(/^data:([^;]+);/i)?.[1]) ||
      (type === 'video' ? 'video/mp4' : 'image/png');
    const dataUrl = trimmed.startsWith('data:') ? trimmed : `data:${mime};base64,${trimmed}`;
    const localRef = await saveTempMediaBlob(mediaId, dataUrl, mime);
    const tinyThumb = type === 'image' ? await createTinyImageThumbnail(dataUrl) : null;

    return {
      id: mediaId,
      type,
      url: tinyThumb || '',
      ...(localRef ? { localRef } : {}),
      mimeType: mime,
      prompt
    };
  }

  return {
    id: mediaId,
    type,
    url: trimmed,
    mimeType: mimeHint || (type === 'video' ? 'video/mp4' : 'image/png'),
    prompt
  };
}

/**
 * Extracts media URLs / base64 payloads from OpenAI / New API chat completion responses
 * (used as fallback when image/video models are routed via /v1/chat/completions).
 */
async function extractMediaFromChatCompletionData(
  data: any,
  preferredType: 'image' | 'video',
  prompt: string
): Promise<{ text: string; mediaItems: MediaAttachment[] }> {
  const choice = data?.choices?.[0];
  const msg = choice?.message;
  const mediaItems: MediaAttachment[] = [];
  let text = '';

  const rawContent = msg?.content ?? choice?.text ?? '';
  if (typeof rawContent === 'string') {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    const textParts: string[] = [];
    for (const part of rawContent) {
      if (typeof part === 'string') {
        textParts.push(part);
      } else if (part?.type === 'text' && part.text) {
        textParts.push(part.text);
      } else if (part?.type === 'image_url' && part.image_url?.url) {
        mediaItems.push(await buildSafeMediaAttachment(part.image_url.url, 'image', prompt));
      } else if (part?.inline_data?.data) {
        const mime = part.inline_data.mime_type || 'image/png';
        mediaItems.push(
          await buildSafeMediaAttachment(`data:${mime};base64,${part.inline_data.data}`, 'image', prompt, mime)
        );
      }
    }
    text = textParts.join('\n').trim();
  }

  // Some New API channels attach images/videos in `message.images` or `data.data`
  const extraImages = msg?.images || data?.images;
  if (Array.isArray(extraImages)) {
    for (const img of extraImages) {
      const url = typeof img === 'string' ? img : (img?.url || img?.image_url?.url || img?.b64_json);
      if (url) {
        mediaItems.push(await buildSafeMediaAttachment(url, 'image', prompt));
      }
    }
  }

  // Extract Markdown image tags ![alt](url) or direct media links from text
  if (text) {
    const mdImgRegex = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = mdImgRegex.exec(text)) !== null) {
      const src = m[2];
      const isVid = /\.(mp4|webm|mov)(?:\?|$)/i.test(src) || preferredType === 'video';
      mediaItems.push(await buildSafeMediaAttachment(src, isVid ? 'video' : 'image', prompt));
    }
    if (mediaItems.length > 0) {
      text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '').trim();
    }

    // Extract raw data:image/ or direct .mp4/.webm URLs if no markdown tag was used
    if (mediaItems.length === 0) {
      const directMediaMatch =
        text.match(/(data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+)/i) ||
        text.match(/(https?:\/\/[^\s"'<>]+\.(?:mp4|webm|mov|png|jpe?g|webp)(?:\?[^\s"'<>]*)?)/i);
      if (directMediaMatch?.[1]) {
        const foundUrl = directMediaMatch[1];
        const isVid = /\.(mp4|webm|mov)(?:\?|$)/i.test(foundUrl) || preferredType === 'video';
        mediaItems.push(await buildSafeMediaAttachment(foundUrl, isVid ? 'video' : 'image', prompt));
        text = text.replace(foundUrl, '').trim();
      }
    }
  }

  return { text, mediaItems };
}

/**
 * Generates an image via New API v1.0.0 (`POST /v1/images/generations`),
 * automatically falling back to `/v1/chat/completions` for chat-wrapped image models (e.g. gemini-*-image).
 */
export async function generateMediaImage(
  apiKey: string,
  modelId: string,
  prompt: string,
  signal?: AbortSignal,
  options?: {
    systemPrompt?: string;
    onStatusChange?: (status: string | null) => void;
    channelGroup?: ChannelGroup | ChannelGroup[];
  }
): Promise<{ text: string; mediaItems: MediaAttachment[] }> {
  const candidateKeys = getCandidateApiKeysForModel(apiKey, modelId, options?.channelGroup);
  if (candidateKeys.length === 0) {
    throw new Error('Не вказано API ключ. Додайте ключ у Налаштуваннях.');
  }

  let lastGroupErr: any = null;
  for (let keyIdx = 0; keyIdx < candidateKeys.length; keyIdx++) {
    try {
      return await generateMediaImageWithKey(candidateKeys[keyIdx], modelId, prompt, signal, options);
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
      const isGroupErr = Boolean(
        err?.isGroupAccess ||
        isGroupAccessError(err?.message, err?.statusCode) ||
        isNoChannelError(err?.message, err?.statusCode)
      );
      if (isGroupErr && keyIdx < candidateKeys.length - 1) {
        lastGroupErr = err;
        continue;
      }
      throw err;
    }
  }
  throw lastGroupErr || new Error('Модель генерації зображень недоступна для налаштованих ключів API');
}

async function generateMediaImageWithKey(
  apiKey: string,
  modelId: string,
  prompt: string,
  signal?: AbortSignal,
  options?: { systemPrompt?: string; onStatusChange?: (status: string | null) => void }
): Promise<{ text: string; mediaItems: MediaAttachment[] }> {
  const baseUrl = BASE_URLS[0];
  const effectivePrompt = options?.systemPrompt?.trim()
    ? `${options.systemPrompt.trim()}\n\n${prompt.trim()}`
    : prompt.trim();

  options?.onStatusChange?.('Генерую зображення...');

  const headers = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json'
  };

  // 1. Primary: OpenAI / New API /v1/images/generations
  const imgRes = await fetch(`${baseUrl}/images/generations`, {
    method: 'POST',
    credentials: 'omit',
    headers,
    body: JSON.stringify({
      model: modelId,
      prompt: effectivePrompt,
      n: 1
    }),
    signal
  });

  if (imgRes.status === 401) {
    throw new Error('Невірний API ключ (помилка 401). Перевірте налаштування.');
  }
  if (imgRes.status === 402) {
    throw new Error('Недостатньо коштів на балансі (помилка 402). Поповніть рахунок.');
  }

  if (imgRes.ok) {
    const data = await imgRes.json();
    const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : [data]);
    const mediaItems: MediaAttachment[] = [];
    const notes: string[] = [];

    for (const item of list) {
      const src = item?.url || item?.image_url || item?.b64_json;
      if (src) {
        mediaItems.push(await buildSafeMediaAttachment(src, 'image', prompt));
      }
      if (item?.revised_prompt && typeof item.revised_prompt === 'string') {
        notes.push(item.revised_prompt);
      }
    }

    if (mediaItems.length > 0) {
      options?.onStatusChange?.(null);
      return {
        text: notes.length > 0 ? `*Промпт моделі:* ${notes[0]}` : '',
        mediaItems
      };
    }
  }

  // Check if error is unrecoverable (401/402/429/group access) vs endpoint mismatch (400/404/405/501)
  let primaryErrData: any = null;
  if (!imgRes.ok) {
    try {
      primaryErrData = await imgRes.json();
    } catch {
      primaryErrData = await imgRes.text().catch(() => '');
    }
    if (isGroupAccessError(primaryErrData, imgRes.status)) {
      const groupErr: any = new Error(formatApiError(primaryErrData, imgRes.status));
      groupErr.statusCode = imgRes.status;
      groupErr.isGroupAccess = true;
      throw groupErr;
    }
    if (isRateLimitError(primaryErrData, imgRes.status)) {
      throw new Error(formatApiError(primaryErrData, imgRes.status));
    }
  }

  // 2. Fallback: chat-wrapped image generation models (e.g. gpt-4o-image / gemini-2.5-flash-image)
  const chatRes = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: modelId,
      messages: [{ role: 'user', content: effectivePrompt }],
      stream: false
    }),
    signal
  });

  if (chatRes.ok) {
    const chatData = await chatRes.json();
    const extracted = await extractMediaFromChatCompletionData(chatData, 'image', prompt);
    if (extracted.mediaItems.length > 0 || extracted.text) {
      options?.onStatusChange?.(null);
      return extracted;
    }
  } else {
    let chatErrData: any = null;
    try {
      chatErrData = await chatRes.json();
    } catch {
      chatErrData = await chatRes.text().catch(() => '');
    }
    if (isGroupAccessError(chatErrData, chatRes.status)) {
      const groupErr: any = new Error(formatApiError(chatErrData, chatRes.status));
      groupErr.statusCode = chatRes.status;
      groupErr.isGroupAccess = true;
      throw groupErr;
    }
  }

  options?.onStatusChange?.(null);
  throw new Error(formatApiError(primaryErrData, imgRes.status) || 'Не вдалося згенерувати зображення');
}

/**
 * Generates video via New API v1.0.0 async task endpoints:
 * Primary: `POST /v1/video/generations` -> poll `GET /v1/video/generations/{task_id}`
 * Secondary: `POST /v1/videos` -> poll `GET /v1/videos/{video_id}` (+ auth `/content` fetch fallback)
 */
export async function generateMediaVideo(
  apiKey: string,
  modelId: string,
  prompt: string,
  signal?: AbortSignal,
  options?: {
    systemPrompt?: string;
    onStatusChange?: (status: string | null) => void;
    channelGroup?: ChannelGroup | ChannelGroup[];
  }
): Promise<{ text: string; mediaItems: MediaAttachment[] }> {
  const candidateKeys = getCandidateApiKeysForModel(apiKey, modelId, options?.channelGroup);
  if (candidateKeys.length === 0) {
    throw new Error('Не вказано API ключ. Додайте ключ у Налаштуваннях.');
  }

  let lastGroupErr: any = null;
  for (let keyIdx = 0; keyIdx < candidateKeys.length; keyIdx++) {
    try {
      return await generateMediaVideoWithKey(candidateKeys[keyIdx], modelId, prompt, signal, options);
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
      const isGroupErr = Boolean(
        err?.isGroupAccess ||
        isGroupAccessError(err?.message, err?.statusCode) ||
        isNoChannelError(err?.message, err?.statusCode)
      );
      if (isGroupErr && keyIdx < candidateKeys.length - 1) {
        lastGroupErr = err;
        continue;
      }
      throw err;
    }
  }
  throw lastGroupErr || new Error('Модель генерації відео недоступна для налаштованих ключів API');
}

async function generateMediaVideoWithKey(
  apiKey: string,
  modelId: string,
  prompt: string,
  signal?: AbortSignal,
  options?: { systemPrompt?: string; onStatusChange?: (status: string | null) => void }
): Promise<{ text: string; mediaItems: MediaAttachment[] }> {
  const baseUrl = BASE_URLS[0];
  const effectivePrompt = options?.systemPrompt?.trim()
    ? `${options.systemPrompt.trim()}\n\n${prompt.trim()}`
    : prompt.trim();

  const headers = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json'
  };

  options?.onStatusChange?.('Надсилаю завдання на генерацію відео...');

  let submitRoute: 'video/generations' | 'videos' = 'video/generations';
  let submitRes = await fetch(`${baseUrl}/video/generations`, {
    method: 'POST',
    credentials: 'omit',
    headers,
    body: JSON.stringify({ model: modelId, prompt: effectivePrompt }),
    signal
  });

  // If gateway routes OpenAI Sora-style /v1/videos instead of /v1/video/generations
  if (submitRes.status === 404 || submitRes.status === 405 || submitRes.status === 501) {
    submitRoute = 'videos';
    submitRes = await fetch(`${baseUrl}/videos`, {
      method: 'POST',
      credentials: 'omit',
      headers,
      body: JSON.stringify({ model: modelId, prompt: effectivePrompt }),
      signal
    });
  }

  if (submitRes.status === 401) {
    throw new Error('Невірний API ключ (помилка 401). Перевірте налаштування.');
  }
  if (submitRes.status === 402) {
    throw new Error('Недостатньо коштів на балансі (помилка 402). Поповніть рахунок.');
  }

  // Fallback for chat-wrapped video models if neither video endpoint matched
  if (submitRes.status === 404 || submitRes.status === 405 || submitRes.status === 501) {
    options?.onStatusChange?.('Генерую відео...');
    const chatRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      credentials: 'omit',
      headers,
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: effectivePrompt }],
        stream: false
      }),
      signal
    });
    if (chatRes.ok) {
      const chatData = await chatRes.json();
      const extracted = await extractMediaFromChatCompletionData(chatData, 'video', prompt);
      if (extracted.mediaItems.length > 0 || extracted.text) {
        options?.onStatusChange?.(null);
        return extracted;
      }
    }
  }

  if (!submitRes.ok) {
    let errData: any = null;
    try {
      errData = await submitRes.json();
    } catch {
      errData = await submitRes.text().catch(() => '');
    }
    options?.onStatusChange?.(null);
    const err: any = new Error(formatApiError(errData, submitRes.status));
    err.statusCode = submitRes.status;
    err.isGroupAccess = isGroupAccessError(errData, submitRes.status);
    throw err;
  }

  const submitData = await submitRes.json();
  const payloadObj = submitData?.data && typeof submitData.data === 'object' ? submitData.data : submitData;

  const immediateUrl =
    payloadObj?.url ||
    payloadObj?.video_url ||
    payloadObj?.output?.url ||
    payloadObj?.result?.url;

  if (immediateUrl && typeof immediateUrl === 'string') {
    options?.onStatusChange?.(null);
    const attachment = await buildSafeMediaAttachment(immediateUrl, 'video', prompt);
    return { text: '', mediaItems: [attachment] };
  }

  const taskId = payloadObj?.task_id || payloadObj?.id || submitData?.task_id || submitData?.id;
  if (!taskId) {
    options?.onStatusChange?.(null);
    throw new Error('Сервер не повернув ідентифікатор відео-завдання');
  }

  // Poll task status up to ~6 minutes (100 attempts x 3.5s)
  const MAX_POLLS = 100;
  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    await sleepWithAbort(attempt === 0 ? 2500 : 3500, signal);

    const statusRes = await fetch(`${baseUrl}/${submitRoute}/${encodeURIComponent(taskId)}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      signal
    });

    if (!statusRes.ok) {
      if (statusRes.status === 401 || statusRes.status === 402) {
        throw new Error(formatApiError(null, statusRes.status));
      }
      continue;
    }

    const statusJson = await statusRes.json();
    const taskObj = statusJson?.data && typeof statusJson.data === 'object' ? statusJson.data : statusJson;
    const rawStatus = String(taskObj?.status || '').toLowerCase();
    const progressStr = taskObj?.progress ? ` (${String(taskObj.progress).replace(/%+$/, '')}%)` : '';

    if (rawStatus === 'failed' || rawStatus === 'error' || rawStatus === 'cancelled' || rawStatus === 'canceled') {
      const reason =
        taskObj?.error?.message ||
        taskObj?.fail_reason ||
        taskObj?.message ||
        statusJson?.message ||
        'Не вдалося згенерувати відео';
      options?.onStatusChange?.(null);
      throw new Error(typeof reason === 'string' ? reason : JSON.stringify(reason));
    }

    if (rawStatus === 'succeeded' || rawStatus === 'completed' || rawStatus === 'success' || rawStatus === 'done') {
      const finalVideoUrl =
        taskObj?.url ||
        taskObj?.video_url ||
        taskObj?.output?.url ||
        taskObj?.result?.url ||
        taskObj?.outputs?.[0]?.url ||
        taskObj?.data?.url;

      if (finalVideoUrl && typeof finalVideoUrl === 'string') {
        options?.onStatusChange?.(null);
        const attachment = await buildSafeMediaAttachment(finalVideoUrl, 'video', prompt);
        return { text: '', mediaItems: [attachment] };
      }

      // OpenAI /v1/videos/{id}/content binary endpoint (requires Bearer header -> fetch to local IndexedDB Blob)
      if (submitRoute === 'videos') {
        options?.onStatusChange?.('Завантажую готове відео...');
        const contentRes = await fetch(`${baseUrl}/videos/${encodeURIComponent(taskId)}/content`, {
          method: 'GET',
          headers: { 'Authorization': `Bearer ${apiKey}` },
          signal
        });
        if (contentRes.ok) {
          const videoBlob = await contentRes.blob();
          const mediaId = `video_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const localRef = await saveTempMediaBlob(mediaId, videoBlob, videoBlob.type || 'video/mp4');
          options?.onStatusChange?.(null);
          return {
            text: '',
            mediaItems: [
              {
                id: mediaId,
                type: 'video',
                url: '',
                localRef,
                mimeType: videoBlob.type || 'video/mp4',
                prompt
              }
            ]
          };
        }
      }

      options?.onStatusChange?.(null);
      throw new Error('Відео готове, але сервер не повернув посилання на файл');
    }

    if (rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'submitted') {
      options?.onStatusChange?.(`Відео в черзі на рендеринг${progressStr}...`);
    } else {
      options?.onStatusChange?.(`Генерую відео${progressStr}...`);
    }
  }

  options?.onStatusChange?.(null);
  throw new Error('Перевищено час очікування генерації відео. Перевірте статус пізніше.');
}

/**
 * Resolves Pinterest shortlinks (pin.it/...), Pinterest pins, Giphy,
 * or generic web pages containing video to extract the direct HD .mp4 stream.
 */
export async function resolveMediaLink(url: string): Promise<{
  success: boolean;
  mediaUrl?: string;
  mediaType?: 'video' | 'gif' | 'image';
  title?: string;
  posterUrl?: string;
  error?: string;
}> {
  if (!url || !url.trim()) {
    return { success: false, error: 'Вкажіть посилання' };
  }

  const cleanUrl = url.trim();

  // If already direct mp4/gif/image
  const lower = cleanUrl.toLowerCase().split('?')[0];
  if (lower.endsWith('.mp4') || lower.endsWith('.webm') || lower.endsWith('.mov') || lower.endsWith('.m4v')) {
    return { success: true, mediaUrl: cleanUrl, mediaType: 'video' };
  }
  if (lower.endsWith('.gif')) {
    return { success: true, mediaUrl: cleanUrl, mediaType: 'gif' };
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp')) {
    return { success: true, mediaUrl: cleanUrl, mediaType: 'image' };
  }

  try {
    const res = await fetch(`/api/resolve-media?url=${encodeURIComponent(cleanUrl)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err: any) {
    console.warn('Media resolution error:', err);
    return {
      success: false,
      error: err.message || 'Не вдалося розпізнати відео'
    };
  }
}

