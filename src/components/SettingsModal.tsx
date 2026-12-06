import { X, Key, Eye, EyeOff, ChevronDown } from 'lucide-react';
import { useState, useEffect } from 'react';
import {
  ChannelGroup,
  SCOUT_CHANNEL_META,
  getSavedUserChannelKeys,
  saveUserChannelKeys
} from '../lib/api';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentApiKey: string;
  onSave: (apiKey: string) => void;
}

export function SettingsModal({ isOpen, onClose, currentApiKey, onSave }: SettingsModalProps) {
  const [apiKeyInput, setApiKeyInput] = useState(currentApiKey);
  const [showPrimary, setShowPrimary] = useState(false);
  const [channelKeys, setChannelKeys] = useState<Record<ChannelGroup, string>>({
    lower: '',
    medium: '',
    high: ''
  });
  const [showChannel, setShowChannel] = useState<Record<ChannelGroup, boolean>>({
    lower: false,
    medium: false,
    high: false
  });
  const [showChannelsSection, setShowChannelsSection] = useState(false);

  useEffect(() => {
    setApiKeyInput(currentApiKey);
    const saved = getSavedUserChannelKeys();
    setChannelKeys(saved);
    if (saved.lower || saved.medium || saved.high) {
      setShowChannelsSection(true);
    }
  }, [currentApiKey, isOpen]);

  if (!isOpen) return null;

  const channelOrder: ChannelGroup[] = ['lower', 'medium', 'high'];

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      style={{ paddingTop: 'calc(4rem + var(--safe-top, 0px))', paddingBottom: 'calc(1.25rem + var(--safe-bottom, 0px))' }}
    >
      <div className="w-full max-w-md max-h-full overflow-y-auto bg-[#242320] text-[#ECE8E1] rounded-3xl shadow-2xl border border-[#383632]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#312F2B]">
          <div className="flex items-center gap-2">
            <Key size={18} className="text-[#CC785C]" />
            <h2 className="text-base font-semibold text-[#ECE8E1] tracking-tight">Налаштування</h2>
          </div>
          <button 
            onClick={onClose}
            className="p-1 rounded-full hover:bg-[#312F2B] transition-colors text-[#9E9A92] hover:text-[#ECE8E1]"
          >
            <X size={20} />
          </button>
        </div>
        
        <div className="p-5 space-y-4">
          <div>
            <label htmlFor="apiKey" className="block text-xs font-semibold text-[#9E9A92] uppercase tracking-wider mb-2">
              API Ключ (Scout AI / Auto)
            </label>
            <div className="relative">
              <input
                id="apiKey"
                type={showPrimary ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="sk-..."
                className="w-full px-3.5 py-2.5 pr-10 border border-[#383632] rounded-xl focus:outline-none focus:border-[#CC785C] bg-[#1B1A17] text-[#ECE8E1] placeholder-[#76736C] text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPrimary((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7E7B74] hover:text-[#ECE8E1] transition-colors"
                title={showPrimary ? 'Приховати' : 'Показати'}
              >
                {showPrimary ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="mt-2 text-xs text-[#9E9A92] leading-relaxed">
              Ваш ключ зберігається виключно локально у вашому браузері/застосунку та використовується для запитів до моделей.
            </p>
          </div>

          <div className="border border-[#33312C] rounded-2xl bg-[#1D1C19] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowChannelsSection((prev) => !prev)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-[#C5C2BA] hover:text-white transition-colors"
            >
              <span>Окремі ключі каналів (lower, medium, high)</span>
              <ChevronDown
                size={15}
                className={`text-[#8E8B83] transition-transform ${showChannelsSection ? 'rotate-180' : ''}`}
              />
            </button>

            {showChannelsSection && (
              <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-[#2E2C28]">
                <p className="text-[11px] text-[#8E8B83] leading-relaxed">
                  Якщо на scout-ai.pp.ua ви створили окремі ключі для тарифних груп замість одного ключа групи auto, вкажіть їх нижче:
                </p>
                {channelOrder.map((group) => {
                  const meta = SCOUT_CHANNEL_META[group];
                  const isVisible = showChannel[group];
                  return (
                    <div key={group} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono font-semibold text-[#D6D2C9]">{group}</span>
                        <span className="text-[#8E8B83]">{meta.priceRange}</span>
                      </div>
                      <div className="relative">
                        <input
                          type={isVisible ? 'text' : 'password'}
                          value={channelKeys[group]}
                          onChange={(e) =>
                            setChannelKeys((prev) => ({
                              ...prev,
                              [group]: e.target.value
                            }))
                          }
                          placeholder={`sk-... (${group})`}
                          className="w-full px-3 py-2 pr-9 border border-[#383632] rounded-xl focus:outline-none focus:border-[#CC785C] bg-[#161512] text-[#ECE8E1] placeholder-[#6B6861] text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setShowChannel((prev) => ({
                              ...prev,
                              [group]: !prev[group]
                            }))
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E7B74] hover:text-[#ECE8E1] transition-colors"
                        >
                          {isVisible ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          
          <button
            onClick={() => {
              saveUserChannelKeys(channelKeys);
              onSave(apiKeyInput.trim());
              onClose();
            }}
            className="w-full py-3 px-4 bg-[#CC785C] hover:bg-[#D97757] text-white font-medium rounded-xl transition-all shadow-md active:scale-98 text-sm"
          >
            Зберегти налаштування
          </button>
        </div>
      </div>
    </div>
  );
}
