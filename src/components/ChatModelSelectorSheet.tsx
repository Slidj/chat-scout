import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Search,
  Check,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Film,
  Sparkles,
  EyeOff,
} from 'lucide-react';
import { ChatModelOption } from './ChatPanel';
import { inferModelMediaType } from '../lib/api';
import {
  getTierClasses,
  getTierTextColor,
  getTierSubtextColor,
  resolveColorToHex,
  sortModelsByRankAndPrice,
  getPaginationRange,
} from '../lib/utils';

interface ChatModelSelectorSheetProps {
  isOpen: boolean;
  models: ChatModelOption[];
  selectedModelId: string | null;
  onSelectModel: (modelId: string) => void;
  onClose: () => void;
}

const SHEET_MODELS_PER_PAGE = 10;

const TIER_LABELS_UK: Record<string, string> = {
  legendary: 'Легенда',
  epic: 'Епічна',
  rare: 'Рідкісна',
  uncommon: 'Покращена',
};

function inferDeveloperAliases(model: ChatModelOption): string {
  const parts: string[] = [];
  if (model.providerName) parts.push(model.providerName);

  const id = `${model.id} ${model.name}`.toLowerCase();
  if (/claude|cloude|sonnet|haiku|opus/.test(id)) parts.push('anthropic');
  if (/gpt|o1|o3|o4|dall-e|sora|chatgpt/.test(id)) parts.push('openai');
  if (/gemini|gemma|imagen|veo/.test(id)) parts.push('google');
  if (/deepseek/.test(id)) parts.push('deepseek');
  if (/grok/.test(id)) parts.push('xai');
  if (/llama/.test(id)) parts.push('meta');
  if (/mistral|mixtral|codestral|pixtral/.test(id)) parts.push('mistral');
  if (/qwen/.test(id)) parts.push('alibaba qwen');
  if (/flux/.test(id)) parts.push('black forest labs bfl');

  return parts.join(' ').toLowerCase();
}

export function ChatModelSelectorSheet({
  isOpen,
  models,
  selectedModelId,
  onSelectModel,
  onClose,
}: ChatModelSelectorSheetProps) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isVisible, setIsVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProviderFilter, setSelectedProviderFilter] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setCurrentPage(1);
      const frame = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setIsVisible(true);
        });
      });
      return () => cancelAnimationFrame(frame);
    } else {
      setIsVisible(false);
      const timer = setTimeout(() => {
        setShouldRender(false);
        setSearchQuery('');
        setSelectedProviderFilter('all');
        setCurrentPage(1);
      }, 280);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedProviderFilter]);

  const sortedModels = useMemo(() => sortModelsByRankAndPrice(models), [models]);

  const providerTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of sortedModels) {
      const pName = m.providerName?.trim();
      if (pName) {
        counts.set(pName, (counts.get(pName) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [sortedModels]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedModels.filter((m) => {
      if (selectedProviderFilter !== 'all' && m.providerName !== selectedProviderFilter) {
        return false;
      }
      if (!q) return true;
      const devAliases = inferDeveloperAliases(m);
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        devAliases.includes(q)
      );
    });
  }, [sortedModels, selectedProviderFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredModels.length / SHEET_MODELS_PER_PAGE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedModels = useMemo(
    () =>
      filteredModels.slice(
        (safePage - 1) * SHEET_MODELS_PER_PAGE,
        safePage * SHEET_MODELS_PER_PAGE
      ),
    [filteredModels, safePage]
  );

  const paginationRange = useMemo(
    () => getPaginationRange(safePage, totalPages),
    [safePage, totalPages]
  );

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage > totalPages || nextPage === safePage) return;
    setCurrentPage(nextPage);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!shouldRender) return null;

  const startIdx = filteredModels.length === 0 ? 0 : (safePage - 1) * SHEET_MODELS_PER_PAGE + 1;
  const endIdx = Math.min(safePage * SHEET_MODELS_PER_PAGE, filteredModels.length);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-model-sheet-title"
    >
      {/* Dimmed Backdrop */}
      <div
        onClick={onClose}
        className={`fixed inset-0 bg-black/70 backdrop-blur-[2px] transition-opacity duration-300 motion-reduce:transition-none ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Slide-Up Mobile-First Sheet Container */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full sm:max-w-xl max-h-[88dvh] sm:max-h-[82dvh] bg-[#1E1D1A] border-t sm:border border-[#34322D] rounded-t-[28px] sm:rounded-[28px] shadow-2xl flex flex-col overflow-hidden transform transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          isVisible
            ? 'translate-y-0 opacity-100 sm:scale-100'
            : 'translate-y-full sm:translate-y-10 opacity-0 sm:scale-[0.98]'
        }`}
      >
        {/* Mobile Grab Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#3D3B36]" />
        </div>

        {/* Sheet Header */}
        <div className="px-4 sm:px-5 pt-2 sm:pt-4 pb-3 border-b border-[#2C2A26] shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#2B231E] border border-[#CC785C]/30 text-[#CC785C] flex items-center justify-center shrink-0">
                <Sparkles size={16} />
              </div>
              <div className="min-w-0">
                <h3
                  id="chat-model-sheet-title"
                  className="text-base sm:text-lg font-bold text-[#FAF8F5] tracking-tight leading-tight"
                >
                  Оберіть модель ШІ
                </h3>
                <p className="text-[11px] text-[#8E8B83]">
                  За рангом і вартістю • {filteredModels.length}{' '}
                  {filteredModels.length === 1 ? 'модель' : 'моделей'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-w-[40px] min-h-[40px] -mr-1 rounded-full flex items-center justify-center text-[#9E9A92] hover:text-[#FAF8F5] hover:bg-[#2A2824] transition-colors shrink-0"
              aria-label="Закрити вибір моделі"
            >
              <X size={20} />
            </button>
          </div>

          {/* Search Input (by model name or developer/provider name) */}
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7E7B74] pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Назва моделі або розробник (Anthropic, OpenAI...)"
              className="w-full bg-[#161513] border border-[#34322D] hover:border-[#47443D] focus:border-[#CC785C] rounded-2xl pl-10 pr-10 py-2.5 text-sm text-[#EDE9DF] placeholder-[#76736C] focus:outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#8A8780] hover:text-[#EDE9DF] hover:bg-[#2A2824] transition-colors"
                aria-label="Очистити пошук"
              >
                <X size={15} />
              </button>
            )}
          </div>

          {/* Quick Developer Filter Chips */}
          {providerTabs.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedProviderFilter('all')}
                className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-all border ${
                  selectedProviderFilter === 'all'
                    ? 'bg-[#CC785C] text-white border-[#CC785C]'
                    : 'bg-[#252420] text-[#B8B4AA] border-[#36342F] hover:text-[#EDE9DF]'
                }`}
              >
                Усі ({sortedModels.length})
              </button>
              {providerTabs.map((prov) => (
                <button
                  key={prov.name}
                  type="button"
                  onClick={() =>
                    setSelectedProviderFilter(
                      selectedProviderFilter === prov.name ? 'all' : prov.name
                    )
                  }
                  className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-all border ${
                    selectedProviderFilter === prov.name
                      ? 'bg-[#CC785C] text-white border-[#CC785C]'
                      : 'bg-[#252420] text-[#B8B4AA] border-[#36342F] hover:text-[#EDE9DF]'
                  }`}
                >
                  {prov.name} ({prov.count})
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Scrollable Models List */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 py-3.5 space-y-2.5"
        >
          {paginatedModels.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-medium text-[#DED8CD]">Моделей не знайдено</p>
              <p className="text-xs text-[#8A8780]">
                Спробуйте іншу назву моделі або введіть ім&apos;я розробника (напр. OpenAI, Anthropic, Google).
              </p>
              {(searchQuery || selectedProviderFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedProviderFilter('all');
                  }}
                  className="mt-2 px-3.5 py-1.5 rounded-xl bg-[#2B2925] hover:bg-[#383530] text-xs font-medium text-[#EDE9DF] transition-colors"
                >
                  Скинути фільтри
                </button>
              )}
            </div>
          ) : (
            paginatedModels.map((m) => {
              const isSelected = m.id === selectedModelId;
              const mediaType = inferModelMediaType(m.id, m.modelType, m.supportedEndpoints);
              const tierLabel = m.tier ? TIER_LABELS_UK[m.tier] : undefined;
              const displayPrice = m.shortPriceInfo
                ? m.shortPriceInfo.replace(/\//g, '-')
                : m.priceInfo;

              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onSelectModel(m.id);
                    onClose();
                  }}
                  className={`w-full text-left rounded-2xl transition-all flex items-stretch overflow-hidden relative border active:scale-[0.99] ${getTierClasses(
                    m.tier
                  )} ${
                    isSelected
                      ? 'ring-2 ring-[#CC785C] ring-offset-1 ring-offset-[#1E1D1A]'
                      : ''
                  }`}
                >
                  <div className="p-3 sm:p-3.5 flex-1 min-w-0 flex items-center gap-3 relative z-10">
                    {m.providerLogoUrl ? (
                      <div
                        style={{ backgroundColor: resolveColorToHex(m.providerColor) }}
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 overflow-hidden shadow-xs"
                      >
                        <img
                          src={m.providerLogoUrl}
                          alt={m.providerName || ''}
                          className="w-full h-full object-contain p-1.5"
                        />
                      </div>
                    ) : (
                      <div
                        style={{ backgroundColor: resolveColorToHex(m.providerColor) }}
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white font-bold text-sm shadow-xs"
                      >
                        {(m.providerName || m.name).charAt(0).toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`font-semibold text-sm truncate ${getTierTextColor(
                            m.tier
                          )}`}
                        >
                          {m.name}
                        </span>
                        {mediaType === 'image' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-violet-300 bg-violet-950/60 px-1.5 py-0.5 rounded border border-violet-800/40 shrink-0">
                            <ImageIcon size={9} />
                            Фото
                          </span>
                        )}
                        {mediaType === 'video' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-800/40 shrink-0">
                            <Film size={9} />
                            Відео
                          </span>
                        )}
                        {m.isHidden && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-700/45 shrink-0">
                            <EyeOff size={9} />
                            Прихована
                          </span>
                        )}
                      </div>

                      <div
                        className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] mt-0.5 ${getTierSubtextColor(
                          m.tier
                        )}`}
                      >
                        <span className="truncate">{m.providerName || m.id}</span>
                        {tierLabel && (
                          <>
                            <span aria-hidden="true" className="opacity-50">
                              ·
                            </span>
                            <span className="font-medium">{tierLabel}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right Price & Active Selection Column */}
                  <div className="px-3 sm:px-3.5 flex items-center gap-2 shrink-0 relative z-10 border-l border-[#33312D]/60 bg-[#181715]/55">
                    {displayPrice && (
                      <span className="text-[11.5px] font-semibold text-emerald-400 whitespace-nowrap tabular-nums">
                        {displayPrice}
                      </span>
                    )}
                    {isSelected && (
                      <span className="w-5 h-5 rounded-full bg-[#CC785C] text-white flex items-center justify-center shrink-0">
                        <Check size={12} strokeWidth={2.7} />
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Pagination & Safe-Bottom Footer */}
        <div
          className="px-4 sm:px-5 pt-2.5 border-t border-[#2C2A26] bg-[#1A1916] shrink-0"
          style={{ paddingBottom: 'calc(0.9rem + var(--safe-bottom, 0px))' }}
        >
          {totalPages > 1 ? (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2">
              <span className="text-[11px] text-[#8A8780] tabular-nums">
                Показано {startIdx}–{endIdx} із {filteredModels.length}
              </span>
              <nav
                aria-label="Сторінки моделей"
                className="inline-flex items-center gap-1 bg-[#22211E] border border-[#34322D] rounded-2xl p-1"
              >
                <button
                  type="button"
                  disabled={safePage === 1}
                  onClick={() => handlePageChange(safePage - 1)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-[#C8C3B8] hover:text-white hover:bg-[#2E2C28] disabled:opacity-35 disabled:pointer-events-none transition-colors"
                  aria-label="Попередня сторінка"
                >
                  <ChevronLeft size={15} />
                </button>

                {paginationRange.map((item, idx) =>
                  typeof item === 'number' ? (
                    <button
                      key={`sheet-page-${item}`}
                      type="button"
                      onClick={() => handlePageChange(item)}
                      className={`min-w-[32px] h-8 px-2 rounded-xl text-xs font-semibold tabular-nums transition-all ${
                        item === safePage
                          ? 'bg-[#CC785C] text-white shadow-xs'
                          : 'text-[#C8C3B8] hover:text-white hover:bg-[#2E2C28]'
                      }`}
                    >
                      {item}
                    </button>
                  ) : (
                    <span
                      key={`sheet-ellipsis-${idx}`}
                      className="px-1 text-xs text-[#6E6B64] select-none"
                    >
                      …
                    </span>
                  )
                )}

                <button
                  type="button"
                  disabled={safePage === totalPages}
                  onClick={() => handlePageChange(safePage + 1)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-[#C8C3B8] hover:text-white hover:bg-[#2E2C28] disabled:opacity-35 disabled:pointer-events-none transition-colors"
                  aria-label="Наступна сторінка"
                >
                  <ChevronRight size={15} />
                </button>
              </nav>
            </div>
          ) : (
            <div className="text-center text-[11px] text-[#7E7B74]">
              Моделі відсортовано за рангом та вартістю
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
