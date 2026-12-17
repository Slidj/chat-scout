import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Menu, Settings, MessageSquare, ChevronLeft, Shield, Key, Search,
  Plus, Layers, Cpu, Sparkles, X, Filter, SlidersHorizontal,
  Wallet, Mail, Gift, CreditCard, Trash2, Bot, RefreshCw,
  Home, ChevronRight, Image as ImageIcon, Film, EyeOff, Clock
} from 'lucide-react';
import { SettingsModal } from './components/SettingsModal';
import { ChatPanel } from './components/ChatPanel';
import { AdminPanel } from './components/AdminPanel';
import { TopupModal } from './components/TopupModal';
import { CouponCardModal } from './components/CouponCardModal';
import { AppPreloader } from './components/AppPreloader';
import { ModelDetailsSheet } from './components/ModelDetailsSheet';
import { AgentCard } from './components/AgentCard';
import { Provider, AiModel, Agent } from './types';
import {
  fetchModels,
  fetchModelsFromChannels,
  getSavedAdminChannelKeys,
  getSavedUserChannelKeys,
  getEffectivePrimaryApiKey,
  mergeChannelModels,
  fetchBestUserApiBalance,
  ApiBalanceInfo,
  Model,
  inferModelMediaType
} from './lib/api';
import { 
  getProviders, getModels, trackUserSession, subscribeToCurrentUser, getOrInitClientId,
  TopupRequest, UserCoupon, subscribeUserCoupons, subscribeToTopups,
  subscribePreloaderSettings, getCachedPreloaderSettings, PreloaderSettings, DEFAULT_PRELOADER_SETTINGS,
  subscribeNewUserControlSettings, DEFAULT_NEW_USER_CONTROL_SETTINGS,
  ChatSession, subscribeUserChats, deleteChatSession, subscribeToAgents
} from './lib/db';
import {
  getTierClasses,
  getTierTextColor,
  getTierSubtextColor,
  resolveColorToHex,
  sortModelsByRankAndPrice,
  getPaginationRange
} from './lib/utils';

const MODELS_PER_PAGE = 10;

declare global {
  interface Window {
    Telegram?: {
      WebApp: any;
    };
  }
}

export default function App() {
  const [apiKey, setApiKey] = useState<string>(() => localStorage.getItem('app_api_key') || '');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  // Topup & Coupons State
  const [isTopupModalOpen, setIsTopupModalOpen] = useState(false);
  const [isCouponModalOpen, setIsCouponModalOpen] = useState(false);
  const [userCoupons, setUserCoupons] = useState<UserCoupon[]>([]);
  const [allUserTopups, setAllUserTopups] = useState<TopupRequest[]>([]);

  // User Chats State
  const [userChats, setUserChats] = useState<ChatSession[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);

  // Preloader State
  const [preloaderSettings, setPreloaderSettings] = useState<PreloaderSettings>(getCachedPreloaderSettings);
  const [isPreloaderActive, setIsPreloaderActive] = useState<boolean>(true);
  
  // Data State
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<AiModel[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [activeAgent, setActiveAgent] = useState<Agent | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(true);

  // Search & Navigation State
  const [searchQuery, setSearchQuery] = useState('');
  const [currentView, setCurrentView] = useState<'home' | 'provider'>('home');
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [selectedModelDetails, setSelectedModelDetails] = useState<AiModel | null>(null);
  const [activeTab, setActiveTab] = useState<'providers' | 'models' | 'agents'>('providers');
  const [providerPage, setProviderPage] = useState(1);
  const [allModelsPage, setAllModelsPage] = useState(1);
  
  // Api State
  const [apiModels, setApiModels] = useState<Model[]>([]);
  const [activeChatModelId, setActiveChatModelId] = useState<string>(''); // The actual model ID used for chat
  const [apiBalance, setApiBalance] = useState<ApiBalanceInfo | null>(null);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const lastBalanceFetchRef = useRef<number>(0);
  const balanceRateLimitUntilRef = useRef<number>(0);
  const balanceInFlightRef = useRef<Promise<void> | null>(null);
  const lastModelsFetchRef = useRef<{ signature: string; timestamp: number }>({ signature: '', timestamp: 0 });
  const modelsInFlightRef = useRef<Promise<void> | null>(null);

  const [tgUser, setTgUser] = useState<any>(null);
  const [isUserBlocked, setIsUserBlocked] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [isNewUserLimitReached, setIsNewUserLimitReached] = useState(false);
  const [newUserLimitMessage, setNewUserLimitMessage] = useState<string>('');
  const [isCheckingAccess, setIsCheckingAccess] = useState(false);
  const [accessRetryHint, setAccessRetryHint] = useState<string | null>(null);
  const [slotsOpenNotice, setSlotsOpenNotice] = useState(false);

  const loadData = async (adminOverride?: boolean) => {
    setIsLoadingData(true);
    try {
      const p = await getProviders();
      const m = await getModels();
      setProviders(p);
      setModels(m);
      const canSeeHidden = adminOverride ?? isAdmin;
      const visibleM = canSeeHidden ? m : m.filter(item => !item.isHidden);
      const hiddenApiIds = new Set(m.filter(item => item.isHidden).map(item => item.apiModelId));
      const sortedDefault = sortModelsByRankAndPrice(visibleM);
      if (visibleM.length > 0 && (!activeChatModelId || (!canSeeHidden && hiddenApiIds.has(activeChatModelId)))) {
        setActiveChatModelId(sortedDefault[0].apiModelId);
      } else if (!canSeeHidden && activeChatModelId && hiddenApiIds.has(activeChatModelId)) {
        setActiveChatModelId('');
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoadingData(false);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const ADMIN_TELEGRAM_ID = 1365018137;
    const isAdminQuery = window.location.search.includes('admin=true');
    let telegramUser: any = null;

    // Initialize Telegram Mini App
    if (typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp) {
      window.Telegram.WebApp.ready();
      window.Telegram.WebApp.expand();
      try {
        if (window.Telegram.WebApp.isVersionAtLeast?.('8.0') && window.Telegram.WebApp.requestFullscreen) {
          window.Telegram.WebApp.requestFullscreen();
        }
        if (window.Telegram.WebApp.isVersionAtLeast?.('7.7') && window.Telegram.WebApp.disableVerticalSwipes) {
          window.Telegram.WebApp.disableVerticalSwipes();
        }
      } catch (e) {}

      const platform = window.Telegram.WebApp.platform;
      if (platform && platform !== 'unknown') {
        const rawSafeTop = window.Telegram.WebApp.contentSafeAreaInset?.top || window.Telegram.WebApp.safeAreaInset?.top || 0;
        const safeTop = Math.max(rawSafeTop, 56);
        document.documentElement.style.setProperty('--safe-top', `${safeTop}px`);
        
        try {
          window.Telegram.WebApp.setHeaderColor('#171614');
        } catch (e) {}
      }

      telegramUser = window.Telegram.WebApp.initDataUnsafe?.user || null;
      if (telegramUser) {
        setTgUser(telegramUser);
      }
    }

    const isUserAdmin = telegramUser?.id === ADMIN_TELEGRAM_ID || isAdminQuery;
    const activeUid = telegramUser?.id ? String(telegramUser.id) : getOrInitClientId();

    // Atomic check: existing users pass always; new users race safely against Admin's limit
    trackUserSession(telegramUser || undefined, { bypassNewUserLimit: isUserAdmin }).then((accessRes) => {
      if (!isMounted) return;
      if (!accessRes.allowed && accessRes.limitReached) {
        setNewUserLimitMessage(accessRes.limitMessage || DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText);
        setIsNewUserLimitReached(true);
        setIsPreloaderActive(false);
        setIsChatOpen(false);
        setIsDrawerOpen(false);
        setIsSettingsOpen(false);
      }
    });

    // Live subscription to block status
    const unsubCurrentUser = subscribeToCurrentUser(activeUid, (u) => {
      if (u?.isBlocked) {
        setIsUserBlocked(true);
        setBlockedReason(u.blockedReason || 'Обмеження доступу за рішенням адміністрації');
        setIsChatOpen(false);
      } else {
        setIsUserBlocked(false);
        setBlockedReason(null);
      }
    });

    const unsubCoupons = subscribeUserCoupons(activeUid, (coupons) => {
      setUserCoupons(coupons);
    });

    const unsubTopups = subscribeToTopups((all) => {
      setAllUserTopups(all.filter(t => t.userId === activeUid));
    });

    const unsubChats = subscribeUserChats(activeUid, (chats) => {
      setUserChats(chats);
    });

    const unsubPreloader = subscribePreloaderSettings((settings) => {
      setPreloaderSettings(settings);
      if (!settings.isEnabled) {
        setIsPreloaderActive(false);
      }
    });

    const unsubAgents = subscribeToAgents((liveAgents) => {
      setAgents(liveAgents);
    });

    setIsAdmin(isUserAdmin);
    loadData(isUserAdmin);

    return () => {
      isMounted = false;
      unsubCurrentUser();
      unsubCoupons();
      unsubTopups();
      unsubChats();
      unsubPreloader();
      unsubAgents();
    };
  }, []);

  // Keep limit modal message & slot availability synced in real time while shown
  useEffect(() => {
    if (!isNewUserLimitReached) return;
    const unsub = subscribeNewUserControlSettings((settings) => {
      const nextMsg = settings.limitText?.trim() || DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText;
      setNewUserLimitMessage(nextMsg);
      const hasOpenSlot = settings.maxNewUsers <= 0 || settings.acceptedNewUsers < settings.maxNewUsers;
      setSlotsOpenNotice(hasOpenSlot);
      if (hasOpenSlot) {
        setAccessRetryHint(null);
      }
    });
    return () => unsub();
  }, [isNewUserLimitReached]);

  // Ensure hidden models/agents never remain active for non-admin users
  useEffect(() => {
    if (isAdmin) return;
    const hiddenApiIds = new Set(models.filter(m => m.isHidden).map(m => m.apiModelId));
    const visibleDefault = sortModelsByRankAndPrice(models.filter(m => !m.isHidden));
    if (activeChatModelId && hiddenApiIds.has(activeChatModelId)) {
      setActiveChatModelId(visibleDefault[0]?.apiModelId || '');
    }
    if (selectedModelDetails?.isHidden) {
      setSelectedModelDetails(null);
    }
    if (activeAgent && agents.some(a => a.id === activeAgent.id && a.isHidden)) {
      setActiveAgent(null);
    }
  }, [isAdmin, models, agents, activeChatModelId, selectedModelDetails, activeAgent]);

  const unreadCouponsCount = userCoupons.filter(c => !c.isRead).length;

  const effectiveUserApiKey = getEffectivePrimaryApiKey(apiKey);

  const refreshApiBalance = useCallback(async (force = false, keyOverride?: string) => {
    const keyToUse = (keyOverride ?? getEffectivePrimaryApiKey(apiKey)).trim();
    if (!keyToUse) {
      setApiBalance(null);
      setBalanceError(null);
      return;
    }
    const now = Date.now();
    if (now < balanceRateLimitUntilRef.current) {
      return;
    }
    if (balanceInFlightRef.current) {
      return balanceInFlightRef.current;
    }
    const minIntervalMs = force ? 4500 : 15000;
    if (now - lastBalanceFetchRef.current < minIntervalMs) {
      return;
    }

    lastBalanceFetchRef.current = now;
    setIsLoadingBalance(true);

    const run = (async () => {
      try {
        const info = await fetchBestUserApiBalance(apiKey || keyToUse);
        if (info) {
          setApiBalance(info);
          setBalanceError(null);
        }
      } catch (err: any) {
        if (err?.statusCode === 429 || err?.message?.includes('429')) {
          balanceRateLimitUntilRef.current = Date.now() + 60000;
          setBalanceError((prev) => prev || 'Ліміт 429');
        } else if (err?.message?.includes('Невірний API ключ')) {
          setApiBalance(null);
          setBalanceError('Невірний ключ');
        }
      } finally {
        setIsLoadingBalance(false);
        balanceInFlightRef.current = null;
      }
    })();

    balanceInFlightRef.current = run;
    return run;
  }, [apiKey]);

  const loadApiModels = async (key: string, force = false) => {
    if (modelsInFlightRef.current) {
      return modelsInFlightRef.current;
    }

    const savedAdminChannels = getSavedAdminChannelKeys();
    const savedUserChannels = getSavedUserChannelKeys();
    const trimmedUserKey = (key || '').trim();

    // Deduplicate identical keys across user & admin channels so we never burst duplicate /v1/models calls
    const userUniqueKeys = new Set(
      [trimmedUserKey, savedUserChannels.lower, savedUserChannels.medium, savedUserChannels.high]
        .map((k) => (k || '').trim())
        .filter(Boolean)
    );
    const dedupedAdminChannels = {
      lower: userUniqueKeys.has((savedAdminChannels.lower || '').trim()) ? '' : (savedAdminChannels.lower || '').trim(),
      medium: userUniqueKeys.has((savedAdminChannels.medium || '').trim()) ? '' : (savedAdminChannels.medium || '').trim(),
      high: userUniqueKeys.has((savedAdminChannels.high || '').trim()) ? '' : (savedAdminChannels.high || '').trim(),
    };
    const adminUsedSet = new Set([dedupedAdminChannels.lower, dedupedAdminChannels.medium, dedupedAdminChannels.high].filter(Boolean));
    const userChannelSet = new Set(
      [savedUserChannels.lower, savedUserChannels.medium, savedUserChannels.high]
        .map((k) => (k || '').trim())
        .filter(Boolean)
    );
    const extraPrimaryKey = trimmedUserKey && !userChannelSet.has(trimmedUserKey) && !adminUsedSet.has(trimmedUserKey)
      ? trimmedUserKey
      : '';

    const signature = JSON.stringify([
      savedUserChannels.lower,
      savedUserChannels.medium,
      savedUserChannels.high,
      dedupedAdminChannels.lower,
      dedupedAdminChannels.medium,
      dedupedAdminChannels.high,
      extraPrimaryKey
    ]);
    const now = Date.now();
    if (!force && lastModelsFetchRef.current.signature === signature && now - lastModelsFetchRef.current.timestamp < 30000) {
      return;
    }

    const run = (async () => {
      try {
        lastModelsFetchRef.current = { signature, timestamp: Date.now() };
        const batches: Array<{ group?: 'lower' | 'medium' | 'high'; models: Model[] }> = [];

        if (savedUserChannels.lower || savedUserChannels.medium || savedUserChannels.high) {
          try {
            const userChRes = await fetchModelsFromChannels(savedUserChannels);
            if (userChRes.models.length > 0) batches.push({ models: userChRes.models });
          } catch {}
        }

        if (extraPrimaryKey) {
          try {
            const primaryRes = await fetchModels(extraPrimaryKey);
            if (primaryRes.length > 0) batches.push({ models: primaryRes });
          } catch {}
        }

        if (dedupedAdminChannels.lower || dedupedAdminChannels.medium || dedupedAdminChannels.high) {
          try {
            const adminRes = await fetchModelsFromChannels(dedupedAdminChannels);
            if (adminRes.models.length > 0) batches.push({ models: adminRes.models });
          } catch {}
        }

        if (batches.length > 0) {
          setApiModels(mergeChannelModels(batches));
        }
      } catch (error) {
        console.error("Error loading models from API", error);
      } finally {
        modelsInFlightRef.current = null;
      }
    })();

    modelsInFlightRef.current = run;
    return run;
  };

  useEffect(() => {
    const savedAdminKeys = getSavedAdminChannelKeys();
    const savedUserKeys = getSavedUserChannelKeys();
    const hasAnyChannelKeys = Boolean(
      savedAdminKeys.lower || savedAdminKeys.medium || savedAdminKeys.high ||
      savedUserKeys.lower || savedUserKeys.medium || savedUserKeys.high
    );
    const effectiveKey = getEffectivePrimaryApiKey(apiKey);

    if (effectiveKey) {
      loadApiModels(effectiveKey, settingsVersion > 0);
      refreshApiBalance(true, effectiveKey);
    } else {
      setApiBalance(null);
      setBalanceError(null);
      if (hasAnyChannelKeys) {
        loadApiModels('', settingsVersion > 0);
      }
    }
  }, [apiKey, settingsVersion, refreshApiBalance]);

  // Refresh live balance whenever drawer is opened (respects cooldown inside refreshApiBalance)
  useEffect(() => {
    const effectiveKey = getEffectivePrimaryApiKey(apiKey);
    if (isDrawerOpen && effectiveKey) {
      refreshApiBalance(false, effectiveKey);
    }
  }, [isDrawerOpen, apiKey, refreshApiBalance]);

  useEffect(() => {
    const onVisibilityChange = () => {
      const effectiveKey = getEffectivePrimaryApiKey(apiKey);
      if (document.visibilityState === 'visible' && effectiveKey) {
        refreshApiBalance(false, effectiveKey);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [apiKey, refreshApiBalance]);

  const handleSaveApiKey = (key: string) => {
    setApiKey(key);
    localStorage.setItem('app_api_key', key);
    lastBalanceFetchRef.current = 0;
    balanceRateLimitUntilRef.current = 0;
    setBalanceError(null);
    setSettingsVersion((v) => v + 1);
  };

  const goHome = () => {
    setCurrentView('home');
    setSelectedProvider(null);
    setSelectedModelDetails(null);
  };

  const openProvider = (provider: Provider) => {
    setSelectedProvider(provider);
    setProviderPage(1);
    setCurrentView('provider');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openModelDetails = (model: AiModel) => {
    setSelectedModelDetails(model);
  };

  const isAccessRestricted = isUserBlocked || isNewUserLimitReached;

  const handleRetryNewUserAccess = async () => {
    if (isCheckingAccess) return;
    setIsCheckingAccess(true);
    setAccessRetryHint(null);
    try {
      const telegramUser = window.Telegram?.WebApp?.initDataUnsafe?.user || tgUser || undefined;
      const res = await trackUserSession(telegramUser, { bypassNewUserLimit: isAdmin });
      if (res.allowed) {
        setIsNewUserLimitReached(false);
        setSlotsOpenNotice(false);
        setAccessRetryHint(null);
      } else {
        setNewUserLimitMessage(res.limitMessage || DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText);
        setSlotsOpenNotice(false);
        setAccessRetryHint('Вільних місць на цей етап поки немає. Спробуйте трохи пізніше.');
      }
    } catch {
      setAccessRetryHint('Не вдалося перевірити статус. Спробуйте ще раз.');
    } finally {
      setIsCheckingAccess(false);
    }
  };

  const activateModelForChat = (apiModelId: string) => {
    if (isAccessRestricted) return;
    if (!getEffectivePrimaryApiKey(apiKey)) {
      alert("Будь ласка, введіть ваш персональний API ключ у налаштуваннях для використання чату.");
      setIsSettingsOpen(true);
      return;
    }
    setSelectedModelDetails(null);
    setActiveAgent(null);
    setActiveChatId(null);
    setActiveChatModelId(apiModelId);
    setIsChatOpen(true);
  };

  const activateAgentForChat = (agent: Agent) => {
    if (isAccessRestricted) return;
    if (!getEffectivePrimaryApiKey(apiKey)) {
      alert("Будь ласка, введіть ваш персональний API ключ у налаштуваннях для початку чату з агентом.");
      setIsSettingsOpen(true);
      return;
    }
    setActiveAgent(agent);
    setActiveChatModelId(agent.modelId);
    setActiveChatId(null);
    setIsChatOpen(true);
  };

  const handleStartNewChat = () => {
    if (isAccessRestricted) return;
    if (!getEffectivePrimaryApiKey(apiKey)) {
      setIsSettingsOpen(true);
      return;
    }
    setActiveAgent(null);
    const availableVisible = isAdmin ? models : models.filter(m => !m.isHidden);
    const hiddenApiIds = new Set(models.filter(m => m.isHidden).map(m => m.apiModelId));
    if ((!activeChatModelId || (!isAdmin && hiddenApiIds.has(activeChatModelId))) && availableVisible.length > 0) {
      const sortedVisible = sortModelsByRankAndPrice(availableVisible);
      setActiveChatModelId(sortedVisible[0].apiModelId);
    }
    setActiveChatId(null);
    setIsChatOpen(true);
  };

  const handleSelectChatFromDrawer = (chat: ChatSession) => {
    if (isAccessRestricted) return;
    if (!getEffectivePrimaryApiKey(apiKey)) {
      setIsSettingsOpen(true);
      return;
    }
    const availableAgents = isAdmin ? agents : agents.filter(a => !a.isHidden);
    const availableModels = isAdmin ? models : models.filter(m => !m.isHidden);
    const hiddenApiIds = new Set(models.filter(m => m.isHidden).map(m => m.apiModelId));
    if (chat.agentId) {
      const matchedAgent = availableAgents.find(a => a.id === chat.agentId) || null;
      setActiveAgent(matchedAgent);
    } else {
      setActiveAgent(null);
    }
    if (chat.modelId) {
      if (!isAdmin && hiddenApiIds.has(chat.modelId)) {
        const sortedVisible = sortModelsByRankAndPrice(availableModels);
        setActiveChatModelId(sortedVisible[0]?.apiModelId || '');
      } else {
        setActiveChatModelId(chat.modelId);
      }
    }
    setActiveChatId(chat.id);
    setIsChatOpen(true);
    setIsDrawerOpen(false);
  };

  const handleDeleteChatFromDrawer = async (chatId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Видалити цей чат з історії та з бази даних?')) {
      try {
        await deleteChatSession(chatId);
        if (activeChatId === chatId) {
          setActiveChatId(null);
        }
      } catch (err) {
        console.error('Error deleting chat from drawer:', err);
      }
    }
  };

  // Reset pagination when search query changes
  useEffect(() => {
    setAllModelsPage(1);
  }, [searchQuery]);

  const visibleModels = isAdmin ? models : models.filter(m => !m.isHidden);
  const visibleAgents = isAdmin ? agents : agents.filter(a => !a.isHidden);
  const hiddenCatalogApiIds = new Set(
    models.filter(m => m.isHidden).map(m => m.apiModelId)
  );

  // Filtered providers, models, and agents based on search
  const filteredProviders = providers.filter(p => 
    p.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
    p.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredModels = sortModelsByRankAndPrice(
    visibleModels.filter(m => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      const prov = providers.find(p => p.id === m.providerId);
      const provMatch = prov
        ? prov.name.toLowerCase().includes(q) || prov.description.toLowerCase().includes(q)
        : false;
      const id = `${m.apiModelId} ${m.name}`.toLowerCase();
      const brandParts: string[] = [];
      if (/claude|cloude|sonnet|haiku|opus/.test(id)) brandParts.push('anthropic');
      if (/gpt|o1|o3|o4|dall-e|sora|chatgpt/.test(id)) brandParts.push('openai');
      if (/gemini|gemma|imagen|veo/.test(id)) brandParts.push('google');
      if (/deepseek/.test(id)) brandParts.push('deepseek');
      if (/grok/.test(id)) brandParts.push('xai');
      if (/llama/.test(id)) brandParts.push('meta');
      if (/mistral|mixtral|codestral|pixtral/.test(id)) brandParts.push('mistral');
      if (/qwen/.test(id)) brandParts.push('alibaba qwen');
      if (/flux/.test(id)) brandParts.push('black forest labs bfl');

      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.apiModelId.toLowerCase().includes(q) ||
        provMatch ||
        brandParts.join(' ').includes(q)
      );
    })
  );

  const totalAllModelsPages = Math.max(1, Math.ceil(filteredModels.length / MODELS_PER_PAGE));
  const safeAllModelsPage = Math.min(Math.max(1, allModelsPage), totalAllModelsPages);
  const paginatedAllModels = filteredModels.slice(
    (safeAllModelsPage - 1) * MODELS_PER_PAGE,
    safeAllModelsPage * MODELS_PER_PAGE
  );

  const sortedProviderModels = selectedProvider
    ? sortModelsByRankAndPrice(visibleModels.filter(m => m.providerId === selectedProvider.id))
    : [];
  const totalProviderPages = Math.max(1, Math.ceil(sortedProviderModels.length / MODELS_PER_PAGE));
  const safeProviderPage = Math.min(Math.max(1, providerPage), totalProviderPages);
  const paginatedProviderModels = sortedProviderModels.slice(
    (safeProviderPage - 1) * MODELS_PER_PAGE,
    safeProviderPage * MODELS_PER_PAGE
  );

  const renderPaginationBar = (
    currentPage: number,
    totalPages: number,
    totalItems: number,
    onPageChange: (nextPage: number) => void
  ) => {
    if (totalPages <= 1) return null;
    const range = getPaginationRange(currentPage, totalPages);
    const startIdx = (currentPage - 1) * MODELS_PER_PAGE + 1;
    const endIdx = Math.min(currentPage * MODELS_PER_PAGE, totalItems);

    const handleSwitch = (p: number) => {
      if (p < 1 || p > totalPages || p === currentPage) return;
      onPageChange(p);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    return (
      <div className="pt-3 flex flex-col items-center gap-2.5">
        <div className="text-[11px] text-[#8A8780] tabular-nums">
          Показано {startIdx}–{endIdx} із {totalItems} моделей
        </div>
        <nav
          aria-label="Навігація сторінками моделей"
          className="inline-flex items-center gap-1.5 bg-[#201F1C] border border-[#32302B] rounded-2xl p-1.5 shadow-md"
        >
          <button
            type="button"
            disabled={currentPage === 1}
            onClick={() => handleSwitch(currentPage - 1)}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#C8C3B8] hover:text-white hover:bg-[#2E2C28] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            aria-label="Попередня сторінка"
          >
            <ChevronLeft size={16} />
          </button>

          {range.map((item, idx) =>
            typeof item === 'number' ? (
              <button
                key={`page-${item}`}
                type="button"
                onClick={() => handleSwitch(item)}
                className={`min-w-[36px] h-9 px-2.5 rounded-xl text-xs font-semibold tabular-nums transition-all ${
                  item === currentPage
                    ? 'bg-[#CC785C] text-white shadow-sm'
                    : 'text-[#C8C3B8] hover:text-white hover:bg-[#2E2C28]'
                }`}
                aria-current={item === currentPage ? 'page' : undefined}
              >
                {item}
              </button>
            ) : (
              <span
                key={`ellipsis-${idx}`}
                className="px-1.5 text-xs text-[#6E6B64] select-none"
              >
                …
              </span>
            )
          )}

          <button
            type="button"
            disabled={currentPage === totalPages}
            onClick={() => handleSwitch(currentPage + 1)}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#C8C3B8] hover:text-white hover:bg-[#2E2C28] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            aria-label="Наступна сторінка"
          >
            <ChevronRight size={16} />
          </button>
        </nav>
      </div>
    );
  };

  const filteredAgents = visibleAgents.filter(a => {
    const q = searchQuery.toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      (a.description || '').toLowerCase().includes(q) ||
      a.systemPrompt.toLowerCase().includes(q) ||
      a.modelId.toLowerCase().includes(q)
    );
  });

  const visibleApiModels = isAdmin
    ? apiModels
    : apiModels.filter(am => !hiddenCatalogApiIds.has(am.id));

  const enrichedChatModels = models.length > 0
    ? sortModelsByRankAndPrice(visibleModels).map(m => {
        const prov = providers.find(p => p.id === m.providerId);
        const amMatch = apiModels.find(am => am.id === m.apiModelId);
        return {
          id: m.apiModelId,
          name: m.name,
          tier: m.tier,
          modelType: m.modelType || amMatch?.modelType,
          supportedEndpoints: amMatch?.supportedEndpoints,
          supportedParameters: amMatch?.supportedParameters,
          channelGroup: m.channelGroup || amMatch?.channelGroup,
          channelGroups: amMatch?.channelGroups,
          shortPriceInfo: m.shortPriceInfo,
          priceInfo: m.priceInfo,
          description: m.description,
          reasoningSupport: m.reasoningSupport,
          providerName: prov?.name,
          providerColor: prov?.color,
          providerLogoUrl: prov?.logoUrl,
          isHidden: m.isHidden,
        };
      })
    : visibleApiModels.map(am => ({
        id: am.id,
        name: am.name,
        tier: 'common',
        modelType: am.modelType,
        supportedEndpoints: am.supportedEndpoints,
        supportedParameters: am.supportedParameters,
        channelGroup: am.channelGroup,
        channelGroups: am.channelGroups,
      }));

  return (
    <div className="min-h-screen bg-[#171614] text-[#ECE8E1] font-sans pb-28 selection:bg-[#CC785C]/30 selection:text-white">
      
      {/* App Preloader (Video/GIF for 1st visit / new video, Harmonic Wave for repeat visits) */}
      {isPreloaderActive && !isAccessRestricted && (
        <AppPreloader
          settings={preloaderSettings}
          onFinished={() => setIsPreloaderActive(false)}
        />
      )}

      {/* Claude Mobile Top App Bar (Screenshot 2) */}
      <header 
        className="sticky top-0 z-30 flex items-center justify-between px-4 pb-3 bg-[#171614]/90 backdrop-blur-md border-b border-[#2C2A26]"
        style={{ paddingTop: 'calc(2.75rem + var(--safe-top, 0px))' }}
      >
        <div className="flex items-center gap-3">
          {currentView !== 'home' ? (
            <button 
              onClick={goHome}
              className="p-2 -ml-2 rounded-full hover:bg-[#252421] text-[#ECE8E1] transition-colors"
            >
              <ChevronLeft size={24} />
            </button>
          ) : (
            <button 
              onClick={() => setIsDrawerOpen(true)}
              className="p-2 -ml-2 rounded-full hover:bg-[#252421] text-[#ECE8E1] transition-colors"
              title="Меню"
            >
              <Menu size={22} />
            </button>
          )}

          <h1 className="font-semibold text-base text-[#ECE8E1] tracking-tight">
            {currentView === 'home' && (searchQuery ? 'Пошук' : 'Головна')}
            {currentView === 'provider' && selectedProvider?.name}
          </h1>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Animated Envelope for Topup / Admin Coupon notifications */}
          {(userCoupons.length > 0 || unreadCouponsCount > 0) && (
            <button
              onClick={() => setIsCouponModalOpen(true)}
              className={`relative p-2 rounded-full transition-all ${
                unreadCouponsCount > 0 
                  ? 'animate-envelope-pulse ring-1 ring-amber-500/40 bg-[#25201A]' 
                  : 'text-[#9E9A92] hover:text-[#ECE8E1] hover:bg-[#252421]'
              }`}
              title={unreadCouponsCount > 0 ? "Вам надіслано новий купон на поповнення!" : "Мої купони"}
            >
              <Mail size={20} className={unreadCouponsCount > 0 ? 'stroke-[2.2]' : ''} />
              {unreadCouponsCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500 border border-[#181715]"></span>
                </span>
              )}
            </button>
          )}

          {isAdmin && (
            <button
              onClick={() => setIsAdminOpen(true)}
              className="p-2 rounded-full text-[#9E9A92] hover:text-[#ECE8E1] hover:bg-[#252421] transition-colors"
              title="Admin Panel"
            >
              <Shield size={20} />
            </button>
          )}
          <button
            onClick={() => setIsSettingsOpen(true)}
            className={`p-2 rounded-full transition-colors ${!effectiveUserApiKey ? 'text-[#CC785C] animate-pulse' : 'text-[#9E9A92] hover:text-[#ECE8E1] hover:bg-[#252421]'}`}
            title="Налаштування"
          >
            <Settings size={20} />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="p-4 max-w-3xl mx-auto space-y-6">
        
        {/* Search Bar - Claude Style (Screenshot 2) */}
        {currentView === 'home' && (
          <div className="relative">
            <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#76736C]" />
            <input 
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search"
              className="w-full bg-[#23221F] border border-[#383632] hover:border-[#4B4842] focus:border-[#CC785C] rounded-2xl pl-10 pr-10 py-2.5 text-sm text-[#ECE8E1] placeholder-[#76736C] focus:outline-none transition-all shadow-xs"
            />
            {searchQuery && (
              <button 
                onClick={() => setSearchQuery('')}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#76736C] hover:text-[#ECE8E1]"
              >
                <X size={16} />
              </button>
            )}
          </div>
        )}

        {/* API Key Banner if missing */}
        {!effectiveUserApiKey && (
          <div className="bg-[#242320] border border-[#3E3C37] rounded-2xl p-4 flex gap-3.5 items-start">
            <div className="p-2 bg-[#2E2C29] text-[#CC785C] rounded-xl shrink-0">
              <Key size={18} />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-medium text-sm text-[#ECE8E1] mb-1">Потрібен API ключ</h3>
              <p className="text-xs text-[#9E9A92] mb-3 leading-relaxed">
                Додайте свій безкоштовний або персональний ключ, щоб розпочати діалоги з моделями.
              </p>
              <button 
                onClick={() => setIsSettingsOpen(true)} 
                className="text-xs font-semibold bg-[#CC785C] hover:bg-[#D97757] text-white px-3.5 py-1.5 rounded-lg transition-colors shadow-xs"
              >
                Ввести ключ
              </button>
            </div>
          </div>
        )}

        {/* HOME VIEW: Providers & Models Catalog */}
        {currentView === 'home' && (
          <div className="space-y-6 animate-in fade-in duration-200">
            
            {/* View Selector Tabs: Providers vs Models vs Agents */}
            <div className="flex items-center gap-2 border-b border-[#2C2A26] pb-2 overflow-x-auto no-scrollbar">
              <button
                onClick={() => setActiveTab('providers')}
                className={`text-sm font-medium px-3 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'providers' 
                    ? 'bg-[#2E2C29] text-[#ECE8E1] font-semibold border border-[#3A3834]' 
                    : 'text-[#8A8780] hover:text-[#ECE8E1]'
                }`}
              >
                Постачальники ({filteredProviders.length})
              </button>
              <button
                onClick={() => setActiveTab('models')}
                className={`text-sm font-medium px-3 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'models' 
                    ? 'bg-[#2E2C29] text-[#ECE8E1] font-semibold border border-[#3A3834]' 
                    : 'text-[#8A8780] hover:text-[#ECE8E1]'
                }`}
              >
                Всі Моделі ({filteredModels.length})
              </button>
              <button
                onClick={() => setActiveTab('agents')}
                className={`text-sm font-medium px-3 py-1.5 rounded-full transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  activeTab === 'agents' 
                    ? 'bg-[#2E2C29] text-[#ECE8E1] font-semibold border border-[#3A3834]' 
                    : 'text-[#8A8780] hover:text-[#ECE8E1]'
                }`}
              >
                <Bot size={14} className={activeTab === 'agents' ? 'text-[#CC785C]' : ''} />
                <span>Агенти ({filteredAgents.length})</span>
              </button>
            </div>

            {isLoadingData ? (
              <div className="text-center py-16 text-[#8A8780] text-sm">Завантаження каталогу...</div>
            ) : activeTab === 'providers' ? (
              
              /* Providers Grid */
              <div>
                {filteredProviders.length === 0 ? (
                  <div className="text-center py-12 bg-[#242320] rounded-2xl border border-[#363430]">
                    <p className="text-sm text-[#9E9A92] mb-3">Постачальників не знайдено</p>
                    {isAdmin && (
                      <button onClick={() => setIsAdminOpen(true)} className="bg-[#CC785C] text-white px-4 py-2 rounded-xl text-xs font-semibold">
                        Відкрити адмінку
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                    {filteredProviders.map((provider) => {
                      const hexColor = resolveColorToHex(provider.color);
                      const modelCount = visibleModels.filter(m => m.providerId === provider.id).length;
                      return (
                        <div 
                          key={provider.id}
                          onClick={() => openProvider(provider)}
                          className="group cursor-pointer bg-[#242320] hover:bg-[#2A2926] rounded-2xl p-4 border border-[#363430] hover:border-[#4B4842] shadow-xs hover:shadow-md transition-all flex flex-col items-center text-center aspect-[4/5] justify-center relative overflow-hidden"
                        >
                          <div 
                            style={{ backgroundColor: hexColor }}
                            className="w-16 h-16 rounded-2xl text-white flex items-center justify-center font-bold text-2xl shadow-md mb-3.5 group-hover:scale-105 transition-transform overflow-hidden relative"
                          >
                            {provider.logoUrl ? (
                              <img 
                                src={provider.logoUrl} 
                                alt={provider.name} 
                                className="w-full h-full object-contain p-2.5 drop-shadow-sm" 
                              />
                            ) : (
                              <span>{provider.name.charAt(0).toUpperCase()}</span>
                            )}
                          </div>
                          
                          <h3 className="font-semibold text-[#ECE8E1] text-sm group-hover:text-white transition-colors">{provider.name}</h3>
                          <p className="text-xs text-[#9E9A92] mt-1 line-clamp-2 leading-relaxed">{provider.description}</p>
                          <span className="text-[11px] text-[#7A776F] mt-2 font-medium">
                            {modelCount} {modelCount === 1 ? 'модель' : 'моделей'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

            ) : activeTab === 'agents' ? (

              /* Custom AI Agents List (LibreChat style) */
              <div>
                {filteredAgents.length === 0 ? (
                  <div className="text-center py-12 px-4 bg-[#242320] rounded-3xl border border-[#363430] space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-[#2E2420] text-[#CC785C] flex items-center justify-center mx-auto">
                      <Bot size={24} />
                    </div>
                    <p className="text-sm font-medium text-[#ECE8E1]">Агентів поки не знайдено</p>
                    <p className="text-xs text-[#8A8780] max-w-xs mx-auto">
                      {searchQuery
                        ? 'Спробуйте змінити пошуковий запит.'
                        : 'Адміністратор ще не створив спеціалізованих ШІ-агентів.'}
                    </p>
                    {isAdmin && (
                      <button
                        onClick={() => setIsAdminOpen(true)}
                        className="bg-[#CC785C] hover:bg-[#D97757] text-white px-4 py-2 rounded-xl text-xs font-semibold transition-colors"
                      >
                        Створити в адмінці
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {filteredAgents.map(agent => {
                      const catalogMatch = models.find(cm => cm.apiModelId === agent.modelId);
                      const apiMatch = apiModels.find(am => am.id === agent.modelId);
                      const agentMediaType = inferModelMediaType(
                        agent.modelId,
                        catalogMatch?.modelType || apiMatch?.modelType,
                        apiMatch?.supportedEndpoints
                      );
                      return (
                        <AgentCard
                          key={agent.id}
                          agent={agent}
                          mediaType={agentMediaType}
                          onOpenChat={activateAgentForChat}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

            ) : (

              /* All Models List (Sorted by Tier & Price, 10 per page) */
              <div className="space-y-3">
                {paginatedAllModels.map(model => {
                  const prov = providers.find(p => p.id === model.providerId);
                  const amMatch = apiModels.find(am => am.id === model.apiModelId);
                  const mediaType = inferModelMediaType(model.apiModelId, model.modelType || amMatch?.modelType, amMatch?.supportedEndpoints);
                  return (
                    <div 
                      key={model.id}
                      onClick={() => openModelDetails(model)}
                      className={`rounded-2xl cursor-pointer transition-all flex overflow-hidden relative border ${getTierClasses(model.tier)}`}
                    >
                      {!isChatOpen && model.tier && model.tier !== 'common' && (
                        <div className="stars-container opacity-40"></div>
                      )}
                      
                      <div className="p-3.5 flex-1 relative z-10 flex items-center gap-3">
                        {prov?.logoUrl ? (
                          <div 
                            style={{ backgroundColor: resolveColorToHex(prov.color) }}
                            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 overflow-hidden shadow-xs"
                          >
                            <img src={prov.logoUrl} alt="" className="w-full h-full object-contain p-1.5" />
                          </div>
                        ) : null}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h3 className={`font-semibold text-sm truncate ${getTierTextColor(model.tier)}`}>{model.name}</h3>
                            {mediaType === 'image' && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-violet-300 bg-violet-950/60 px-1.5 py-0.5 rounded border border-violet-800/40 shrink-0">
                                <ImageIcon size={10} />
                                Фото
                              </span>
                            )}
                            {mediaType === 'video' && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-800/40 shrink-0">
                                <Film size={10} />
                                Відео
                              </span>
                            )}
                            {isAdmin && model.isHidden && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-700/45 shrink-0">
                                <EyeOff size={10} />
                                Прихована
                              </span>
                            )}
                          </div>
                          <p className={`text-xs mt-0.5 truncate ${getTierSubtextColor(model.tier)}`}>{prov?.name}</p>
                        </div>
                      </div>

                      <div className="px-4 flex items-center justify-center shrink-0 relative z-10 border-l border-[#33312D]/60 bg-[#1D1C19]/40">
                        <span className="text-xs font-semibold text-emerald-400 whitespace-nowrap">
                          {model.shortPriceInfo ? model.shortPriceInfo.replace(/\//g, '-') : model.priceInfo}
                        </span>
                      </div>
                    </div>
                  );
                })}

                {renderPaginationBar(
                  safeAllModelsPage,
                  totalAllModelsPages,
                  filteredModels.length,
                  setAllModelsPage
                )}
              </div>

            )}

          </div>
        )}

        {/* PROVIDER VIEW: Models of Selected Provider */}
        {currentView === 'provider' && selectedProvider && (
          <div className="space-y-4 animate-in fade-in duration-200">
            {/* Provider banner in Claude dark style */}
            <div className="bg-[#242320] rounded-2xl p-4 border border-[#363430] flex items-center gap-4">
              <div 
                style={{ backgroundColor: resolveColorToHex(selectedProvider.color) }}
                className="w-14 h-14 rounded-2xl text-white flex items-center justify-center font-bold text-2xl shadow-sm shrink-0 overflow-hidden relative"
              >
                {selectedProvider.logoUrl ? (
                  <img src={selectedProvider.logoUrl} alt={selectedProvider.name} className="w-full h-full object-contain p-2" />
                ) : (
                  <span>{selectedProvider.name.charAt(0).toUpperCase()}</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-bold text-[#ECE8E1]">{selectedProvider.name}</h2>
                <p className="text-xs text-[#9E9A92] mt-0.5 leading-relaxed line-clamp-2">{selectedProvider.description}</p>
              </div>
            </div>

            <div className="flex justify-between items-center pt-2">
              <h3 className="text-sm font-semibold text-[#ECE8E1]">Доступні моделі</h3>
              <span className="text-xs text-[#8A8780]">
                {sortedProviderModels.length} моделей
              </span>
            </div>
            
            <div className="space-y-3">
              {paginatedProviderModels.map(model => {
                  const amMatch = apiModels.find(am => am.id === model.apiModelId);
                  const mediaType = inferModelMediaType(model.apiModelId, model.modelType || amMatch?.modelType, amMatch?.supportedEndpoints);
                  return (
                    <div 
                      key={model.id}
                      onClick={() => openModelDetails(model)}
                      className={`rounded-2xl cursor-pointer transition-all flex overflow-hidden relative border ${getTierClasses(model.tier)}`}
                    >
                      {!isChatOpen && model.tier && model.tier !== 'common' && (
                        <div className="stars-container opacity-40"></div>
                      )}
                      <div className="p-3.5 flex-1 relative z-10">
                        <div className="flex items-center gap-1.5">
                          <h3 className={`font-semibold text-sm ${getTierTextColor(model.tier)}`}>{model.name}</h3>
                          {mediaType === 'image' && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-violet-300 bg-violet-950/60 px-1.5 py-0.5 rounded border border-violet-800/40 shrink-0">
                              <ImageIcon size={10} />
                              Фото
                            </span>
                          )}
                          {mediaType === 'video' && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-800/40 shrink-0">
                              <Film size={10} />
                              Відео
                            </span>
                          )}
                          {isAdmin && model.isHidden && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-700/45 shrink-0">
                              <EyeOff size={10} />
                              Прихована
                            </span>
                          )}
                        </div>
                        <p className={`text-xs mt-0.5 line-clamp-1 ${getTierSubtextColor(model.tier)}`}>{model.description}</p>
                      </div>
                      <div className="px-4 flex items-center justify-center shrink-0 relative z-10 border-l border-[#33312D]/60 bg-[#1D1C19]/40">
                        <span className="text-xs font-semibold text-emerald-400 whitespace-nowrap">
                          {model.shortPriceInfo ? model.shortPriceInfo.replace(/\//g, '-') : model.priceInfo}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>

            {renderPaginationBar(
              safeProviderPage,
              totalProviderPages,
              sortedProviderModels.length,
              setProviderPage
            )}
          </div>
        )}

      </main>

      {/* Slide-Up Model Details Sheet */}
      <ModelDetailsSheet
        model={selectedModelDetails}
        provider={
          selectedModelDetails
            ? providers.find(p => p.id === selectedModelDetails.providerId) || null
            : null
        }
        apiMatch={
          selectedModelDetails
            ? apiModels.find(am => am.id === selectedModelDetails.apiModelId) || null
            : null
        }
        onClose={() => setSelectedModelDetails(null)}
        onStartChat={activateModelForChat}
      />

      {/* Claude Signature Floating "+ New chat" Pill (hidden while ModelDetailsSheet is open) */}
      {!selectedModelDetails && (
        <div 
          className="fixed bottom-6 right-4 sm:right-6 z-30"
          style={{ marginBottom: 'var(--safe-bottom, 0px)' }}
        >
          <button
            onClick={handleStartNewChat}
            className="bg-[#FAF8F5] hover:bg-white text-black font-semibold text-sm px-5 py-3 rounded-full shadow-2xl flex items-center gap-2 active:scale-95 transition-all"
            title="Новий чат"
          >
            <Plus size={18} className="text-black" />
            <span>New chat</span>
          </button>
        </div>
      )}

      {/* Claude Left Navigation Drawer (Screenshot 1 & Smooth Slide Transition) */}
      <div 
        className={`fixed inset-0 z-50 flex transition-[visibility] duration-300 ${
          isDrawerOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
        }`}
      >
        {/* Dark Backdrop */}
        <div 
          className={`fixed inset-0 bg-black/60 transition-opacity duration-300 ease-out ${
            isDrawerOpen ? 'opacity-100 backdrop-blur-xs' : 'opacity-0'
          }`}
          onClick={() => setIsDrawerOpen(false)}
        />

        {/* Drawer Panel */}
        <div 
          className={`relative w-[82vw] max-w-[320px] sm:w-80 bg-[#191816] border-r border-[#2C2B27] h-full flex flex-col p-4 sm:p-5 shadow-2xl z-10 transform transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            isDrawerOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
          onClick={(e) => e.stopPropagation()}
          style={{ paddingTop: 'calc(2.5rem + var(--safe-top, 0px))', paddingBottom: 'calc(1.5rem + var(--safe-bottom, 0px))' }}
        >
            {/* Brand Wordmark */}
            <div className="flex items-center justify-between mb-6 px-1">
              <div className="flex items-baseline gap-2">
                <h1 className="font-claude-serif text-3xl font-normal text-[#FAF8F5] tracking-tight leading-none">
                  Scout
                </h1>
              </div>
              <button 
                onClick={() => setIsDrawerOpen(false)}
                className="p-2 -mr-1 rounded-full text-[#8A8780] hover:text-white hover:bg-[#242320] transition-colors"
                aria-label="Закрити меню"
              >
                <X size={20} />
              </button>
            </div>

            {/* Main Menu Links */}
            <div className="space-y-1.5">
              <div 
                onClick={() => { goHome(); setActiveTab('providers'); setIsDrawerOpen(false); }}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl cursor-pointer transition-colors text-sm font-medium ${
                  currentView === 'home' && activeTab !== 'agents' && !isChatOpen
                    ? 'bg-[#2E2C29] text-[#ECE8E1]'
                    : 'text-[#8A8780] hover:text-[#ECE8E1] hover:bg-[#242320]'
                }`}
              >
                <Home size={18} />
                <span>Головна</span>
              </div>

              <div 
                onClick={() => { goHome(); setActiveTab('agents'); setIsDrawerOpen(false); }}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-2xl cursor-pointer transition-colors text-sm font-medium ${
                  currentView === 'home' && activeTab === 'agents' && !isChatOpen
                    ? 'bg-[#2E2C29] text-[#ECE8E1]'
                    : 'text-[#8A8780] hover:text-[#ECE8E1] hover:bg-[#242320]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Bot size={18} className="text-[#CC785C]" />
                  <span>Агенти</span>
                </div>
                {visibleAgents.length > 0 && (
                  <span className="text-[10px] font-mono text-[#8A8780] bg-[#22201D] px-2 py-0.5 rounded-full border border-[#34322E] tabular-nums">
                    {visibleAgents.length}
                  </span>
                )}
              </div>

              {/* Top-up Balance Item */}
              <div 
                onClick={() => { setIsTopupModalOpen(true); setIsDrawerOpen(false); }}
                className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all text-sm font-medium text-[#ECE8E1] bg-[#22201D] hover:bg-[#2A2824] border border-[#3A352F] hover:border-[#CC785C]/50 group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-6 h-6 rounded-lg bg-[#3D291F] text-[#CC785C] flex items-center justify-center">
                    <Wallet size={14} />
                  </div>
                  <span className="group-hover:text-[#FAF8F5]">Поповнити баланс</span>
                </div>
                <span className="text-[10px] font-semibold text-[#CC785C] bg-[#34241B] px-2 py-0.5 rounded-full border border-[#523425]">
                  ₴ Карта
                </span>
              </div>

              {/* User Coupons Item */}
              {userCoupons.length > 0 && (
                <div 
                  onClick={() => { setIsCouponModalOpen(true); setIsDrawerOpen(false); }}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all text-sm font-medium text-[#ECE8E1] hover:bg-[#242320] group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-lg bg-[#3C321E] text-amber-400 flex items-center justify-center">
                      <Gift size={14} />
                    </div>
                    <span>Мої купони</span>
                  </div>
                  {unreadCouponsCount > 0 ? (
                    <span className="text-[10px] font-bold text-white bg-red-500 px-2 py-0.5 rounded-full animate-pulse shadow-sm">
                      +{unreadCouponsCount} нові
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium text-[#8A8780] bg-[#252421] px-2 py-0.5 rounded-full tabular-nums">
                      {userCoupons.length}
                    </span>
                  )}
                </div>
              )}

              {/* Admin-only Distinguished Panel Entry */}
              {isAdmin && (
                <div 
                  onClick={() => { setIsAdminOpen(true); setIsDrawerOpen(false); }}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all text-sm font-semibold text-[#FAF8F5] bg-gradient-to-r from-[#2D211B] to-[#231E1B] hover:from-[#38271F] hover:to-[#2B231F] border border-[#CC785C]/45 hover:border-[#CC785C] shadow-xs group mt-1"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-lg bg-[#CC785C]/20 border border-[#CC785C]/40 text-[#E59275] flex items-center justify-center">
                      <Shield size={14} />
                    </div>
                    <span>Адмін панель</span>
                  </div>
                  <ChevronRight size={15} className="text-[#CC785C] group-hover:translate-x-0.5 transition-transform" />
                </div>
              )}
            </div>

            {/* Recents Section - Real User Chat History */}
            <div className="mt-5 pt-4 border-t border-[#2C2B27] flex-1 overflow-y-auto pr-1 min-h-[160px]">
              <div className="flex items-center justify-between px-3.5 mb-2.5">
                <span className="text-xs font-semibold text-[#76736C] uppercase tracking-wider">
                  Нещодавні
                </span>
                {userChats.length > 0 && (
                  <span className="text-[10px] font-mono text-[#8A8780] bg-[#22201D] px-2 py-0.5 rounded-full border border-[#34322E] tabular-nums">
                    {userChats.length}
                  </span>
                )}
              </div>

              {userChats.length === 0 ? (
                <div className="px-3.5 py-4 text-center border border-dashed border-[#2E2C28] rounded-2xl bg-[#1C1B18]/50 my-1">
                  <MessageSquare size={18} className="mx-auto text-[#66635C] mb-1.5" />
                  <p className="text-xs text-[#8A8780] font-medium">Немає збережених чатів</p>
                  <p className="text-[11px] text-[#66635C] mt-0.5">Почніть новий діалог з ШІ</p>
                </div>
              ) : (
                <div className="space-y-1">
                  {userChats.slice(0, 30).map(chat => {
                    const isSelected = activeChatId === chat.id && isChatOpen;
                    const isAgentChat = Boolean(chat.agentId || chat.agentName);
                    const matchedAgentName = chat.agentName || (chat.agentId ? agents.find(a => a.id === chat.agentId)?.name : undefined);
                    return (
                      <div
                        key={chat.id}
                        onClick={() => handleSelectChatFromDrawer(chat)}
                        className={`group relative flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-xs transition-all cursor-pointer ${
                          isSelected 
                            ? 'bg-[#2E2C29] text-[#ECE8E1] font-semibold border border-[#3E3C37]' 
                            : 'text-[#9E9A92] hover:text-[#ECE8E1] hover:bg-[#242320]'
                        }`}
                        title={matchedAgentName ? `${chat.title || 'Чат'} • Агент: ${matchedAgentName}` : (chat.title || 'Чат')}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-1">
                          {isAgentChat ? (
                            <Bot 
                              size={15} 
                              className={`shrink-0 ${isSelected ? 'text-[#CC785C]' : 'text-[#CC785C]/80 group-hover:text-[#CC785C]'}`} 
                            />
                          ) : (
                            <MessageSquare 
                              size={15} 
                              className={`shrink-0 ${isSelected ? 'text-[#CC785C]' : 'text-[#76736C] group-hover:text-[#CC785C]'}`} 
                            />
                          )}
                          <span className="truncate font-medium">{chat.title || 'Новий діалог'}</span>
                          {isAgentChat && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#2D221D] border border-[#CC785C]/40 text-[#E59275] text-[9.5px] font-semibold shrink-0">
                              Агент
                            </span>
                          )}
                        </div>

                        {/* Delete Chat Button (Visible on hover on desktop, always accessible on mobile) */}
                        <button
                          type="button"
                          onClick={(e) => handleDeleteChatFromDrawer(chat.id, e)}
                          className="p-1.5 rounded-lg text-[#76736C] hover:text-red-400 hover:bg-red-950/40 transition-colors opacity-80 sm:opacity-0 group-hover:opacity-100 shrink-0"
                          title="Видалити чат з бази даних"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom Bar: User Avatar, Simple Name, Live Balance & New Chat */}
            {(() => {
              const rawFirst = typeof tgUser?.first_name === 'string' ? tgUser.first_name.trim() : '';
              const rawLast = typeof tgUser?.last_name === 'string' ? tgUser.last_name.trim() : '';
              const displayName = rawFirst
                ? `${rawFirst}${rawLast ? ` ${rawLast}` : ''}`
                : 'Користувач';
              const formatUah = (val: number) => {
                if (!Number.isFinite(val) || val <= 0) return '₴0.00';
                if (val >= 0.01) return `₴${val.toFixed(2)}`;
                return `₴${val.toFixed(3)}`;
              };
              const formatUsd = (val: number) => {
                if (!Number.isFinite(val) || val <= 0) return '$0.00';
                if (val >= 10) return `$${val.toFixed(2)}`;
                return `$${val.toFixed(3)}`;
              };

              const balanceTooltip = !effectiveUserApiKey
                ? 'Вкажіть API ключ'
                : balanceError === 'Ліміт 429'
                  ? 'Забагато запитів (429) на scout-ai.pp.ua — зачекайте хвилину і натисніть, щоб оновити'
                  : apiBalance && apiBalance.remainingUah !== null && apiBalance.remainingUsd !== null
                    ? `Баланс: ${formatUah(apiBalance.remainingUah)} (${formatUsd(apiBalance.remainingUsd)}) • Натисніть, щоб оновити`
                    : apiBalance?.source === 'usage_only'
                      ? 'Ключ не передає залишок балансу. Увімкніть «Разрешить просмотр квоты пользователя» в налаштуваннях ключа на scout-ai.pp.ua або перевипустіть ключ.'
                      : 'Натисніть, щоб оновити баланс';

              return (
                <div className="pt-3.5 border-t border-[#2C2B27] flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!effectiveUserApiKey) {
                        setIsSettingsOpen(true);
                        setIsDrawerOpen(false);
                      } else {
                        balanceRateLimitUntilRef.current = 0;
                        lastBalanceFetchRef.current = 0;
                        refreshApiBalance(true);
                      }
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left group rounded-xl p-1 -ml-1 hover:bg-[#23221F] transition-colors"
                    title={balanceTooltip}
                  >
                    {tgUser?.photo_url ? (
                      <img 
                        src={tgUser.photo_url} 
                        alt={displayName} 
                        className="w-10 h-10 rounded-full object-cover border border-[#44413C] shrink-0" 
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-[#CC785C] text-white font-bold flex items-center justify-center text-sm shadow-sm shrink-0">
                        {displayName.charAt(0).toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold text-[#ECE8E1] truncate leading-tight">
                        {displayName}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] font-medium tabular-nums">
                        {!effectiveUserApiKey ? (
                          <span className="text-[#8A8780] truncate">Вкажіть API ключ</span>
                        ) : balanceError ? (
                          <span className="text-rose-400 truncate">{balanceError}</span>
                        ) : apiBalance && apiBalance.remainingUah !== null ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400 truncate">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                apiBalance.remainingUah > 0 ? 'bg-emerald-400' : 'bg-rose-400'
                              }`}
                            />
                            <span className={apiBalance.remainingUah > 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {formatUah(apiBalance.remainingUah)}
                            </span>
                            <RefreshCw
                              size={10}
                              className={`shrink-0 transition-opacity ${
                                isLoadingBalance
                                  ? 'animate-spin text-[#CC785C] opacity-100'
                                  : 'text-[#6E6B64] opacity-70 group-hover:opacity-100'
                              }`}
                            />
                          </span>
                        ) : apiBalance && apiBalance.source === 'usage_only' ? (
                          <span className="inline-flex items-center gap-1.5 text-[#A5A199] truncate">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                            <span>₴ —</span>
                            <RefreshCw
                              size={10}
                              className={`shrink-0 transition-opacity ${
                                isLoadingBalance
                                  ? 'animate-spin text-[#CC785C] opacity-100'
                                  : 'text-[#6E6B64] opacity-70 group-hover:opacity-100'
                              }`}
                            />
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#8A8780]">
                            <RefreshCw size={10} className={isLoadingBalance ? 'animate-spin' : ''} />
                            <span>Баланс...</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  {/* + New chat Pill in drawer */}
                  <button
                    onClick={() => { handleStartNewChat(); setIsDrawerOpen(false); }}
                    className="bg-[#FAF8F5] hover:bg-white text-black font-semibold text-xs px-3.5 py-2 rounded-full shadow-md flex items-center gap-1.5 transition-all shrink-0 whitespace-nowrap active:scale-95"
                  >
                    <Plus size={15} />
                    <span>New chat</span>
                  </button>
                </div>
              );
            })()}

          </div>
        </div>

      {/* Claude Chat Panel Overlay */}
      <ChatPanel
        isOpen={isChatOpen}
        onClose={() => {
          setIsChatOpen(false);
          refreshApiBalance(true);
        }}
        apiKey={getEffectivePrimaryApiKey(apiKey)}
        selectedModel={activeChatModelId}
        onChangeModel={setActiveChatModelId}
        apiModels={enrichedChatModels}
        currentUser={tgUser}
        unreadCouponsCount={unreadCouponsCount}
        onOpenCoupons={() => setIsCouponModalOpen(true)}
        activeChatId={activeChatId}
        activeAgent={activeAgent ? (visibleAgents.find(a => a.id === activeAgent.id) || (isAdmin ? activeAgent : null)) : null}
        agents={visibleAgents}
        onSelectAgent={setActiveAgent}
        onBalanceChange={() => refreshApiBalance(true)}
      />

      {/* Settings Modal */}
      <SettingsModal 
        isOpen={isSettingsOpen} 
        onClose={() => setIsSettingsOpen(false)}
        currentApiKey={apiKey}
        onSave={handleSaveApiKey}
      />

      {/* Topup Request Modal */}
      <TopupModal
        isOpen={isTopupModalOpen}
        onClose={() => setIsTopupModalOpen(false)}
        currentUser={tgUser}
        userRequests={allUserTopups}
      />

      {/* Coupon Digital Card Modal */}
      <CouponCardModal
        isOpen={isCouponModalOpen}
        onClose={() => {
          setIsCouponModalOpen(false);
          refreshApiBalance(true);
        }}
        coupons={userCoupons}
        onStartChat={handleStartNewChat}
      />

      {/* Admin Panel */}
      {isAdminOpen && (
        <AdminPanel 
          onClose={() => {
            setIsAdminOpen(false);
            loadData();
          }} 
          apiModels={apiModels}
          onApiModelsUpdated={setApiModels}
          currentUser={tgUser}
        />
      )}

      {/* New User Onboarding Limit Modal */}
      {isNewUserLimitReached && !isUserBlocked && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-fadeIn">
          <div className="bg-[#242320] text-[#ECE8E1] p-6 sm:p-8 rounded-3xl w-full max-w-md shadow-2xl border border-[#3E3934] text-center space-y-5">
            <div className="w-16 h-16 rounded-3xl bg-[#34261E] text-[#CC785C] border border-[#5A3A2B] flex items-center justify-center mx-auto shadow-md">
              <Clock size={30} />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xl font-bold text-[#FAF8F5] tracking-tight">
                Доступ тимчасово обмежено
              </h3>
              <p className="text-xs text-[#8E8B83]">
                Поетапний запуск для нових користувачів
              </p>
            </div>

            <div className="p-4 bg-[#1B1A17] border border-[#33312D] rounded-2xl text-sm text-[#DDD8CE] leading-relaxed whitespace-pre-line text-left">
              {newUserLimitMessage || DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText}
            </div>

            {slotsOpenNotice && (
              <div className="px-3.5 py-2.5 rounded-2xl bg-emerald-950/40 border border-emerald-800/50 text-xs text-emerald-300 font-medium">
                З&apos;явилися вільні місця — натисніть кнопку нижче, щоб увійти.
              </div>
            )}

            {accessRetryHint && !slotsOpenNotice && (
              <div className="px-3.5 py-2 rounded-xl bg-[#2B2520] border border-[#443830] text-xs text-amber-300">
                {accessRetryHint}
              </div>
            )}

            <div className="pt-1 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleRetryNewUserAccess}
                disabled={isCheckingAccess}
                className="w-full py-3 bg-[#CC785C] hover:bg-[#D97757] text-white rounded-2xl text-xs sm:text-sm font-semibold transition-all shadow-md active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <RefreshCw size={15} className={isCheckingAccess ? 'animate-spin' : ''} />
                <span>
                  {isCheckingAccess
                    ? 'Перевірка доступу...'
                    : slotsOpenNotice
                      ? 'Увійти зараз'
                      : 'Перевірити доступ знову'}
                </span>
              </button>

              <a
                href="https://t.me/slidj71"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 bg-[#1B1A17] hover:bg-[#2B2A27] text-[#8E8B83] hover:text-[#ECE8E1] rounded-2xl text-xs font-medium border border-[#363430] transition-colors flex items-center justify-center"
              >
                Зв&apos;язатися з адміністратором
              </a>
            </div>

            <p className="text-[11px] text-[#76736C] leading-relaxed">
              На користувачів, які вже користувалися сервісом раніше, це обмеження не впливає.
            </p>
          </div>
        </div>
      )}

      {/* Blocked User Polite Notice Modal */}
      {isUserBlocked && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-fadeIn">
          <div className="bg-[#242320] text-[#ECE8E1] p-6 sm:p-8 rounded-3xl w-full max-w-md shadow-2xl border border-[#443830] text-center space-y-4">
            <div className="w-16 h-16 rounded-3xl bg-[#3D2820] text-[#CC785C] border border-[#5A382A] flex items-center justify-center mx-auto shadow-md">
              <Shield size={32} />
            </div>

            <div className="space-y-2">
              <h3 className="text-xl font-bold text-[#FAF8F5] tracking-tight">
                Доступ до сервісу обмежено
              </h3>
              <p className="text-xs sm:text-sm text-[#A09D95] leading-relaxed">
                Шановний користувачу! Наразі дія вашого облікового запису тимчасово призупинена відповідно до правил використання або за рішенням адміністрації.
              </p>
            </div>

            {blockedReason && (
              <div className="p-3 bg-[#1B1A17] border border-[#33312D] rounded-2xl text-xs text-[#8E8B83]">
                <span className="font-semibold text-[#CC785C]">Причина:</span> {blockedReason}
              </div>
            )}

            <div className="pt-2 flex flex-col gap-2">
              <a 
                href="https://t.me/slidj71" 
                target="_blank" 
                rel="noopener noreferrer"
                className="w-full py-3 bg-[#CC785C] hover:bg-[#D97757] text-white rounded-2xl text-xs sm:text-sm font-semibold transition-all shadow-md active:scale-95 flex items-center justify-center gap-2"
              >
                <span>Зв'язатися з адміністратором</span>
              </a>
              <button
                onClick={() => window.location.reload()}
                className="w-full py-2.5 bg-[#1B1A17] hover:bg-[#2B2A27] text-[#8E8B83] hover:text-[#ECE8E1] rounded-2xl text-xs font-medium border border-[#363430] transition-colors"
              >
                Оновити статус
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
