import React, { useEffect, useState } from 'react';
import { Brain, Check, Clock, Coins, Info, Sparkles, X, Zap } from 'lucide-react';
import { ReasoningEffort } from '../types';
import {
  ModelReasoningProfile,
  REASONING_EFFORT_META,
  REASONING_EFFORT_ORDER,
  normalizeEffortForProfile
} from '../lib/reasoning';

interface ReasoningModalProps {
  isOpen: boolean;
  onClose: () => void;
  modelName: string;
  isAgent?: boolean;
  profile: ModelReasoningProfile;
  value: ReasoningEffort;
  onChange: (effort: ReasoningEffort) => void;
}

export function ReasoningModal({
  isOpen,
  onClose,
  modelName,
  isAgent = false,
  profile,
  value,
  onChange
}: ReasoningModalProps) {
  const [shouldRender, setShouldRender] = useState(false);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setIsVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setIsVisible(false);
      const timer = window.setTimeout(() => setShouldRender(false), 280);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!shouldRender) return null;

  const effectiveValue = normalizeEffortForProfile(profile, value);

  const renderLevelDots = (effort: ReasoningEffort) => {
    const count =
      effort === 'auto'
        ? 0
        : effort === 'low'
          ? 1
          : effort === 'medium'
            ? 2
            : effort === 'high'
              ? 3
              : 4;
    if (count === 0) {
      return <Sparkles size={15} className="text-[#C8C3B8]" />;
    }
    return (
      <div className="flex items-end gap-0.5 h-3.5" aria-hidden="true">
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            className={`w-1 rounded-full transition-colors ${
              bar <= count
                ? effort === 'max'
                  ? 'bg-amber-400'
                  : 'bg-[#CC785C]'
                : 'bg-[#3D3A34]'
            }`}
            style={{ height: `${5 + bar * 2.2}px` }}
          />
        ))}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reasoning-modal-title"
    >
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity duration-280 ease-out motion-reduce:transition-none ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Bottom Sheet / Modal Container */}
      <div
        className={`relative z-10 w-full max-w-lg bg-[#1E1D1A] border-t sm:border border-[#363430] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[88dvh] transform transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          isVisible
            ? 'translate-y-0 opacity-100 sm:scale-100'
            : 'translate-y-full sm:translate-y-6 opacity-0 sm:scale-[0.98]'
        }`}
        onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom, 0px))' }}
      >
        {/* Mobile grab handle */}
        <div className="pt-3 pb-1 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 bg-[#4A4742] rounded-full" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-3 sm:pt-5 pb-3.5 border-b border-[#2D2B27] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#CC785C]/15 border border-[#CC785C]/30 text-[#CC785C] flex items-center justify-center shrink-0">
              <Brain size={20} />
            </div>
            <div className="min-w-0">
              <h3 id="reasoning-modal-title" className="text-base font-bold text-[#EDE9DF] truncate">
                Рівень міркувань
              </h3>
              <p className="text-xs text-[#9E9A92] truncate">
                {isAgent ? `Агент · ${modelName}` : modelName || 'Активна модель'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 -mr-2 rounded-full text-[#9E9A92] hover:text-white hover:bg-[#2A2926] flex items-center justify-center transition-colors shrink-0"
            aria-label="Закрити"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Auto-detected Capability Summary */}
          <div className="bg-[#252420] border border-[#36332D] rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EDE9DF]">
                <Zap
                  size={14}
                  className={
                    profile.reasoningMode === 'native'
                      ? 'text-[#CC785C]'
                      : profile.reasoningMode === 'universal'
                        ? 'text-sky-400'
                        : 'text-[#8A8780]'
                  }
                />
                <span>{profile.familyLabel}</span>
              </span>
              {profile.supported && profile.defaultActive && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/25 text-emerald-300">
                  Увімкнено за замовчуванням
                </span>
              )}
              {profile.reasoningMode === 'universal' && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-sky-500/12 border border-sky-500/25 text-sky-300">
                  Працює на всіх чат-моделях
                </span>
              )}
            </div>
            <p className="text-xs text-[#ACA79D] leading-relaxed">
              {profile.defaultBehaviorUk}
            </p>
          </div>

          {/* Cost & Wait Time Notice */}
          {profile.supported && (
            <div className="bg-amber-500/8 border border-amber-500/25 rounded-2xl p-3.5 flex items-start gap-2.5">
              <div className="flex items-center gap-1 text-amber-400 shrink-0 mt-0.5">
                <Coins size={15} />
              </div>
              <div className="text-xs text-amber-100/90 leading-relaxed">
                <span className="font-semibold text-amber-300">Витрата балансу та час:</span>{' '}
                підвищений рівень зусиль змушує модель генерувати прихований ланцюжок роздумів, тому{' '}
                <span className="font-medium text-white">витрачається більше токенів (коштів)</span> і зростає час очікування перед появою відповіді.
              </div>
            </div>
          )}

          {/* Effort Option Cards */}
          <div className="space-y-2" role="radiogroup" aria-label="Вибір рівня зусиль міркувань">
            {REASONING_EFFORT_ORDER.map((effortId) => {
              const meta = REASONING_EFFORT_META[effortId];
              const isAvailable = profile.availableEfforts.includes(effortId);
              const isSelected = effectiveValue === effortId;

              // Hide non-auto unavailable options cleanly when model doesn't support reasoning at all
              if (!profile.supported && effortId !== 'auto') {
                return null;
              }
              // When model is fixed always-on without configurable effort, skip manual tiers
              if (profile.supported && !profile.configurable && effortId !== 'auto') {
                return null;
              }

              const disabledReason =
                !isAvailable && effortId === 'max'
                  ? 'Ця модель підтримує рівні до «Високого»'
                  : null;

              const dynamicDescription =
                effortId === 'auto'
                  ? profile.defaultActive && profile.supported
                    ? 'Стандартний режим провайдера (міркування активні за замовчуванням).'
                    : meta.description
                  : meta.description;

              return (
                <button
                  key={effortId}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={!isAvailable}
                  onClick={() => {
                    if (!isAvailable) return;
                    onChange(effortId);
                    onClose();
                  }}
                  className={`w-full min-h-[58px] text-left rounded-2xl p-3.5 border transition-all flex items-center justify-between gap-3 ${
                    isSelected
                      ? 'bg-[#CC785C]/14 border-[#CC785C] shadow-sm'
                      : isAvailable
                        ? 'bg-[#252420] hover:bg-[#2D2B27] active:scale-[0.99] border-[#35332E]'
                        : 'bg-[#201F1C] border-[#2C2A26] opacity-45 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected ? 'bg-[#CC785C]/20' : 'bg-[#302E2A]'
                      }`}
                    >
                      {renderLevelDots(effortId)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[#EDE9DF]">{meta.label}</span>
                        <span
                          className={`text-[11px] px-1.5 py-0.5 rounded-md ${
                            effortId === 'max' && isAvailable
                              ? 'bg-amber-500/15 text-amber-300'
                              : effortId === 'high'
                                ? 'bg-[#CC785C]/15 text-[#E8A58F]'
                                : 'bg-[#312F2B] text-[#A4A096]'
                          }`}
                        >
                          {effortId === 'auto' && profile.defaultActive && profile.supported
                            ? 'Увімк. моделлю'
                            : meta.costHint}
                        </span>
                      </div>
                      <p className="text-xs text-[#9E9A92] mt-0.5 leading-snug">
                        {disabledReason || dynamicDescription}
                      </p>
                    </div>
                  </div>

                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-[#CC785C] text-white'
                        : 'border border-[#49463F] text-transparent'
                    }`}
                  >
                    <Check size={14} strokeWidth={2.6} />
                  </div>
                </button>
              );
            })}
          </div>

          {!profile.supported && (
            <div className="flex items-start gap-2.5 text-xs text-[#9E9A92] bg-[#242320] border border-[#34322D] rounded-xl p-3">
              <Info size={15} className="text-[#8A8780] shrink-0 mt-0.5" />
              <span>
                Оберіть модель із підтримкою міркувань (наприклад GPT-5, o3/o4, Gemini 2.5/3, Gemma 4, Claude 3.7/4, DeepSeek-R1/V3.2 або Qwen 3), щоб налаштувати глибину роздумів.
              </span>
            </div>
          )}

          {profile.supported && (
            <div className="flex items-center justify-between text-[11px] text-[#8A8780] pt-1 px-0.5">
              <span className="inline-flex items-center gap-1.5">
                <Clock size={12} />
                <span>{profile.parameterNoteUk}</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
