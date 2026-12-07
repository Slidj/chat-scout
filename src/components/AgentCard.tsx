import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  Calculator,
  EyeOff,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  MessageSquare,
  Youtube,
} from 'lucide-react';
import { Agent, ModelMediaType } from '../types';
import { resolveColorToHex } from '../lib/utils';

interface AgentCardProps {
  agent: Agent;
  mediaType: ModelMediaType;
  onOpenChat: (agent: Agent) => void;
}

interface AgentCapability {
  key: string;
  label: string;
  tileClass: string;
  icon: React.ReactNode;
}

export function AgentCard({ agent, mediaType, onOpenChat }: AgentCardProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const capabilitiesRef = useRef<HTMLDivElement | null>(null);

  const hexColor = resolveColorToHex(agent.color || '#CC785C');
  const activeTooltipKey = pinnedKey ?? hoveredKey;

  const capabilities = useMemo<AgentCapability[]>(() => {
    const items: AgentCapability[] = [];

    if (mediaType === 'image') {
      items.push({
        key: 'image',
        label: 'Генерація зображень',
        tileClass:
          'bg-violet-950/60 border-violet-700/45 text-violet-300 hover:bg-violet-900/65 hover:border-violet-500/60',
        icon: <ImageIcon size={14} />,
      });
    } else if (mediaType === 'video') {
      items.push({
        key: 'video',
        label: 'Генерація відео',
        tileClass:
          'bg-amber-950/60 border-amber-700/45 text-amber-300 hover:bg-amber-900/65 hover:border-amber-500/60',
        icon: <Film size={14} />,
      });
    }

    if (agent.webSearchEnabled) {
      items.push({
        key: 'webSearch',
        label: 'Веб-пошук',
        tileClass:
          'bg-emerald-950/60 border-emerald-700/45 text-emerald-300 hover:bg-emerald-900/65 hover:border-emerald-500/60',
        icon: <Globe size={14} />,
      });
    }

    if (agent.webReaderEnabled) {
      items.push({
        key: 'webReader',
        label: 'Читання сторінок',
        tileClass:
          'bg-sky-950/60 border-sky-700/45 text-sky-300 hover:bg-sky-900/65 hover:border-sky-500/60',
        icon: <FileText size={14} />,
      });
    }

    if (agent.wikipediaEnabled) {
      items.push({
        key: 'wikipedia',
        label: 'Пошук у Вікіпедії',
        tileClass:
          'bg-indigo-950/60 border-indigo-700/45 text-indigo-300 hover:bg-indigo-900/65 hover:border-indigo-500/60',
        icon: <BookOpen size={14} />,
      });
    }

    if (agent.calculatorEnabled) {
      items.push({
        key: 'calculator',
        label: 'Калькулятор / JS',
        tileClass:
          'bg-amber-950/60 border-amber-700/45 text-amber-300 hover:bg-amber-900/65 hover:border-amber-500/60',
        icon: <Calculator size={14} />,
      });
    }

    if (agent.youtubeReaderEnabled) {
      items.push({
        key: 'youtubeReader',
        label: 'Читання YouTube',
        tileClass:
          'bg-rose-950/60 border-rose-700/45 text-rose-300 hover:bg-rose-900/65 hover:border-rose-500/60',
        icon: <Youtube size={14} />,
      });
    }

    return items;
  }, [
    mediaType,
    agent.webSearchEnabled,
    agent.webReaderEnabled,
    agent.wikipediaEnabled,
    agent.calculatorEnabled,
    agent.youtubeReaderEnabled,
  ]);

  useEffect(() => {
    if (!pinnedKey) return;

    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (
        capabilitiesRef.current &&
        !capabilitiesRef.current.contains(event.target as Node)
      ) {
        setPinnedKey(null);
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [pinnedKey]);

  const handleCardClick = () => {
    if (pinnedKey) {
      setPinnedKey(null);
      return;
    }
    onOpenChat(agent);
  };

  return (
    <div
      onClick={handleCardClick}
      className="group cursor-pointer bg-[#242320] hover:bg-[#292824] rounded-3xl p-4 sm:p-5 border border-[#363430] hover:border-[#4A463E] shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-3.5 relative"
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <div
              style={{ backgroundColor: hexColor }}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl text-white flex items-center justify-center shadow-md shrink-0 group-hover:scale-105 transition-transform"
            >
              <Bot size={22} />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-[#ECE8E1] text-base leading-snug truncate group-hover:text-white transition-colors">
                {agent.name}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <span className="inline-block text-[11px] font-mono text-[#CC785C] bg-[#2D221D] px-2 py-0.5 rounded-md border border-[#463128] truncate max-w-[175px] sm:max-w-[190px]">
                  {agent.modelId}
                </span>
                {agent.isHidden && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded-md border border-amber-700/45 shrink-0">
                    <EyeOff size={10} />
                    Прихований
                  </span>
                )}
              </div>
            </div>
          </div>

          {capabilities.length > 0 && (
            <div
              ref={capabilitiesRef}
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-end gap-1.5 flex-wrap max-w-[144px] sm:max-w-[156px] shrink-0 pt-0.5"
              role="group"
              aria-label="Доступні інструменти агента"
            >
              {capabilities.map((cap) => {
                const isTooltipOpen = activeTooltipKey === cap.key;
                const isPinned = pinnedKey === cap.key;
                return (
                  <div key={cap.key} className="relative inline-flex shrink-0">
                    {isTooltipOpen && (
                      <div
                        role="tooltip"
                        className="absolute bottom-full right-0 mb-2 z-30 pointer-events-none"
                      >
                        <div className="whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#2B2925] border border-[#48443D] text-[11px] font-medium text-[#FAF8F5] shadow-xl">
                          {cap.label}
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onPointerEnter={(e) => {
                        if (e.pointerType !== 'touch') {
                          setHoveredKey(cap.key);
                        }
                      }}
                      onPointerLeave={(e) => {
                        if (e.pointerType !== 'touch') {
                          setHoveredKey((prev) => (prev === cap.key ? null : prev));
                        }
                      }}
                      onFocus={() => setHoveredKey(cap.key)}
                      onBlur={() =>
                        setHoveredKey((prev) => (prev === cap.key ? null : prev))
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        setPinnedKey((prev) => (prev === cap.key ? null : cap.key));
                      }}
                      aria-label={cap.label}
                      aria-expanded={isTooltipOpen}
                      className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg border flex items-center justify-center transition-all active:scale-95 ${
                        cap.tileClass
                      } ${
                        isPinned || isTooltipOpen
                          ? 'ring-1 ring-[#FAF8F5]/45 scale-105'
                          : ''
                      }`}
                    >
                      {cap.icon}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <p className="text-xs sm:text-[13px] text-[#9E9A92] line-clamp-2 leading-relaxed">
          {agent.description || agent.systemPrompt}
        </p>
      </div>

      <div className="space-y-3.5">
        <div
          aria-hidden="true"
          className="h-px w-full bg-gradient-to-r from-transparent via-[#3F3C36] to-transparent"
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenChat(agent);
          }}
          className="w-full min-h-[42px] py-2.5 px-4 rounded-xl bg-[#CC785C] hover:bg-[#D97757] text-white font-semibold text-sm shadow-sm hover:shadow transition-all flex items-center justify-center gap-2 active:scale-[0.985]"
        >
          <MessageSquare size={16} />
          <span>Відкрити чат</span>
          <ArrowRight
            size={15}
            className="opacity-90 transition-transform group-hover:translate-x-0.5"
          />
        </button>
      </div>
    </div>
  );
}
