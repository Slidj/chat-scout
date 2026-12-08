import { ModelMediaType, ReasoningEffort } from '../types';

export type ApiReasoningEffortValue = 'low' | 'medium' | 'high' | 'xhigh';

export interface ModelReasoningProfile {
  supported: boolean;
  configurable: boolean;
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
    description: 'Надвисокий рівень зусиль (xhigh / макс. бюджет) для найскладніших задач.',
    costHint: 'Макс. витрата балансу й часу'
  }
};

function hasSupportedReasoningParam(supportedParameters?: string[]): boolean {
  if (!Array.isArray(supportedParameters) || supportedParameters.length === 0) return false;
  return supportedParameters.some((p) => {
    const clean = String(p || '').trim().toLowerCase();
    return clean === 'reasoning' || clean === 'reasoning_effort' || clean === 'include_reasoning' || clean === 'thinking';
  });
}

function isExplicitNonThinkingVariant(id: string): boolean {
  return /(^|[-_/:])(non-?thinking|nothinking|no-?think|instant|chat-only)([-_/:]|$)/i.test(id);
}

/**
 * Automatically detects whether a model supports configurable reasoning effort,
 * which API effort values it accepts (including xhigh/max), and whether the
 * upstream provider keeps thinking enabled by default in standard (`auto`) mode.
 */
export function detectModelReasoningProfile(params: {
  modelId: string;
  modelName?: string;
  modelType?: ModelMediaType;
  supportedEndpoints?: string[];
  supportedParameters?: string[];
}): ModelReasoningProfile {
  const rawId = (params.modelId || '').trim();
  const id = rawId.toLowerCase();
  const nameLower = (params.modelName || '').trim().toLowerCase();
  const combined = `${id} ${nameLower}`;

  if (!rawId || params.modelType === 'image' || params.modelType === 'video') {
    return {
      supported: false,
      configurable: false,
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto'],
      maxApiValue: 'high',
      familyLabel: 'Медіа-модель',
      defaultBehaviorUk: 'Модель генерує зображення або відео і не використовує режим текстових міркувань.',
      parameterNoteUk: 'Керування міркуваннями недоступне'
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

  if (isExplicitNonThinkingVariant(id) && !apiAdvertisesReasoning) {
    return {
      supported: false,
      configurable: false,
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto'],
      maxApiValue: 'high',
      familyLabel: 'Швидка модель без міркувань',
      defaultBehaviorUk: 'Ця версія працює у швидкому режимі без прихованого ланцюжка міркувань.',
      parameterNoteUk: 'Працює у стандартному швидкому режимі'
    };
  }

  // 1. OpenAI GPT-5.2+ / GPT-5.3 / GPT-5.4 / o3-pro / GPT-5-pro (supports xhigh)
  if (/(^|\/)(o3-pro|gpt-5-pro|gpt-5\.[2-9]|gpt-5\.[1-9]-codex-max)/i.test(id)) {
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'xhigh',
      familyLabel: 'OpenAI Reasoning (xhigh)',
      defaultBehaviorUk: 'У режимі «Авто» модель самостійно регулює глибину міркувань залежно від складності запиту.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high / xhigh'
    };
  }

  // 2. OpenAI GPT-5 / GPT-5.1 / GPT-5-mini / GPT-5-nano
  if (/(^|\/)gpt-5/i.test(id)) {
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'OpenAI GPT-5',
      defaultBehaviorUk: 'У режимі «Авто» міркування увімкнені за замовчуванням із динамічною глибиною.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  // 3. OpenAI o1 / o3 / o4 reasoning series
  if (/(^|\/)(o1|o3|o4)([-/]|$)/i.test(id)) {
    const isFixedMini = /o1-preview|o1-mini/i.test(id);
    return {
      supported: true,
      configurable: !isFixedMini || apiAdvertisesReasoning,
      defaultActive: true,
      alwaysOn: true,
      availableEfforts: isFixedMini && !apiAdvertisesReasoning ? ['auto'] : ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'OpenAI o-серія',
      defaultBehaviorUk: 'Ця модель завжди міркує перед відповіддю (стандартно використовує середній рівень зусиль).',
      parameterNoteUk: isFixedMini && !apiAdvertisesReasoning
        ? 'Фіксований режим міркувань провайдера'
        : 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  // 4. Google Gemini 2.5 Pro / Gemini 3 Pro & 3.1 Pro (always-on thinking + full levels including max)
  if (/gemini[-_]?(2\.5|3(?:\.\d+)?)[-_]?pro/i.test(id)) {
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: true,
      availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'high',
      familyLabel: 'Google Gemini Thinking Pro',
      defaultBehaviorUk: 'У режимі «Авто» провайдер Google залишає міркування увімкненими з динамічним бюджетом токенів.',
      parameterNoteUk: 'Підтримує reasoning_effort (адаптується до thinking бюджету)'
    };
  }

  // 5. Google Gemini 2.5 Flash / Gemini 3 Flash / Gemma 4 / explicit Gemini Thinking models
  if (
    /gemini[-_]?(2\.5|3(?:\.\d+)?)[-_]?(flash|lite)/i.test(id) ||
    /gemini[^/]*thinking/i.test(id) ||
    /(^|\/)gemma[-_]?4/i.test(combined)
  ) {
    const isGemma4 = /gemma[-_]?4/i.test(combined);
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: false,
      availableEfforts: isGemma4 ? ['auto', 'low', 'medium', 'high'] : ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'high',
      familyLabel: isGemma4 ? 'Google Gemma 4 Thinking' : 'Google Gemini Thinking',
      defaultBehaviorUk: isGemma4
        ? 'Gemma 4 підтримує внутрішнє обмірковування; у режимі «Авто» модель сама вирішує, коли думати глибше.'
        : 'У режимі «Авто» провайдер динамічно підключає міркування для складних задач.',
      parameterNoteUk: 'Керування через reasoning_effort (автоматична адаптація на шлюзі)'
    };
  }

  // 6. Anthropic Claude Opus 4.5 / 4.6 (supports max effort) & Claude 3.7 / 4 / 4.5 series
  if (/claude[-_]?(opus[-_]?4[-_.]?[56]|4[-_.]?[56][-_]?opus)/i.test(id)) {
    return {
      supported: true,
      configurable: true,
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high', 'max'],
      maxApiValue: 'high',
      familyLabel: 'Anthropic Extended Thinking',
      defaultBehaviorUk: 'У режимі «Авто» модель відповідає стандартно швидко (Extended Thinking вимкнено за замовчуванням).',
      parameterNoteUk: 'Підтримує Extended Thinking через reasoning_effort'
    };
  }

  if (
    /claude[-_]?(3[-_.]?7|4(?:[-_.]?\d)?|sonnet[-_]?4|opus[-_]?4|haiku[-_]?4[-_.]?5)/i.test(id) ||
    /claude[^/]*thinking/i.test(id)
  ) {
    const thinkingInName = /thinking/i.test(id);
    return {
      supported: true,
      configurable: true,
      defaultActive: thinkingInName,
      alwaysOn: thinkingInName,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'Anthropic Extended Thinking',
      defaultBehaviorUk: thinkingInName
        ? 'Ця версія Claude завжди вмикає розширене міркування перед відповіддю.'
        : 'У режимі «Авто» модель працює у швидкому стандартному режимі без витрати токенів на роздуми.',
      parameterNoteUk: 'Підтримує Extended Thinking через reasoning_effort: low / medium / high'
    };
  }

  // 7. DeepSeek Reasoner / R1 & Hybrid DeepSeek V3.1 / V3.2
  if (/deepseek[-_]?(r1|reasoner)/i.test(id)) {
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: true,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'DeepSeek Reasoner',
      defaultBehaviorUk: 'Модель DeepSeek R1/Reasoner завжди виконує логічне обмірковування за замовчуванням.',
      parameterNoteUk: 'Передає reasoning_effort (якщо канал підтримує, інакше працює стандартний R1)'
    };
  }

  if (/deepseek[-_]?v?3\.[1-9]/i.test(id)) {
    return {
      supported: true,
      configurable: true,
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'DeepSeek Hybrid Thinking',
      defaultBehaviorUk: 'У режимі «Авто» модель відповідає без тривалих роздумів, а при виборі рівня активує thinking.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  // 8. xAI Grok Reasoning (Grok 3 Mini / Grok 4 / Grok Thinking)
  if (/grok[-_]?(3[-_]?mini|4)|grok[^/]*thinking/i.test(id)) {
    const isAlwaysThinking = /grok[-_]?4/i.test(id);
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: isAlwaysThinking,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'xAI Grok Reasoning',
      defaultBehaviorUk: isAlwaysThinking
        ? 'Grok 4 за замовчуванням вмикає режим міркувань перед кожною відповіддю.'
        : 'У режимі «Авто» провайдер використовує стандартний рівень міркувань Grok.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  // 9. Alibaba Qwen3 / QwQ
  if (/(^|\/)(qwq|qwen[-_]?3)/i.test(id)) {
    const isQwq = /qwq/i.test(id);
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: isQwq,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: isQwq ? 'Qwen QwQ Reasoning' : 'Qwen 3 Hybrid Thinking',
      defaultBehaviorUk: isQwq
        ? 'Модель QwQ завжди виконує глибокий аналіз перед відповіддю.'
        : 'Моделі Qwen 3 у режимі «Авто» за замовчуванням використовують мислення.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  // 10. Moonshot Kimi / Zhipu GLM / MiniMax / Seed / Generic -thinking / -reasoner models
  if (
    /kimi[-_]?k2(\.5|[-_]?thinking)|glm[-_]?(4\.[5-9]|5|z1)|minimax[-_]?m2|seed[-_]?1\.[56]|[-_](thinking|reasoner|r1)([-_]|$)/i.test(id)
  ) {
    return {
      supported: true,
      configurable: true,
      defaultActive: true,
      alwaysOn: /thinking|reasoner|z1/i.test(id),
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'Reasoning-модель',
      defaultBehaviorUk: 'Ця модель підтримує міркування і зазвичай активує їх у стандартному режимі.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  // 11. Upstream /v1/models explicitly advertises reasoning parameter support
  if (apiAdvertisesReasoning) {
    return {
      supported: true,
      configurable: true,
      defaultActive: false,
      alwaysOn: false,
      availableEfforts: ['auto', 'low', 'medium', 'high'],
      maxApiValue: 'high',
      familyLabel: 'Підтримка за даними API',
      defaultBehaviorUk: 'API сервера підтвердив підтримку керування глибиною міркувань для цієї моделі.',
      parameterNoteUk: 'Підтримує reasoning_effort: low / medium / high'
    };
  }

  return {
    supported: false,
    configurable: false,
    defaultActive: false,
    alwaysOn: false,
    availableEfforts: ['auto'],
    maxApiValue: 'high',
    familyLabel: 'Стандартна чат-модель',
    defaultBehaviorUk: 'Ця модель не підтримує вибір рівня зусиль міркувань — вона відповідає одразу у стандартному режимі.',
    parameterNoteUk: 'Параметр міркувань не застосовується'
  };
}

/**
 * Ensures the chosen ReasoningEffort is valid for the current model profile,
 * gracefully clamping 'max' -> 'high' or resetting unsupported models to 'auto'.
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
 * Returns `undefined` when set to `'auto'` so the upstream provider uses its native default.
 */
export function resolveApiReasoningEffort(
  profile: ModelReasoningProfile,
  effort?: ReasoningEffort
): ApiReasoningEffortValue | undefined {
  if (!effort || effort === 'auto' || !profile.supported || !profile.configurable) {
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
 * Detects whether a 400/422 API error indicates the upstream channel rejected `reasoning_effort`
 * (e.g., unsupported parameter/field/value) so we can downgrade or omit it cleanly instead of failing.
 */
export function isReasoningParamError(rawError: any, statusCode?: number): boolean {
  if (statusCode !== undefined && statusCode !== 400 && statusCode !== 422) {
    return false;
  }
  const str = typeof rawError === 'string' ? rawError : JSON.stringify(rawError || '');
  const mentionsReasoning = /(reasoning_effort|reasoning|thinking_budget|thinking|effort)/i.test(str);
  const mentionsParamRejection =
    /(unsupported|unknown|unrecognized|invalid|not allowed|not supported|extra inputs|unexpected keyword|invalid_request_error)/i.test(str);
  return mentionsReasoning && mentionsParamRejection;
}
