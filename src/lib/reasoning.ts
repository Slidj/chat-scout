import { ModelMediaType, ReasoningEffort, ReasoningSupportOverride } from '../types';

export type ApiReasoningEffortValue = 'low' | 'medium' | 'high' | 'xhigh';

export type ReasoningEngineMode = 'native' | 'universal' | 'none';

export interface ModelReasoningProfile {
  supported: boolean;
  configurable: boolean;
  reasoningMode: ReasoningEngineMode;
  defaultActive: boolean;
  alwaysOn: boolean;
  availableEfforts: ReasoningEffort[];
  maxApiValue: 'xhigh' | 'high';
  familyLabel: string;
  defaultBehaviorUk: string;
  parameterNoteUk: string;
}

export interface ReasoningEffortMeta {
  id: ReasoningEffort;
  label: string;
  shortLabel: string;
  description: string;
  costHint: string;
}

export const REASONING_EFFORT_ORDER: ReasoningEffort[] = ['auto', 'low', 'medium', 'high', 'max'];

export const REASONING_EFFORT_META: Record<ReasoningEffort, ReasoningEffortMeta> = {
  auto: {
    id: 'auto',
    label: 'Авто (стандартний)',
    shortLabel: 'Авто',
    description: 'Стандартна поведінка моделі без примусової зміни рівня міркувань.',
    costHint: 'Базова витрата'
  },
  low: {
    id: 'low',
    label: 'Низький',
    shortLabel: 'Низький',
    description: 'Швидка перевірка фактів і коротке обмірковування перед відповіддю.',
    costHint: '+ мінімум токенів'
  },
  medium: {
    id: 'medium',
    label: 'Середній',
    shortLabel: 'Середній',
    description: 'Оптимальний баланс між глибиною логіки, часом очікування та ціною.',
    costHint: '+ помірно токенів'
  },
  high: {
    id: 'high',
    label: 'Високий',
    shortLabel: 'Високий',
    description: 'Детальний покроковий аналіз для складного коду, математики й стратегій.',
    costHint: '+ багато токенів і часу'
  },
  max: {
    id: 'max',
    label: 'Максимальний',
    shortLabel: 'Макс',
    description: 'Надвисокий рівень зусиль (xhigh / глибока самоперевірка) для найскладніших задач.',
    costHint: 'Макс. витрата балансу й часу'
  }
};

function hasSupportedReasoningParam(supportedParameters?: string[]): boolean {
  if (!Array.isArray(supportedParameters) || supportedParameters.length === 0) return false;
  return supportedParameters.some((p) => {
    const clean = String(p || '').trim().toLowerCase();
    return (
      clean === 'reasoning' ||
      clean === 'reasoning_effort' ||
      clean === 'include_reasoning' ||
      clean === 'thinking' ||
      clean === 'thinking_budget'
    );
  });
}

function isExplicitNonThinkingVariant(text: string): boolean {
  return /(?:^|[-_/:.\s])(non-?thinking|nothinking|no-?think|instant|chat-only)(?:[-_/:.\s]|$)/i.test(text);
}

function hasAlwaysActiveThinkingHint(descLower: string): boolean {
  if (!descLower) return false;
  return /(мислення завжди активне|міркування завжди активн|завжди активне|always[- ]on|always active|thinking is active by default|увімкнено за замовчуванням)/i.test(
    descLower
  );
}

function hasDescriptionReasoningHint(descLower: string): boolean {
  if (!descLower) return false;
  if (/(не підтримує міркуван|без міркуван|without thinking|no thinking|not a reasoning)/i.test(descLower)) {
    return false;
  }
  return /(мислення завжди активне|рівень зусиль|зусиль міркуван|ланцюжок роздум|міркуван[няь]|adaptive thinking|extended thinking|reasoning[-_ ]?effort|thinking[-_ ]?(budget|mode|level|effort)|chain[- ]of[- ]thought|головним важелем для компромісу)/i.test(
    descLower
  );
}

/**
 * Extracts a numeric major.minor version token near a family keyword.
 * Handles formats like "claude-sonnet-5-5", "Claude Sonnet 5.5", "claude-4.6-opus", "gpt-5.4", "gemini-4-pro".
 */
function extractVersionNearFamily(text: string, familyRegex: RegExp): number | null {
  if (!familyRegex.test(text)) return null;

  const matches = text.matchAll(
    /(?:claude|cloude|sonnet|opus|haiku|gpt|gemini|gemma|deepseek|grok|qwen|glm|seed|v)[\s._/-]*(\d{1,2})(?!\d)(?:[._-](\d)(?!\d))?/gi
  );

  let bestVersion: number | null = null;
  for (const m of matches) {
    const major = Number(m[1]);
    const minorRaw = m[2];
    if (!Number.isFinite(major)) continue;
    if (major >= 20) continue;
    const minor = minorRaw !== undefined ? Number(minorRaw) : 0;
    const ver = major + minor / 10;
    if (bestVersion === null || ver > bestVersion) {
      bestVersion = ver;
    }
  }
  return bestVersion;
}

/**
 * Universal reasoning capability detector for ALL model generations (older, mid-tier, and flagship):
 * - 'native': model/gateway supports API `reasoning_effort` (auto-falls back to universal CoT if rejected)
 * - 'universal': classic/older or uncatalogued text models (e.g. GPT-4o-mini, GPT-4.1, Claude 3.5, Gemini 2.0, Llama)
 *   where selecting an effort activates structured hidden <think> reasoning without sending unsupported API params
 * - 'none': image/video/audio media models or explicitly disabled by Admin
 */
export function detectModelReasoningProfile(params: {
  modelId: string;
  modelName?: string;
  modelDescription?: string;
  modelType?: ModelMediaType;
  supportedEndpoints?: string[];
  supportedParameters?: string[];
  reasoningSupport?: ReasoningSupportOverride;
}): ModelReasoningProfile {
  const rawId = (params.modelId || '').trim();
  const id = rawId.toLowerCase();
  const nameLower = (params.modelName || '').trim().toLowerCase();
  const descLower = (params.modelDescription || '').trim().toLowerCase();
  const combined = `${id} ${nameLower}`.trim();

  if (!rawId || params.modelType === 'image' || params.modelType === 'video') {
    return {
      supported: false,
      configurable: false,
      reasoningMode: 'none',
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto'],
      maxApiValue: 'high',
      familyLabel: 'Медіа-модель',
      defaultBehaviorUk: 'Модель генерує зображення або відео і не використовує режим текстових міркувань.',
      parameterNoteUk: 'Керування міркуваннями недоступне'
    };
  }

  // Explicit admin override takes absolute precedence (except for media models)
  if (params.reasoningSupport === 'disabled') {
    return {
      supported: false,
      configurable: false,
      reasoningMode: 'none',
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto'],
      maxApiValue: 'high',
      familyLabel: 'Вимкнено адміністратором',
      defaultBehaviorUk: 'Керування рівнем міркувань вимкнено в налаштуваннях цієї моделі.',
      parameterNoteUk: 'Параметр міркувань вимкнено'
    };
  }

  if (params.reasoningSupport === 'always' || params.reasoningSupport === 'enabled') {
    const isAlways = params.reasoningSupport === 'always';
    return {
      supported: true,
      configurable: true,
      reasoningMode: 'native',
      defaultActive: isAlways,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'xhigh',
      familyLabel: isAlways ? 'Нативний (завжди увімк.)' : 'Нативний (за запитом)',
      defaultBehaviorUk: isAlways
        ? 'Мислення завжди активне у стандартному режимі; вибір зусиль регулює баланс між глибиною, часом та вартістю.'
        : 'У режимі «Авто» модель працює стандартно, а вибір рівня активує розширені міркування.',
      parameterNoteUk: 'Налаштовано адміністратором (нативний + авторезерв CoT)'
    };
  }

  const endpoints = Array.isArray(params.supportedEndpoints)
    ? params.supportedEndpoints.map((e) => String(e).toLowerCase())
    : [];
  const hasOnlyMediaEndpoints =
    endpoints.length > 0 &&
    !endpoints.some((e) => e === 'openai' || e === 'openai-response' || e === 'anthropic' || e === 'gemini');

  if (hasOnlyMediaEndpoints || /(whisper|tts|embedding|rerank|moderation|dall-e|flux|midjourney|sora|veo|kling)/i.test(id)) {
    return {
      supported: false,
      configurable: false,
      reasoningMode: 'none',
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto'],
      maxApiValue: 'high',
      familyLabel: 'Спеціалізована модель',
      defaultBehaviorUk: 'Ця модель не призначена для покрокових логічних міркувань.',
      parameterNoteUk: 'Керування міркуваннями недоступне'
    };
  }

  const apiAdvertisesReasoning = hasSupportedReasoningParam(params.supportedParameters);
  const descAlwaysActive = hasAlwaysActiveThinkingHint(descLower);
  const descHasReasoning = hasDescriptionReasoningHint(descLower);

  // Instant / Non-thinking variants don't use native reasoning_effort, so use Universal CoT on demand
  if (isExplicitNonThinkingVariant(combined) && !apiAdvertisesReasoning && !descHasReasoning) {
    return {
      supported: true,
      configurable: true,
      reasoningMode: 'universal',
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'high',
      familyLabel: 'Швидка модель · Універсальний CoT',
      defaultBehaviorUk:
        'Модель працює у швидкому режимі («Авто»). Вибір рівня нижче активує прихований покроковий аналіз перед відповіддю.',
      parameterNoteUk: 'Універсальний покроковий режим (<think>)'
    };
  }

  // 1. Anthropic Claude (3.7+, 4.x, 4.5, 4.6, 5.x, 5.5, 6.x...)
  if (/(?:claude|cloude)/i.test(combined)) {
    const claudeVer = extractVersionNearFamily(combined, /(?:claude|cloude)/i);
    const hasThinkingKeyword = /thinking|reason/i.test(combined) || apiAdvertisesReasoning || descHasReasoning;

    if ((claudeVer !== null && claudeVer >= 3.7) || hasThinkingKeyword) {
      const isAdaptiveGen = (claudeVer !== null && claudeVer >= 4.5) || descHasReasoning;
      const isAlwaysOnDefault =
        (claudeVer !== null && claudeVer >= 4.6) ||
        /thinking/i.test(combined) ||
        descAlwaysActive;

      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: isAlwaysOnDefault,
        alwaysOn: false,
        availableEfforts: isAdaptiveGen
          ? ['auto', 'low', 'medium', 'high', 'max']
          : ['auto', 'low', 'medium', 'high'],
        maxApiValue: isAdaptiveGen ? 'xhigh' : 'high',
        familyLabel: isAdaptiveGen ? 'Anthropic Adaptive Thinking' : 'Anthropic Extended Thinking',
        defaultBehaviorUk: isAlwaysOnDefault
          ? 'Мислення активне за замовчуванням — рівень зусиль дозволяє збалансувати глибину аналізу, затримку та вартість.'
          : 'У режимі «Авто» модель відповідає швидко, а при виборі рівня вмикає розширені міркування.',
        parameterNoteUk: isAdaptiveGen
          ? 'Нативний API (low / medium / high / max)'
          : 'Нативний Extended Thinking (low / medium / high)'
      };
    }
  }

  // 2. OpenAI GPT-5+, GPT-6+, gpt-oss, o1/o3/o4/o5 series
  if (/(?:^|[/._\-\s])gpt[-_.\s]*([5-9]|\d{2})/i.test(combined) || /(?:^|[/._\-\s])gpt[-_.\s]*oss/i.test(combined)) {
    const gptVer = extractVersionNearFamily(combined, /gpt/i);
    const supportsXhigh =
      /(o3-pro|gpt-5-pro|codex-max)/i.test(combined) || (gptVer !== null && gptVer >= 5.2);
    const isOss = /gpt[-_.\s]*oss/i.test(combined);

    return {
      supported: true,
      configurable: true,
      reasoningMode: 'native',
      defaultActive: true,
      alwaysOn: isOss,
      availableEfforts: supportsXhigh ? ['auto', 'low', 'medium', 'high', 'max'] : ['auto', 'low', 'medium', 'high'],
      maxApiValue: supportsXhigh ? 'xhigh' : 'high',
      familyLabel: supportsXhigh
        ? 'OpenAI Reasoning (xhigh)'
        : isOss
          ? 'OpenAI gpt-oss Reasoning'
          : 'OpenAI GPT-5+',
      defaultBehaviorUk: 'У режимі «Авто» міркування увімкнені за замовчуванням із динамічною глибиною.',
      parameterNoteUk: supportsXhigh
        ? 'Нативний reasoning_effort: low / medium / high / xhigh'
        : 'Нативний reasoning_effort: low / medium / high'
    };
  }

  if (/(?:^|[/._\-\s])o[1345](?:$|[/._\-\s:])/i.test(combined)) {
    const isFixedMini = /o1-preview|o1-mini/i.test(combined);
    const isO3Pro = /o3-pro/i.test(combined);
    return {
      supported: true,
      configurable: !isFixedMini || apiAdvertisesReasoning,
      reasoningMode: 'native',
      defaultActive: true,
      alwaysOn: true,
      availableEfforts:
        isFixedMini && !apiAdvertisesReasoning
          ? ['auto']
          : isO3Pro
            ? ['auto', 'low', 'medium', 'high', 'max']
            : ['auto', 'low', 'medium', 'high'],
      maxApiValue: isO3Pro ? 'xhigh' : 'high',
      familyLabel: 'OpenAI o-серія',
      defaultBehaviorUk: 'Ця модель завжди міркує перед відповіддю (стандартно використовує середній рівень зусиль).',
      parameterNoteUk:
        isFixedMini && !apiAdvertisesReasoning
          ? 'Фіксований режим міркувань провайдера'
          : isO3Pro
            ? 'Нативний reasoning_effort: low / medium / high / xhigh'
            : 'Нативний reasoning_effort: low / medium / high'
    };
  }

  // 3. Google Gemini (2.5, 3.x, 4.x, 5.x, -thinking, -latest) & Gemma (4.x+)
  if (/gemini/i.test(combined)) {
    const gemVer = extractVersionNearFamily(combined, /gemini/i);
    const isModernGemini =
      (gemVer !== null && gemVer >= 2.5) ||
      /gemini[^/]*(?:thinking|pro-latest|flash-latest|hydrogen|ultra)/i.test(combined);

    if (isModernGemini) {
      const isProAlways = /pro/i.test(combined) && (gemVer === null || gemVer < 3);
      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: true,
        alwaysOn: isProAlways,
        availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
        maxApiValue: 'high',
        familyLabel: /pro/i.test(combined) ? 'Google Gemini Thinking Pro' : 'Google Gemini Thinking',
        defaultBehaviorUk:
          'У режимі «Авто» провайдер Google утримує міркування активними з динамічним бюджетом токенів.',
        parameterNoteUk: 'Нативний reasoning_effort (адаптується до thinking бюджету)'
      };
    }
  }

  if (/gemma/i.test(combined)) {
    const gemmaVer = extractVersionNearFamily(combined, /gemma/i);
    if ((gemmaVer !== null && gemmaVer >= 4) || /thinking|reasoning/i.test(combined)) {
      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: true,
        alwaysOn: false,
        availableEfforts: ['auto', 'low', 'medium', 'high'],
        maxApiValue: 'high',
        familyLabel: 'Google Gemma Thinking',
        defaultBehaviorUk: 'Gemma підтримує внутрішнє обмірковування; у режимі «Авто» сама регулює глибину.',
        parameterNoteUk: 'Нативний reasoning_effort (автоадаптація на шлюзі)'
      };
    }
  }

  // 4. DeepSeek (R1, R2, Reasoner, V3.1+, V4+)
  if (/deepseek/i.test(combined)) {
    if (/(?:r1|r2|reasoner)/i.test(combined)) {
      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: true,
        alwaysOn: true,
        availableEfforts: ['auto', 'low', 'medium', 'high'],
        maxApiValue: 'high',
        familyLabel: 'DeepSeek Reasoner',
        defaultBehaviorUk: 'Модель DeepSeek R1/R2/Reasoner завжди виконує логічне обмірковування за замовчуванням.',
        parameterNoteUk: 'Нативний reasoning_effort (з авторезервом CoT)'
      };
    }
    const dsVer = extractVersionNearFamily(combined, /deepseek|v/i);
    if ((dsVer !== null && dsVer >= 3.1) || /terminus|thinking/i.test(combined)) {
      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: (dsVer !== null && dsVer >= 4.0) || descAlwaysActive,
        alwaysOn: false,
        availableEfforts: ['auto', 'low', 'medium', 'high'],
        maxApiValue: 'high',
        familyLabel: 'DeepSeek Hybrid Thinking',
        defaultBehaviorUk:
          dsVer !== null && dsVer >= 4.0
            ? 'Модель підтримує глибоке міркування та регулювання зусиль.'
            : 'У режимі «Авто» модель відповідає без тривалих роздумів, а при виборі рівня активує thinking.',
        parameterNoteUk: 'Нативний reasoning_effort: low / medium / high'
      };
    }
  }

  // 5. xAI Grok (3 Mini, 4.x, 5.x, Grok Code / Thinking)
  if (/grok/i.test(combined)) {
    const grokVer = extractVersionNearFamily(combined, /grok/i);
    if (
      /grok[-_.\s]*3[-_.\s]*mini|thinking|reasoning|grok[-_.\s]*code/i.test(combined) ||
      (grokVer !== null && grokVer >= 4)
    ) {
      const isAlwaysThinking = (grokVer !== null && grokVer >= 4) && !/non[-_ ]?reasoning/i.test(combined);
      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: true,
        alwaysOn: isAlwaysThinking,
        availableEfforts: ['auto', 'low', 'medium', 'high'],
        maxApiValue: 'high',
        familyLabel: 'xAI Grok Reasoning',
        defaultBehaviorUk: isAlwaysThinking
          ? 'Grok за замовчуванням вмикає режим міркувань перед кожною відповіддю.'
          : 'У режимі «Авто» провайдер використовує стандартний рівень міркувань Grok.',
        parameterNoteUk: 'Нативний reasoning_effort: low / medium / high'
      };
    }
  }

  // 6. Alibaba Qwen (QwQ, Qwen 3, 3.5, 4+, thinking variants)
  if (/(?:^|[/._\-\s])qwq(?:$|[/._\-\s:])/i.test(combined) || /qwen/i.test(combined)) {
    const isQwq = /qwq/i.test(combined);
    const qwenVer = extractVersionNearFamily(combined, /qwen/i);
    if (
      isQwq ||
      (qwenVer !== null && qwenVer >= 3) ||
      /thinking|reason/i.test(combined)
    ) {
      return {
        supported: true,
        configurable: true,
        reasoningMode: 'native',
        defaultActive: true,
        alwaysOn: isQwq,
        availableEfforts: ['auto', 'low', 'medium', 'high'],
        maxApiValue: 'high',
        familyLabel: isQwq ? 'Qwen QwQ Reasoning' : 'Qwen Hybrid Thinking',
        defaultBehaviorUk: isQwq
          ? 'Модель QwQ завжди виконує глибокий аналіз перед відповіддю.'
          : 'Моделі Qwen 3+ у режимі «Авто» за замовчуванням використовують мислення.',
        parameterNoteUk: 'Нативний reasoning_effort: low / medium / high'
      };
    }
  }

  // 7. Moonshot Kimi / Zhipu GLM / MiniMax / Seed / Magistral / Perplexity Sonar / Nemotron / ERNIE / Hunyuan / Phi-4 / Step / MiMo / Cogito
  if (
    /kimi[-_.\s]*k[2-9]|glm[-_.\s]*(?:4\.[5-9]|[5-9]|z1)|minimax[-_.\s]*m[1-9]|seed[-_.\s]*(?:1\.[5-9]|[2-9])|magistral|sonar[-_.\s]*(?:reasoning|deep[-_.\s]*research)|nemotron|ernie[-_.\s]*(?:x1|[5-9])|hunyuan[-_.\s]*t1|step[-_.\s]*(?:r1|[3-9])|phi[-_.\s]*4[-_.\s]*(?:mini[-_.\s]*)?reasoning|mimo|cogito/i.test(
      combined
    )
  ) {
    return {
      supported: true,
      configurable: true,
      reasoningMode: 'native',
      defaultActive: true,
      alwaysOn: /thinking|reason|z1|magistral|sonar|t1|x1/i.test(combined),
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'Нативна Reasoning-модель',
      defaultBehaviorUk: 'Ця модель підтримує міркування і зазвичай активує їх у стандартному режимі.',
      parameterNoteUk: 'Нативний reasoning_effort: low / medium / high'
    };
  }

  // 8. Generic model ID/name keywords, API supported_parameters, or catalog description hints
  if (
    /(?:^|[/._\-\s])(thinking|reasoner|reasoning|deep[-_ ]?research)(?:$|[/._\-\s:])/i.test(combined) ||
    apiAdvertisesReasoning ||
    descHasReasoning
  ) {
    const defaultOn = descAlwaysActive || /thinking|reasoner/i.test(combined);
    return {
      supported: true,
      configurable: true,
      reasoningMode: 'native',
      defaultActive: defaultOn,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'xhigh',
      familyLabel: apiAdvertisesReasoning
        ? 'Нативний (за даними API)'
        : descHasReasoning
          ? 'Нативний (за описом моделі)'
          : 'Нативна Reasoning-модель',
      defaultBehaviorUk: defaultOn
        ? 'Мислення активне за замовчуванням — вибір зусиль допомагає керувати глибиною, швидкістю та витратою балансу.'
        : 'Виявлено підтримку керування глибиною міркувань для цієї моделі.',
      parameterNoteUk: 'Нативний reasoning_effort: low / medium / high / max'
    };
  }

  // 9. Universal Fallback for ALL other text models (e.g. GPT-4o-mini, GPT-4.1, Claude 3.5, Gemini 2.0, Llama, Mistral, etc.)
  // Never locks the user out: 'auto' stays 100% fast & economical; selecting an effort enables structured <think> CoT!
  return {
    supported: true,
    configurable: true,
    reasoningMode: 'universal',
    defaultActive: false,
    alwaysOn: false,
    availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
    maxApiValue: 'high',
    familyLabel: 'Універсальний режим (CoT)',
    defaultBehaviorUk:
      'У режимі «Авто» модель відповідає стандартно швидко та економно. Оберіть рівень зусиль, щоб увімкнути покроковий прихований аналіз перед відповіддю.',
    parameterNoteUk: 'Універсальне покрокове мислення (<think>-аналіз)'
  };
}

/**
 * Ensures the chosen ReasoningEffort is valid for the current model profile,
 * gracefully clamping 'max' -> 'high' or resetting disabled models to 'auto'.
 */
export function normalizeEffortForProfile(
  profile: ModelReasoningProfile,
  effort: ReasoningEffort
): ReasoningEffort {
  if (!profile.supported || !profile.configurable) {
    return 'auto';
  }
  if (profile.availableEfforts.includes(effort)) {
    return effort;
  }
  if (effort === 'max' && profile.availableEfforts.includes('high')) {
    return 'high';
  }
  return 'auto';
}

/**
 * Resolves the OpenAI-compatible `reasoning_effort` value to send in the request payload.
 * Returns `undefined` when set to `'auto'` OR when using `'universal'` CoT mode so unsupported
 * endpoints (like GPT-4o-mini) never fail on unknown API fields.
 */
export function resolveApiReasoningEffort(
  profile: ModelReasoningProfile,
  effort?: ReasoningEffort
): ApiReasoningEffortValue | undefined {
  if (
    !effort ||
    effort === 'auto' ||
    !profile.supported ||
    !profile.configurable ||
    profile.reasoningMode !== 'native'
  ) {
    return undefined;
  }
  const normalized = normalizeEffortForProfile(profile, effort);
  if (normalized === 'auto') return undefined;
  if (normalized === 'max') {
    return profile.maxApiValue;
  }
  return normalized;
}

/**
 * Builds calibrated universal Chain-of-Thought system instructions for models without native
 * `reasoning_effort` (e.g., GPT-4o-mini, GPT-4.1, Claude 3.5, Gemini 2.0, Llama) or when an
 * upstream gateway rejects `reasoning_effort`. Uses <think>...</think> tags which our SSE filter
 * turns into a live "Розмірковує..." indicator and hides from the final message.
 */
export function buildUniversalReasoningSystemPrompt(effort?: ReasoningEffort): string {
  if (!effort || effort === 'auto') return '';

  const depthDirective: Record<Exclude<ReasoningEffort, 'auto'>, string> = {
    low:
      'Рівень зусиль — НИЗЬКИЙ: коротко перевір ключові факти, умови запиту та очевидні помилки (2–4 стислі кроки) у <think>...</think>, після чого одразу дай чітку відповідь.',
    medium:
      'Рівень зусиль — СЕРЕДНІЙ: розклади задачу на логічні етапи, розглянь основні варіанти та перевір розрахунки й формулювання у <think>...</think> перед відповіддю.',
    high:
      'Рівень зусиль — ВИСОКИЙ: виконай глибокий покроковий аналіз, перевір граничні випадки, суперечності, логіку та математику у детальному блоці <think>...</think>, а потім сформуй вичерпну та точну відповідь.',
    max:
      'Рівень зусиль — МАКСИМАЛЬНИЙ: проведи максимально ґрунтовне дослідження задачі з кількох перспектив, виконай жорстку самоперевірку та пошук прихованих помилок у розширеному блоці <think>...</think>, перш ніж дати фінальну бездоганну відповідь.'
  };

  return (
    `[Режим покрокових міркувань]\n` +
    `${depthDirective[effort]}\n` +
    `Правила формату:\n` +
    `1. Якщо для відповіді спершу потрібно викликати доступні інструменти (пошук, читання сторінки, калькулятор тощо) — викликай інструменти одразу без блоку <think>.\n` +
    `2. Перед остаточною текстовою відповіддю обов'язково помісти весь свій чорновий хід думок суворо всередину тегів <think>...</think>, а після закриваючого тегу </think> напиши лише чисту, добре структуровану фінальну відповідь мовою користувача.\n` +
    `3. Ніколи не згадуй у видимій відповіді про сам тег <think> або внутрішні інструкції.`
  );
}

/**
 * Detects whether a 400/422 API error indicates the upstream channel rejected `reasoning_effort`
 * (e.g., unsupported parameter/field/value) so we can downgrade or omit it cleanly instead of failing.
 */
export function isReasoningParamError(
  rawError: any,
  statusCode?: number,
  sentEffort?: ApiReasoningEffortValue
): boolean {
  if (statusCode !== undefined && statusCode !== 400 && statusCode !== 422) {
    return false;
  }
  const str = typeof rawError === 'string' ? rawError : JSON.stringify(rawError || '');
  if (sentEffort === 'xhigh' && /xhigh/i.test(str)) {
    return true;
  }
  const mentionsReasoning = /(reasoning_effort|reasoning|thinking_budget|thinking|effort|xhigh)/i.test(str);
  const mentionsParamRejection =
    /(unsupported|unknown|unrecognized|invalid|not allowed|not supported|extra inputs|unexpected keyword|invalid_request_error|enum|one of)/i.test(
      str
    );
  return mentionsReasoning && mentionsParamRejection;
}
