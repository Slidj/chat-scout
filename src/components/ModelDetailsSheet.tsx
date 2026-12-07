import React, { useEffect, useState } from 'react';
import {
  X,
  MessageSquare,
  Copy,
  Check,
  Image as ImageIcon,
  Film,
  FileText,
  Mic,
  ArrowRight,
  EyeOff,
} from 'lucide-react';
import { AiModel, ModelModality, Provider } from '../types';
import { inferModelMediaType, Model } from '../lib/api';
import { MODALITY_META, resolveModelSpecs } from '../lib/modelSpecs';
import { resolveColorToHex } from '../lib/utils';

interface ModelDetailsSheetProps {
  model: AiModel | null;
  provider?: Provider | null;
  apiMatch?: Model | null;
  onClose: () => void;
  onStartChat: (apiModelId: string) => void;
}

interface ParsedPricing {
  mode: 'split' | 'single';
  inputPrice?: string;
  outputPrice?: string;
  unitLabel?: string;
  singleValue?: string;
}

const TIER_LABELS_UK: Record<NonNullable<AiModel['tier']>, string> = {
  common: 'Базова',
  uncommon: 'Покращена',
  rare: 'Рідкісна',
  epic: 'Епічна',
  legendary: 'Флагман',
};

interface ModalityIconTileProps {
  modality: ModelModality;
  tipText: string;
  isActive: boolean;
  alignLeft?: boolean;
  onToggle: () => void;
}

function ModalityIconTile({
  modality,
  tipText,
  isActive,
  alignLeft = false,
  onToggle,
}: ModalityIconTileProps) {
  const meta = MODALITY_META[modality];
  return (
    <div className="relative inline-flex shrink-0">
      {isActive && (
        <span
          role="tooltip"
          className={`absolute bottom-full mb-2 z-30 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#2B2925] border border-[#45423B] text-[11px] font-medium text-[#FAF8F5] shadow-xl pointer-events-none ${
            alignLeft ? 'left-0' : 'left-1/2 -translate-x-1/2'
          }`}
        >
          {tipText}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        title={tipText}
        aria-label={tipText}
        aria-pressed={isActive}
        className={`w-6 h-6 sm:w-7 sm:h-7 rounded-[7px] sm:rounded-lg border flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
          meta.tileClass
        } ${isActive ? 'ring-1 ring-[#FAF8F5]/50 scale-105' : ''}`}
      >
        {modality === 'text' && (
          <span className="text-[11.5px] sm:text-[13px] font-bold leading-none select-none">T</span>
        )}
        {modality === 'image' && <ImageIcon size={12} className="sm:w-[14px] sm:h-[14px]" />}
        {modality === 'file' && <FileText size={12} className="sm:w-[14px] sm:h-[14px]" />}
        {modality === 'audio' && <Mic size={12} className="sm:w-[14px] sm:h-[14px]" />}
        {modality === 'video' && <Film size={12} className="sm:w-[14px] sm:h-[14px]" />}
      </button>
    </div>
  );
}

export function parseModelPricing(priceInfo: string, shortPriceInfo?: string): ParsedPricing {
  const raw = (priceInfo || shortPriceInfo || '').trim();
  if (!raw) {
    return { mode: 'single', singleValue: 'За тарифом API' };
  }

  // Extract trailing unit after ":" or "за" e.g. ": 1м токенів", "за 1M токенів", "/ 1M"
  let body = raw;
  let unitLabel: string | undefined;

  const colonMatch = raw.match(/^(.*?)\s*:\s*(.+)$/);
  if (colonMatch) {
    body = colonMatch[1].trim();
    unitLabel = colonMatch[2].trim();
  } else {
    const zaMatch = raw.match(/^(.*?)\s+(?:за|per)\s+(.+)$/i);
    if (zaMatch) {
      body = zaMatch[1].trim();
      unitLabel = zaMatch[2].trim();
    }
  }

  // Normalize Ukrainian unit formatting like "1м токенів" -> "за 1M токенів"
  if (unitLabel) {
    const normalizedUnit = unitLabel.replace(/(\d+)\s*[мm](?=\s|$)/gi, '$1M');
    unitLabel = /^за\s/i.test(normalizedUnit) ? normalizedUnit : `за ${normalizedUnit}`;
  }

  // Try splitting input / output pricing e.g. "₴67-вхід / ₴402-вихід" or "$3 / $15"
  const parts = body.split(/\s*\/\s*/).map(p => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    const cleanPart = (part: string) => {
      // Remove labels like "-вхід", "вхід:", "input", "-вихід", "вихід:", "output"
      const stripped = part
        .replace(/[-–—]?\s*(?:вхід|вход|input|вихід|выход|output)\s*:?/gi, '')
        .trim();
      return stripped || part;
    };

    const p1 = cleanPart(parts[0]);
    const p2 = cleanPart(parts[1]);

    if (p1 && p2) {
      return {
        mode: 'split',
        inputPrice: p1,
        outputPrice: p2,
        unitLabel: unitLabel || 'за 1M токенів',
      };
    }
  }

  return {
    mode: 'single',
    singleValue: body,
    unitLabel,
  };
}

function formatDescriptionParagraphs(description: string): string[] {
  const trimmed = (description || '').trim();
  if (!trimmed) return [];

  // Preserve explicit line breaks if author already structured paragraphs
  if (trimmed.includes('\n')) {
    return trimmed
      .split(/\n+/)
      .map(p => p.trim())
      .filter(Boolean);
  }

  // For long continuous single-block descriptions, gently split into 2-3 readable paragraphs at sentence boundaries
  if (trimmed.length > 260) {
    const sentences = trimmed.match(/[^.!?]+[.!?]+(?:\s+|$)/g);
    if (sentences && sentences.length >= 4) {
      const mid = Math.ceil(sentences.length / 2);
      const first = sentences.slice(0, mid).join('').trim();
      const second = sentences.slice(mid).join('').trim();
      return [first, second].filter(Boolean);
    }
  }

  return [trimmed];
}

export function ModelDetailsSheet({
  model,
  provider,
  apiMatch,
  onClose,
  onStartChat,
}: ModelDetailsSheetProps) {
  const [renderedModel, setRenderedModel] = useState<AiModel | null>(model);
  const [isVisible, setIsVisible] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [activeModalityTip, setActiveModalityTip] = useState<string | null>(null);

  useEffect(() => {
    if (!activeModalityTip) return;
    const timer = setTimeout(() => setActiveModalityTip(null), 2600);
    return () => clearTimeout(timer);
  }, [activeModalityTip]);

  useEffect(() => {
    if (model) {
      setRenderedModel(model);
      setCopiedId(false);
      setActiveModalityTip(null);
      // Trigger slide-up on next animation frame so CSS transition runs smoothly from translateY(100%) -> 0
      const frame = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setIsVisible(true);
        });
      });
      return () => cancelAnimationFrame(frame);
    } else {
      setIsVisible(false);
      setActiveModalityTip(null);
      const timer = setTimeout(() => {
        setRenderedModel(null);
      }, 280);
      return () => clearTimeout(timer);
    }
  }, [model]);

  // Close on Escape key
  useEffect(() => {
    if (!model) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [model, onClose]);

  if (!renderedModel) return null;

  const hexColor = resolveColorToHex(provider?.color || '#CC785C');
  const pricing = parseModelPricing(renderedModel.priceInfo, renderedModel.shortPriceInfo);
  const paragraphs = formatDescriptionParagraphs(renderedModel.description);
  const tierLabel = renderedModel.tier && renderedModel.tier !== 'common'
    ? TIER_LABELS_UK[renderedModel.tier]
    : null;
  const mediaType = inferModelMediaType(
    renderedModel.apiModelId,
    renderedModel.modelType,
    apiMatch?.supportedEndpoints
  );
  const specs = resolveModelSpecs(renderedModel, apiMatch || undefined);

  const inputSummary = specs.inputModalities.map(m => MODALITY_META[m].shortLabel).join(', ');
  const outputSummary = specs.outputModalities.map(m => MODALITY_META[m].shortLabel).join(', ');

  const handleCopyApiId = () => {
    if (!renderedModel.apiModelId) return;
    navigator.clipboard.writeText(renderedModel.apiModelId);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-sheet-title"
    >
      {/* Dimmed Backdrop */}
      <div
        onClick={onClose}
        className={`fixed inset-0 bg-black/70 backdrop-blur-[2px] transition-opacity duration-300 motion-reduce:transition-none ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Slide-Up Sheet Container */}
      <div
        className={`relative w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[86dvh] bg-[#1E1D1A] border-t sm:border border-[#33312D] rounded-t-[28px] sm:rounded-[28px] shadow-2xl flex flex-col overflow-hidden transform transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          isVisible
            ? 'translate-y-0 opacity-100 sm:scale-100'
            : 'translate-y-full sm:translate-y-10 opacity-0 sm:scale-[0.98]'
        }`}
        onClick={(e) => {
          e.stopPropagation();
          if (activeModalityTip) setActiveModalityTip(null);
        }}
      >
        {/* Mobile Grab Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#3D3B36]" />
        </div>

        {/* Sticky Top Header */}
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-3 sm:pt-5 pb-4 border-b border-[#2B2925] shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              style={{ backgroundColor: hexColor }}
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl text-white flex items-center justify-center font-bold text-xl sm:text-2xl shadow-md shrink-0 overflow-hidden"
            >
              {provider?.logoUrl ? (
                <img
                  src={provider.logoUrl}
                  alt={provider.name}
                  className="w-full h-full object-contain p-2.5"
                />
              ) : (
                <span>{(provider?.name || renderedModel.name).charAt(0).toUpperCase()}</span>
              )}
            </div>

            <div className="min-w-0">
              <h2
                id="model-sheet-title"
                className="text-xl sm:text-2xl font-bold text-[#FAF8F5] tracking-tight leading-snug break-words"
              >
                {renderedModel.name}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[#9E9A92] mt-0.5">
                <span>{provider?.name || 'ШІ Провайдер'}</span>
                {tierLabel && (
                  <>
                    <span aria-hidden="true" className="text-[#5E5B54]">·</span>
                    <span className="text-[#CC785C] font-medium">{tierLabel}</span>
                  </>
                )}
                {mediaType === 'image' && (
                  <>
                    <span aria-hidden="true" className="text-[#5E5B54]">·</span>
                    <span className="inline-flex items-center gap-1 text-violet-300 font-medium">
                      <ImageIcon size={12} />
                      Зображення
                    </span>
                  </>
                )}
                {mediaType === 'video' && (
                  <>
                    <span aria-hidden="true" className="text-[#5E5B54]">·</span>
                    <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                      <Film size={12} />
                      Відео
                    </span>
                  </>
                )}
                {renderedModel.isHidden && (
                  <>
                    <span aria-hidden="true" className="text-[#5E5B54]">·</span>
                    <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                      <EyeOff size={12} />
                      Прихована
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 rounded-full flex items-center justify-center text-[#9E9A92] hover:text-[#FAF8F5] hover:bg-[#2A2824] transition-colors shrink-0"
            aria-label="Закрити опис моделі"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable Editorial Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6 py-5 space-y-5">
          {/* Readable Mobile Description */}
          <section aria-label="Опис можливостей">
            <div className="text-xs font-medium text-[#8E8B83] mb-2">
              Про модель
            </div>
            {paragraphs.length > 0 ? (
              <div className="space-y-2.5 text-[15px] sm:text-[15.5px] leading-[1.65] text-[#DEDAD0] max-w-[65ch]">
                {paragraphs.map((para, idx) => (
                  <p key={idx}>{para}</p>
                ))}
              </div>
            ) : (
              <p className="text-[15px] text-[#8E8B83]">
                Детальний опис для цієї моделі ще не додано.
              </p>
            )}
          </section>

          {/* 2-Column Bento Spec & Pricing Grid (Modalities, Price, Context, Release, Knowledge Cutoff) */}
          <section aria-label="Орієнтири та тарифікація">
            <div className="grid grid-cols-2 gap-3">
              {/* 1. Modalities Card */}
              <div className="bg-[#171614] border border-[#2C2A26] rounded-2xl p-3.5 sm:p-4 flex flex-col">
                <div className="text-xs text-[#8E8B83] mb-2.5">Модальність</div>
                <div
                  className="flex flex-wrap items-center gap-1"
                  aria-label={`Вхід: ${inputSummary}. Вихід: ${outputSummary}`}
                >
                  {specs.inputModalities.map((mod, idx) => {
                    const key = `in-${mod}`;
                    const tip = `${MODALITY_META[mod].shortLabel} · вхід`;
                    return (
                      <ModalityIconTile
                        key={key}
                        modality={mod}
                        tipText={tip}
                        isActive={activeModalityTip === key}
                        alignLeft={idx === 0}
                        onToggle={() =>
                          setActiveModalityTip((prev) => (prev === key ? null : key))
                        }
                      />
                    );
                  })}
                  <ArrowRight
                    size={12}
                    className="text-[#8E8B83] shrink-0 mx-0.5"
                    aria-hidden="true"
                  />
                  {specs.outputModalities.map((mod) => {
                    const key = `out-${mod}`;
                    const tip = `${MODALITY_META[mod].shortLabel} · вихід`;
                    return (
                      <ModalityIconTile
                        key={key}
                        modality={mod}
                        tipText={tip}
                        isActive={activeModalityTip === key}
                        onToggle={() =>
                          setActiveModalityTip((prev) => (prev === key ? null : key))
                        }
                      />
                    );
                  })}
                </div>
              </div>

              {/* 2. Pricing Card (white crisp numerals) */}
              <div className="bg-[#171614] border border-[#2C2A26] rounded-2xl p-3.5 sm:p-4 flex flex-col">
                <div className="text-xs text-[#8E8B83] mb-2">
                  {pricing.mode === 'split' ? 'Ціна (вхід / вихід)' : 'Вартість'}
                </div>
                {pricing.mode === 'split' ? (
                  <>
                    <div className="text-[15px] sm:text-lg font-bold text-[#FAF8F5] tabular-nums tracking-tight leading-snug">
                      {pricing.inputPrice} <span className="text-[#78756E] font-medium">/</span> {pricing.outputPrice}
                    </div>
                    {pricing.unitLabel && (
                      <div className="text-[11px] text-[#78756E] mt-1">{pricing.unitLabel}</div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="text-[15px] sm:text-lg font-bold text-[#FAF8F5] tabular-nums tracking-tight leading-snug">
                      {pricing.singleValue}
                    </div>
                    {pricing.unitLabel && (
                      <div className="text-[11px] text-[#78756E] mt-1">{pricing.unitLabel}</div>
                    )}
                  </>
                )}
              </div>

              {/* 3. Context Window Card */}
              {specs.contextLength && (
                <div className="bg-[#171614] border border-[#2C2A26] rounded-2xl p-3.5 sm:p-4 flex flex-col">
                  <div className="text-xs text-[#8E8B83] mb-2">Контекст</div>
                  <div className="text-lg sm:text-xl font-bold text-[#FAF8F5] tabular-nums tracking-tight leading-snug">
                    {specs.contextLength}
                  </div>
                </div>
              )}

              {/* 4. Release Date Card */}
              {specs.releaseDate && (
                <div className="bg-[#171614] border border-[#2C2A26] rounded-2xl p-3.5 sm:p-4 flex flex-col">
                  <div className="text-xs text-[#8E8B83] mb-2">Реліз</div>
                  <div className="text-base sm:text-lg font-bold text-[#FAF8F5] tabular-nums tracking-tight leading-snug">
                    {specs.releaseDate}
                  </div>
                </div>
              )}

              {/* 5. Knowledge Cutoff Card */}
              {specs.knowledgeCutoff && (
                <div className="bg-[#171614] border border-[#2C2A26] rounded-2xl p-3.5 sm:p-4 flex flex-col">
                  <div className="text-xs text-[#8E8B83] mb-2">Поріг знань</div>
                  <div className="text-base sm:text-lg font-bold text-[#FAF8F5] tabular-nums tracking-tight leading-snug">
                    {specs.knowledgeCutoff}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Technical Spec Hairline List */}
          <section aria-label="Технічні деталі" className="border-t border-[#2B2925] pt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-4 py-1">
              <span className="text-[13px] text-[#8E8B83]">Ідентифікатор API</span>
              <button
                onClick={handleCopyApiId}
                className="inline-flex items-center gap-2 min-h-[36px] px-2.5 -mr-2 rounded-lg text-xs font-mono text-[#ECE8E1] hover:bg-[#2A2824] transition-colors max-w-[65%]"
                title="Скопіювати API ID"
              >
                <span className="truncate">{renderedModel.apiModelId}</span>
                {copiedId ? (
                  <Check size={14} className="text-emerald-400 shrink-0" />
                ) : (
                  <Copy size={14} className="text-[#8E8B83] shrink-0" />
                )}
              </button>
            </div>
          </section>
        </div>

        {/* Pinned Thumb-Zone Action Footer */}
        <div
          className="px-5 sm:px-6 pt-3 border-t border-[#2B2925] bg-[#1E1D1A] shrink-0"
          style={{ paddingBottom: 'calc(1rem + var(--safe-bottom, 0px))' }}
        >
          <button
            onClick={() => onStartChat(renderedModel.apiModelId)}
            className="w-full min-h-[48px] py-3.5 px-5 bg-[#CC785C] hover:bg-[#D97757] text-white font-semibold rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2.5 active:scale-[0.98] text-[15px]"
          >
            {mediaType === 'video' ? (
              <Film size={18} />
            ) : mediaType === 'image' ? (
              <ImageIcon size={18} />
            ) : (
              <MessageSquare size={18} />
            )}
            <span>
              {mediaType === 'video'
                ? 'Створити відео з цією моделлю'
                : mediaType === 'image'
                ? 'Створити зображення з цією моделлю'
                : 'Почати чат з цією моделлю'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
