import { AiModel, ModelMediaType, ModelModality } from '../types';
import { inferModelMediaType } from './api';

export interface ModalityDisplayMeta {
  id: ModelModality;
  label: string;
  shortLabel: string;
  tileClass: string;
}

export const ALL_MODALITIES: ModelModality[] = ['file', 'image', 'text', 'audio', 'video'];

export const MODALITY_META: Record<ModelModality, ModalityDisplayMeta> = {
  file: {
    id: 'file',
    label: 'Файли та документи',
    shortLabel: 'Файл',
    tileClass: 'bg-amber-500/15 border-amber-500/35 text-amber-400',
  },
  image: {
    id: 'image',
    label: 'Зображення',
    shortLabel: 'Фото',
    tileClass: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400',
  },
  text: {
    id: 'text',
    label: 'Текст',
    shortLabel: 'Текст',
    tileClass: 'bg-blue-500/15 border-blue-500/35 text-blue-400',
  },
  audio: {
    id: 'audio',
    label: 'Аудіо',
    shortLabel: 'Аудіо',
    tileClass: 'bg-violet-500/15 border-violet-500/35 text-violet-400',
  },
  video: {
    id: 'video',
    label: 'Відео',
    shortLabel: 'Відео',
    tileClass: 'bg-rose-500/15 border-rose-500/35 text-rose-400',
  },
};

export interface ApiModelSpecHint {
  modelType?: ModelMediaType;
  supportedEndpoints?: string[];
  contextLength?: string;
  inputModalities?: ModelModality[];
  outputModalities?: ModelModality[];
}

export interface ResolvedModelSpecs {
  inputModalities: ModelModality[];
  outputModalities: ModelModality[];
  contextLength?: string;
  releaseDate?: string;
  knowledgeCutoff?: string;
  isModalitiesAuto: boolean;
}

export function normalizeModalityList(raw: unknown): ModelModality[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const normalized: ModelModality[] = [];
  for (const item of raw) {
    const val = String(item || '').trim().toLowerCase();
    let mapped: ModelModality | null = null;
    if (val === 'text' || val === 'txt') mapped = 'text';
    else if (val === 'image' || val === 'images' || val === 'vision' || val === 'photo') mapped = 'image';
    else if (val === 'file' || val === 'files' || val === 'pdf' || val === 'document' || val === 'documents') mapped = 'file';
    else if (val === 'audio' || val === 'speech' || val === 'voice') mapped = 'audio';
    else if (val === 'video' || val === 'videos') mapped = 'video';
    if (mapped && !normalized.includes(mapped)) {
      normalized.push(mapped);
    }
  }
  return normalized.length > 0 ? normalized : undefined;
}

export function formatContextLength(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (!/^\d+$/.test(trimmed)) return trimmed;
    const numeric = parseInt(trimmed, 10);
    return formatNumericContext(numeric);
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return formatNumericContext(raw);
  }
  return undefined;
}

function formatNumericContext(tokens: number): string {
  if (tokens >= 1_000_000) {
    // Handle exact binary 1M / 2M boundaries cleanly (1,048,576 -> 1M, 2,097,152 -> 2M)
    if (tokens === 1_048_576 || tokens === 1_000_000) return '1M';
    if (tokens === 2_097_152 || tokens === 2_000_000) return '2M';
    const millions = tokens / 1_000_000;
    const rounded = Math.round(millions * 10) / 10;
    return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const power2Map: Record<number, string> = {
      8192: '8K',
      16384: '16K',
      32768: '32K',
      65536: '64K',
      131072: '128K',
      262144: '256K',
      524288: '512K',
    };
    if (power2Map[tokens]) return power2Map[tokens];
    const thousands = Math.round(tokens / 1_000);
    return `${thousands}K`;
  }
  return String(tokens);
}

interface KnownFamilySpec {
  pattern: RegExp;
  inputModalities?: ModelModality[];
  outputModalities?: ModelModality[];
  contextLength?: string;
  releaseDate?: string;
  knowledgeCutoff?: string;
}

const KNOWN_FAMILY_SPECS: KnownFamilySpec[] = [
  // Anthropic Claude family
  {
    pattern: /claude[-_.\s]?(?:4[._-]?5|sonnet[-_.\s]?4[._-]?5|opus[-_.\s]?4[._-]?5|haiku[-_.\s]?4[._-]?5)/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    knowledgeCutoff: 'Лип. 2025',
  },
  {
    pattern: /claude[-_.\s]?(?:sonnet[-_.\s]?4|opus[-_.\s]?4|4(?:\.0)?)\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '22 трав. 2025',
    knowledgeCutoff: 'Бер. 2025',
  },
  {
    pattern: /claude[-_.\s]?3[._-]?7/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '24 лют. 2025',
    knowledgeCutoff: 'Жовт. 2024',
  },
  {
    pattern: /claude[-_.\s]?3[._-]?5[-_.\s]?sonnet/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '22 жовт. 2024',
    knowledgeCutoff: 'Квіт. 2024',
  },
  {
    pattern: /claude[-_.\s]?3[._-]?5[-_.\s]?haiku/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '4 лист. 2024',
    knowledgeCutoff: 'Лип. 2024',
  },
  {
    pattern: /(?:claude|cloude)[-_.\s]?(?:3|4|5|sonnet|opus|haiku)/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
  },

  // OpenAI family
  {
    pattern: /\bgpt-?5\.[4-9]/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '400K',
  },
  {
    pattern: /\bgpt-?5(?:\.\d)?(?:-mini|-nano)?\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '400K',
    releaseDate: '7 серп. 2025',
    knowledgeCutoff: 'Верес. 2024',
  },
  {
    pattern: /\bgpt-?4\.1(?:-mini|-nano)?\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '1M',
    releaseDate: '14 квіт. 2025',
    knowledgeCutoff: 'Трав. 2024',
  },
  {
    pattern: /\bgpt-?4\.5\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '128K',
    releaseDate: '27 лют. 2025',
    knowledgeCutoff: 'Жовт. 2023',
  },
  {
    pattern: /\bgpt-?4o(?:-mini)?\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '128K',
    releaseDate: '13 трав. 2024',
    knowledgeCutoff: 'Жовт. 2023',
  },
  {
    pattern: /\bo4-mini\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '16 квіт. 2025',
    knowledgeCutoff: 'Трав. 2024',
  },
  {
    pattern: /\bo3(?:-pro)?\b(?!-mini)/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '16 квіт. 2025',
    knowledgeCutoff: 'Трав. 2024',
  },
  {
    pattern: /\bo3-mini\b/i,
    inputModalities: ['text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '31 січ. 2025',
    knowledgeCutoff: 'Жовт. 2023',
  },
  {
    pattern: /\bo1(?:-pro)?\b(?!-mini)/i,
    inputModalities: ['image', 'text'],
    outputModalities: ['text'],
    contextLength: '200K',
    releaseDate: '17 груд. 2024',
    knowledgeCutoff: 'Жовт. 2023',
  },

  // Google Gemini & Gemma family
  {
    pattern: /\bgemini-?2\.5-?(?:pro|flash)/i,
    inputModalities: ['file', 'image', 'text', 'audio', 'video'],
    outputModalities: ['text'],
    contextLength: '1M',
    releaseDate: 'Бер. 2025',
    knowledgeCutoff: 'Січ. 2025',
  },
  {
    pattern: /\bgemini-?2\.0-?(?:flash|pro)/i,
    inputModalities: ['file', 'image', 'text', 'audio', 'video'],
    outputModalities: ['text'],
    contextLength: '1M',
    releaseDate: 'Груд. 2024',
    knowledgeCutoff: 'Серп. 2024',
  },
  {
    pattern: /\bgemini-?1\.5-?pro\b/i,
    inputModalities: ['file', 'image', 'text', 'audio', 'video'],
    outputModalities: ['text'],
    contextLength: '2M',
    releaseDate: 'Лют. 2024',
  },
  {
    pattern: /\bgemini-?1\.5-?flash\b/i,
    inputModalities: ['file', 'image', 'text', 'audio', 'video'],
    outputModalities: ['text'],
    contextLength: '1M',
    releaseDate: 'Трав. 2024',
  },
  {
    pattern: /\bgemini-?(?:[2-9]\d*(?:\.\d+)?)/i,
    inputModalities: ['file', 'image', 'text', 'audio', 'video'],
    outputModalities: ['text'],
    contextLength: '1M',
  },
  {
    pattern: /\bgemma-?4\b/i,
    inputModalities: ['image', 'text'],
    outputModalities: ['text'],
    contextLength: '128K',
  },
  {
    pattern: /\bgemma-?3-(?:4b|12b|27b)/i,
    inputModalities: ['image', 'text'],
    outputModalities: ['text'],
    contextLength: '128K',
    releaseDate: '12 бер. 2025',
    knowledgeCutoff: 'Серп. 2024',
  },
  {
    pattern: /\bgemma-?3-1b\b/i,
    inputModalities: ['text'],
    outputModalities: ['text'],
    contextLength: '32K',
    releaseDate: '12 бер. 2025',
  },

  // DeepSeek family
  {
    pattern: /\bdeepseek-?(?:r1|reasoner)\b/i,
    inputModalities: ['text'],
    outputModalities: ['text'],
    contextLength: '128K',
    releaseDate: '20 січ. 2025',
    knowledgeCutoff: 'Лип. 2024',
  },
  {
    pattern: /\bdeepseek-?(?:v3|chat)\b/i,
    inputModalities: ['text'],
    outputModalities: ['text'],
    contextLength: '128K',
    releaseDate: '26 груд. 2024',
    knowledgeCutoff: 'Лип. 2024',
  },

  // xAI Grok family
  {
    pattern: /\bgrok-?4\b/i,
    inputModalities: ['file', 'image', 'text'],
    outputModalities: ['text'],
    contextLength: '256K',
    releaseDate: '9 лип. 2025',
  },
  {
    pattern: /\bgrok-?3\b/i,
    inputModalities: ['text'],
    outputModalities: ['text'],
    contextLength: '131K',
    releaseDate: '17 лют. 2025',
  },
  {
    pattern: /\bgrok-?2-?vision\b/i,
    inputModalities: ['image', 'text'],
    outputModalities: ['text'],
    contextLength: '32K',
  },

  // Qwen family
  {
    pattern: /\bqwen.*omni\b/i,
    inputModalities: ['image', 'text', 'audio', 'video'],
    outputModalities: ['text', 'audio'],
    contextLength: '32K',
  },
  {
    pattern: /\bqwen.*vl\b/i,
    inputModalities: ['image', 'text', 'video'],
    outputModalities: ['text'],
    contextLength: '128K',
  },
  {
    pattern: /\bqwen-?3\b/i,
    inputModalities: ['text'],
    outputModalities: ['text'],
    contextLength: '128K',
    releaseDate: '29 квіт. 2025',
  },
];

export function inferAutoModalities(
  apiModelId: string,
  explicitType?: ModelMediaType,
  supportedEndpoints?: string[]
): { inputModalities: ModelModality[]; outputModalities: ModelModality[] } {
  const id = (apiModelId || '').toLowerCase();
  const mediaType = inferModelMediaType(apiModelId, explicitType, supportedEndpoints);

  // Audio-specific models
  if (/(whisper|transcribe|\bstt\b)/i.test(id)) {
    return { inputModalities: ['audio'], outputModalities: ['text'] };
  }
  if (/(\btts\b|speech-?1)/i.test(id)) {
    return { inputModalities: ['text'], outputModalities: ['audio'] };
  }
  if (/(realtime|audio-preview)/i.test(id)) {
    return { inputModalities: ['text', 'audio'], outputModalities: ['text', 'audio'] };
  }

  // Video generation models
  if (mediaType === 'video') {
    return { inputModalities: ['text', 'image'], outputModalities: ['video'] };
  }

  // Image generation models
  if (mediaType === 'image') {
    const supportsImageEdit =
      /(gpt-image|gpt-4o-image|flux-?(?:kontext|2)|nano-?banana|gemini-[^/]*-image|seedream|grok-?imagine)/i.test(
        id
      );
    const outputsTextToo = /(gemini-[^/]*-image|nano-?banana)/i.test(id);
    return {
      inputModalities: supportsImageEdit ? ['image', 'text'] : ['text'],
      outputModalities: outputsTextToo ? ['image', 'text'] : ['image'],
    };
  }

  // Known text / multimodal LLM families
  for (const spec of KNOWN_FAMILY_SPECS) {
    if (spec.pattern.test(id) && spec.inputModalities && spec.outputModalities) {
      return {
        inputModalities: spec.inputModalities,
        outputModalities: spec.outputModalities,
      };
    }
  }

  // Generic multimodal keyword heuristics
  if (/(vision|\bvl\b|pixtral|multimodal)/i.test(id)) {
    return { inputModalities: ['image', 'text'], outputModalities: ['text'] };
  }

  return { inputModalities: ['text'], outputModalities: ['text'] };
}

export function inferKnownModelInfo(
  apiModelId: string,
  explicitType?: ModelMediaType,
  apiHint?: ApiModelSpecHint
): {
  inputModalities: ModelModality[];
  outputModalities: ModelModality[];
  contextLength?: string;
  releaseDate?: string;
  knowledgeCutoff?: string;
} {
  const id = (apiModelId || '').toLowerCase();
  const autoMod = inferAutoModalities(apiModelId, explicitType || apiHint?.modelType, apiHint?.supportedEndpoints);

  let contextLength = formatContextLength(apiHint?.contextLength);
  let releaseDate: string | undefined;
  let knowledgeCutoff: string | undefined;

  for (const spec of KNOWN_FAMILY_SPECS) {
    if (spec.pattern.test(id)) {
      if (!contextLength && spec.contextLength) contextLength = spec.contextLength;
      if (!releaseDate && spec.releaseDate) releaseDate = spec.releaseDate;
      if (!knowledgeCutoff && spec.knowledgeCutoff) knowledgeCutoff = spec.knowledgeCutoff;
      break;
    }
  }

  return {
    inputModalities: apiHint?.inputModalities?.length ? apiHint.inputModalities : autoMod.inputModalities,
    outputModalities: apiHint?.outputModalities?.length ? apiHint.outputModalities : autoMod.outputModalities,
    contextLength,
    releaseDate,
    knowledgeCutoff,
  };
}

export function resolveModelSpecs(
  model: Partial<AiModel>,
  apiHint?: ApiModelSpecHint
): ResolvedModelSpecs {
  const known = inferKnownModelInfo(model.apiModelId || '', model.modelType, apiHint);

  const hasManualInput = Array.isArray(model.inputModalities) && model.inputModalities.length > 0;
  const hasManualOutput = Array.isArray(model.outputModalities) && model.outputModalities.length > 0;

  return {
    inputModalities: hasManualInput ? model.inputModalities! : known.inputModalities,
    outputModalities: hasManualOutput ? model.outputModalities! : known.outputModalities,
    contextLength: model.contextLength?.trim() || known.contextLength,
    releaseDate: model.releaseDate?.trim() || known.releaseDate,
    knowledgeCutoff: model.knowledgeCutoff?.trim() || known.knowledgeCutoff,
    isModalitiesAuto: !hasManualInput && !hasManualOutput,
  };
}
