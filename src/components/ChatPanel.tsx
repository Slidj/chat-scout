import React, { useState, useRef, useEffect } from 'react';
import { 
  ArrowUp, Sparkles, X, ChevronDown, Plus, Mic, MicOff, ArrowLeft, ArrowDown,
  Camera, Image as ImageIcon, FileText, Brain, Globe, Paperclip, Clock,
  Square, History, Trash2, MessageSquare, Mail, Bot, Film, Loader2, AlertCircle
} from 'lucide-react';
import {
  Message,
  streamChatResponse,
  generateMediaImage,
  generateMediaVideo,
  inferModelMediaType,
  ChannelGroup
} from '../lib/api';
import { Agent, ChatAttachment, ModelMediaType, ReasoningEffort, ReasoningSupportOverride } from '../types';
import { ChatMessage } from './ChatMessage';
import { ChatModelSelectorSheet } from './ChatModelSelectorSheet';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ReasoningModal } from './ReasoningModal';
import {
  detectModelReasoningProfile,
  normalizeEffortForProfile,
  REASONING_EFFORT_META
} from '../lib/reasoning';
import { processUploadedFile, formatFileSize } from '../lib/attachments';
import { resolveColorToHex } from '../lib/utils';
import { cleanupExpiredMediaCache } from '../lib/mediaCache';
import { hydrateMessagesAttachments } from '../lib/localChatStore';
import { 
  logQueryEvent, getOrInitClientId, 
  saveChatSession, subscribeUserChats, deleteChatSession, clearUserChats, 
  cleanupExpiredChats, ChatSession, CHAT_RETENTION_DAYS 
} from '../lib/db';

export interface ChatModelOption {
  id: string;
  name: string;
  tier?: string;
  modelType?: ModelMediaType;
  supportedEndpoints?: string[];
  supportedParameters?: string[];
  channelGroup?: ChannelGroup;
  channelGroups?: ChannelGroup[];
  shortPriceInfo?: string;
  priceInfo?: string;
  description?: string;
  reasoningSupport?: ReasoningSupportOverride;
  providerName?: string;
  providerColor?: string;
  providerLogoUrl?: string;
  isHidden?: boolean;
}

interface ChatPanelProps {
  apiKey: string;
  selectedModel: string | null;
  onChangeModel: (modelId: string) => void;
  apiModels: ChatModelOption[];
  onClose: () => void;
  isOpen: boolean;
  currentUser?: any;
  unreadCouponsCount?: number;
  onOpenCoupons?: () => void;
  activeChatId?: string | null;
  activeAgent?: Agent | null;
  agents?: Agent[];
  onSelectAgent?: (agent: Agent | null) => void;
  onBalanceChange?: () => void;
}

export function ChatPanel({ 
  apiKey, 
  selectedModel, 
  onChangeModel, 
  apiModels, 
  onClose, 
  isOpen, 
  currentUser,
  unreadCouponsCount = 0,
  onOpenCoupons,
  activeChatId,
  activeAgent = null,
  agents = [],
  onSelectAgent,
  onBalanceChange
}: ChatPanelProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [toolStatus, setToolStatus] = useState<string | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isAddSheetOpen, setIsAddSheetOpen] = useState(false);
  const [shouldRenderAddSheet, setShouldRenderAddSheet] = useState(false);
  const [isAddSheetVisible, setIsAddSheetVisible] = useState(false);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [isProcessingAttachment, setIsProcessingAttachment] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  
  // Chat Session & Persistence state (Real-time Firestore + 3-day auto-expiry retention)
  const currentUid = currentUser?.id ? String(currentUser.id) : getOrInitClientId();
  const [currentChatId, setCurrentChatId] = useState<string>(() => 'chat_' + Date.now());
  const [savedChats, setSavedChats] = useState<ChatSession[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [currentTitle, setCurrentTitle] = useState<string>('Новий чат');
  const chatCreatedAtRef = useRef<number>(Date.now());

  // Track unread/unviewed history badge count
  const [lastViewedCount, setLastViewedCount] = useState<number>(() => {
    const saved = localStorage.getItem('last_viewed_chat_count');
    return saved ? parseInt(saved, 10) : 0;
  });

  // Auto-scroll control state (allows user to tap/scroll to pause auto-following)
  const isAutoScrollPausedRef = useRef<boolean>(false);
  const [isAutoScrollPaused, setIsAutoScrollPaused] = useState<boolean>(false);

  const pauseAutoScroll = () => {
    if (!isAutoScrollPausedRef.current) {
      isAutoScrollPausedRef.current = true;
      setIsAutoScrollPaused(true);
    }
  };

  const resumeAutoScroll = () => {
    isAutoScrollPausedRef.current = false;
    setIsAutoScrollPaused(false);
    scrollToBottom(true);
  };

  const handleOpenHistory = () => {
    setIsHistoryOpen(true);
    setLastViewedCount(savedChats.length);
    localStorage.setItem('last_viewed_chat_count', String(savedChats.length));
  };

  // Streaming & Generation state
  const [typingMessageId, setTypingMessageId] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // High-performance Fluid Token Stream Refs (Liquid Text Pacing)
  const streamTargetRef = useRef<string>('');
  const streamDisplayedRef = useRef<string>('');
  const streamFrameIdRef = useRef<number | null>(null);
  const lastStreamPaintRef = useRef<number>(0);
  const isStreamingActiveRef = useRef<boolean>(false);

  // Toggles for "Add to chat" sheet & Reasoning effort preference
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(() => {
    try {
      const saved = localStorage.getItem('chat_reasoning_effort');
      if (saved === 'low' || saved === 'medium' || saved === 'high' || saved === 'max' || saved === 'auto') {
        return saved;
      }
    } catch {}
    return 'auto';
  });
  const [isReasoningModalOpen, setIsReasoningModalOpen] = useState(false);

  const handleChangeReasoningEffort = (nextEffort: ReasoningEffort) => {
    setReasoningEffort(nextEffort);
    try {
      localStorage.setItem('chat_reasoning_effort', nextEffort);
    } catch {}
  };

  // Composer focus & voice dictation state
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);

  const mainScrollRef = useRef<HTMLElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const photosInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<any>(null);
  const micNoticeTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (isAddSheetOpen) {
      setShouldRenderAddSheet(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setIsAddSheetVisible(true);
        });
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setIsAddSheetVisible(false);
      const timer = window.setTimeout(() => {
        setShouldRenderAddSheet(false);
      }, 280);
      return () => window.clearTimeout(timer);
    }
  }, [isAddSheetOpen]);

  useEffect(() => {
    if (!isAddSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsAddSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAddSheetOpen]);

  const activeModelObj = apiModels.find(m => m.id === selectedModel);

  // Subscribe to user's saved chats & auto-clean expired chats + temp local media in the background
  useEffect(() => {
    // 1. Silent background pruning of chats and cached media older than 3 days
    cleanupExpiredChats().catch(console.error);
    cleanupExpiredMediaCache().catch(console.error);

    // 2. Real-time subscription to user's chats
    const unsubscribe = subscribeUserChats(currentUid, (chats) => {
      setSavedChats(chats);
    });

    return () => unsubscribe();
  }, [currentUid]);

  const lastHandledActiveChatIdRef = useRef<string | null | undefined>(undefined);
  const lastHandledAgentIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isOpen) return;
    if (activeChatId === null && (lastHandledActiveChatIdRef.current !== null || lastHandledAgentIdRef.current !== (activeAgent?.id || null))) {
      lastHandledActiveChatIdRef.current = null;
      lastHandledAgentIdRef.current = activeAgent?.id || null;
      handleNewChat();
    } else if (activeChatId && activeChatId !== lastHandledActiveChatIdRef.current) {
      const targetChat = savedChats.find(c => c.id === activeChatId);
      if (targetChat) {
        lastHandledActiveChatIdRef.current = activeChatId;
        handleSelectChat(targetChat);
      }
    }
  }, [activeChatId, activeAgent?.id, savedChats, isOpen]);

  const effectiveModel = activeAgent?.modelId || selectedModel || '';
  const effectiveModelObj = apiModels.find(m => m.id === effectiveModel) || activeModelObj;
  const effectiveChannelGroup = effectiveModelObj?.channelGroups || effectiveModelObj?.channelGroup;
  const effectiveModelType = inferModelMediaType(
    effectiveModel,
    effectiveModelObj?.modelType,
    effectiveModelObj?.supportedEndpoints
  );
  const reasoningProfile = detectModelReasoningProfile({
    modelId: effectiveModel,
    modelName: effectiveModelObj?.name,
    modelDescription: effectiveModelObj?.description,
    modelType: effectiveModelType,
    supportedEndpoints: effectiveModelObj?.supportedEndpoints,
    supportedParameters: effectiveModelObj?.supportedParameters,
    reasoningSupport: effectiveModelObj?.reasoningSupport
  });
  const effectiveReasoningEffort = normalizeEffortForProfile(reasoningProfile, reasoningEffort);

  const persistChat = (msgs: Message[], customTitle?: string) => {
    if (msgs.length === 0) return;
    const title = customTitle || (currentTitle !== 'Новий чат' ? currentTitle : (msgs[0]?.text?.slice(0, 45) || 'Діалог'));
    if (currentTitle === 'Новий чат') {
      setCurrentTitle(title);
    }
    saveChatSession({
      id: currentChatId,
      userId: currentUid,
      title,
      modelId: effectiveModel,
      agentId: activeAgent?.id,
      agentName: activeAgent?.name,
      messages: msgs,
      createdAt: chatCreatedAtRef.current,
      updatedAt: Date.now(),
    }).catch(console.error);
  };

  const formatChatDate = (timestamp: number | string) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    if (isNaN(date.getTime())) return '';
    const now = new Date();
    const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
    
    const timeStr = date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    if (diffDays === 0 && date.getDate() === now.getDate()) {
      return `Сьогодні, ${timeStr}`;
    }
    if (diffDays === 1 || (diffDays === 0 && date.getDate() !== now.getDate())) {
      return `Вчора, ${timeStr}`;
    }
    return date.toLocaleDateString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  };

  const handleScroll = () => {
    if (!mainScrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = mainScrollRef.current;
    const distanceToBottom = scrollHeight - scrollTop - clientHeight;
    setShowScrollBottom(distanceToBottom > 120);

    // If streaming/loading and user scrolled up away from bottom, pause auto-scrolling
    if ((isLoading || typingMessageId) && distanceToBottom > 60) {
      pauseAutoScroll();
    }

    // If user manually scrolled all the way to bottom, resume auto-scrolling
    if (distanceToBottom < 30 && isAutoScrollPausedRef.current) {
      isAutoScrollPausedRef.current = false;
      setIsAutoScrollPaused(false);
    }
  };

  useEffect(() => {
    if (isOpen && !isAutoScrollPausedRef.current && !typingMessageId) {
      scrollToBottom(false);
    }
  }, [messages.length, isOpen]);

  // Clean up any running stream, animation frame, and speech recognition on unmount or close
  useEffect(() => {
    if (!isOpen && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
      setIsListening(false);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (streamFrameIdRef.current) {
        cancelAnimationFrame(streamFrameIdRef.current);
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      if (micNoticeTimeoutRef.current) {
        window.clearTimeout(micNoticeTimeoutRef.current);
      }
    };
  }, []);

  /**
   * Fluid Token Stream Loop (60 FPS Pacing)
   * Eliminates all network packet jumps, stuttering, and layout flashing
   */
  const stopFluidLoop = () => {
    if (streamFrameIdRef.current) {
      cancelAnimationFrame(streamFrameIdRef.current);
      streamFrameIdRef.current = null;
    }
  };

  const startFluidLoop = (targetMessageId: string) => {
    if (streamFrameIdRef.current) return;

    const tick = (now: number) => {
      // Pace DOM updates at ~20 FPS (~48ms) to keep Android WebView compositor & layout memory light
      if (now - lastStreamPaintRef.current < 48) {
        streamFrameIdRef.current = requestAnimationFrame(tick);
        return;
      }
      lastStreamPaintRef.current = now;

      const target = streamTargetRef.current;
      const current = streamDisplayedRef.current;

      if (current.length < target.length) {
        const diff = target.length - current.length;

        let step = 3;
        if (diff > 240) {
          step = Math.min(Math.ceil(diff / 4), 48);
        } else if (diff > 100) {
          step = Math.min(Math.ceil(diff / 5), 24);
        } else if (diff > 35) {
          step = Math.min(Math.ceil(diff / 6), 12);
        } else if (diff > 10) {
          step = 5;
        } else {
          step = Math.min(diff, 4);
        }

        const nextLen = Math.min(current.length + step, target.length);
        const nextText = target.slice(0, nextLen);
        streamDisplayedRef.current = nextText;

        setMessages(prev =>
          prev.map(m => m.id === targetMessageId ? { ...m, text: nextText } : m)
        );

        // Direct scrollTop update (zero smooth-scroll animation queue buildup)
        if (!isAutoScrollPausedRef.current && mainScrollRef.current) {
          const { scrollTop, scrollHeight, clientHeight } = mainScrollRef.current;
          const distanceToBottom = scrollHeight - scrollTop - clientHeight;
          if (distanceToBottom < 140) {
            mainScrollRef.current.scrollTop = scrollHeight;
          }
        }

        streamFrameIdRef.current = requestAnimationFrame(tick);
      } else if (!isStreamingActiveRef.current) {
        // Stream completed and queue fully emptied
        stopFluidLoop();
        setTypingMessageId(null);
      } else {
        // Waiting for next chunk from network
        streamFrameIdRef.current = requestAnimationFrame(tick);
      }
    };

    streamFrameIdRef.current = requestAnimationFrame(tick);
  };

  /**
   * Fast-forwards the fluid animation to show all received text immediately on tap
   */
  const handleFastForward = (messageId: string) => {
    if (typingMessageId === messageId) {
      const target = streamTargetRef.current;
      if (target) {
        streamDisplayedRef.current = target;
        setMessages(prev => prev.map(m => m.id === messageId ? { ...m, text: target } : m));
      }
      if (!isStreamingActiveRef.current) {
        stopFluidLoop();
        setTypingMessageId(null);
      }
    }
  };

  /**
   * Stops ongoing generation immediately
   */
  const handleStopGenerating = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    isStreamingActiveRef.current = false;
    stopFluidLoop();
    setIsLoading(false);
    
    // Save whatever text was generated so far
    if (typingMessageId && streamDisplayedRef.current) {
      setMessages(prev => {
        const updated = prev.map(m => m.id === typingMessageId ? { ...m, text: streamDisplayedRef.current } : m);
        persistChat(updated);
        return updated;
      });
      if (onBalanceChange) {
        setTimeout(onBalanceChange, 700);
      }
    }
    setTypingMessageId(null);
  };

  const handleSendMessage = async () => {
    const trimmedText = inputValue.trim();
    if ((!trimmedText && pendingAttachments.length === 0) || isProcessingAttachment || !apiKey || !effectiveModel || isLoading) return;

    // Abort any previous request & stop fluid loop
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    stopFluidLoop();

    const attachmentsToSend = [...pendingAttachments];
    const userText = trimmedText;
    const newUserMessage: Message = {
      id: Date.now().toString(),
      role: 'user',
      text: userText,
      ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
    };

    const newHistory = [...messages, newUserMessage];
    setMessages(newHistory);
    setInputValue('');
    setPendingAttachments([]);
    setIsComposerFocused(false);
    setIsDropdownOpen(false);
    if (recognitionRef.current && isListening) {
      try {
        recognitionRef.current.stop();
      } catch {}
      setIsListening(false);
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.blur();
    }

    // Persist immediately with initial prompt
    const defaultAttachmentTitle = attachmentsToSend[0]?.name
      ? `Файл: ${attachmentsToSend[0].name.slice(0, 35)}`
      : 'Діалог';
    const chatTitle = currentTitle === 'Новий чат'
      ? (userText.slice(0, 45) || defaultAttachmentTitle)
      : currentTitle;
    persistChat(newHistory, chatTitle);

    const newModelId = (Date.now() + 1).toString();
    const placeholderModelMessage: Message = {
      id: newModelId,
      role: 'model',
      text: '',
    };

    // Immediately show placeholder with Claude "Міркує..." indicator
    setMessages(prev => [...prev, placeholderModelMessage]);
    setIsLoading(true);
    setTypingMessageId(newModelId);

    // Reset fluid stream buffers & auto-scroll state
    streamTargetRef.current = '';
    streamDisplayedRef.current = '';
    lastStreamPaintRef.current = 0;
    isStreamingActiveRef.current = true;
    isAutoScrollPausedRef.current = false;
    setIsAutoScrollPaused(false);
    scrollToBottom(false);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const startTime = Date.now();
    let latestSearchQueries: string[] = [];
    let latestReadUrls: string[] = [];
    let latestWikiQueries: string[] = [];
    let latestCalculations: string[] = [];
    let latestYoutubeUrls: string[] = [];
    setToolStatus(null);

    const promptForMedia = [
      userText,
      ...attachmentsToSend
        .map((a) => (a.extractedText ? `[${a.name}]: ${a.extractedText.slice(0, 1500)}` : ''))
        .filter(Boolean),
    ]
      .filter(Boolean)
      .join('\n\n') || 'Згенеруй за прикріпленими даними';

    try {
      let finalAssistantMessage: Message;

      if (effectiveModelType === 'image' || effectiveModelType === 'video') {
        const mediaResult = effectiveModelType === 'video'
          ? await generateMediaVideo(apiKey, effectiveModel, promptForMedia, abortController.signal, {
              systemPrompt: activeAgent?.systemPrompt,
              onStatusChange: (status) => setToolStatus(status),
              channelGroup: effectiveChannelGroup
            })
          : await generateMediaImage(apiKey, effectiveModel, promptForMedia, abortController.signal, {
              systemPrompt: activeAgent?.systemPrompt,
              onStatusChange: (status) => setToolStatus(status),
              channelGroup: effectiveChannelGroup
            });

        isStreamingActiveRef.current = false;
        setToolStatus(null);
        setTypingMessageId(null);

        finalAssistantMessage = {
          id: newModelId,
          role: 'model',
          text: mediaResult.text || '',
          ...(mediaResult.mediaItems.length > 0 ? { mediaItems: mediaResult.mediaItems } : {})
        };
        setMessages(prev => prev.map(m => m.id === newModelId ? finalAssistantMessage : m));
      } else {
        // Real-time token streaming with smooth fluid animation + Custom Agent System Prompt & Tool Calling
        await streamChatResponse(
          apiKey,
          effectiveModel,
          userText,
          newHistory.slice(0, -1),
          (_chunk, accumulated) => {
            streamTargetRef.current = accumulated;
            startFluidLoop(newModelId);
          },
          abortController.signal,
          activeAgent
            ? {
                systemPrompt: activeAgent.systemPrompt,
                webSearchEnabled: activeAgent.webSearchEnabled,
                webReaderEnabled: !!activeAgent.webReaderEnabled,
                wikipediaEnabled: !!activeAgent.wikipediaEnabled,
                calculatorEnabled: !!activeAgent.calculatorEnabled,
                youtubeReaderEnabled: !!activeAgent.youtubeReaderEnabled,
                searchUrl: activeAgent.searchUrl,
                channelGroup: effectiveChannelGroup,
                reasoningEffort: effectiveReasoningEffort,
                reasoningProfile,
                supportedParameters: effectiveModelObj?.supportedParameters,
                ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
                onStatusChange: (status) => setToolStatus(status),
                onSearchQueries: (queries) => {
                  latestSearchQueries = queries;
                  setMessages(prev => prev.map(m => m.id === newModelId ? { ...m, searchQueries: queries } : m));
                },
                onReadUrls: (urls) => {
                  latestReadUrls = urls;
                  setMessages(prev => prev.map(m => m.id === newModelId ? { ...m, readUrls: urls } : m));
                },
                onWikipediaQueries: (queries) => {
                  latestWikiQueries = queries;
                  setMessages(prev => prev.map(m => m.id === newModelId ? { ...m, wikipediaQueries: queries } : m));
                },
                onCalculations: (items) => {
                  latestCalculations = items;
                  setMessages(prev => prev.map(m => m.id === newModelId ? { ...m, calculations: items } : m));
                },
                onYoutubeUrls: (urls) => {
                  latestYoutubeUrls = urls;
                  setMessages(prev => prev.map(m => m.id === newModelId ? { ...m, youtubeUrls: urls } : m));
                }
              }
            : {
                ...(effectiveChannelGroup ? { channelGroup: effectiveChannelGroup } : {}),
                ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
                reasoningEffort: effectiveReasoningEffort,
                reasoningProfile,
                supportedParameters: effectiveModelObj?.supportedParameters,
                onStatusChange: (status) => setToolStatus(status),
              }
        );

        isStreamingActiveRef.current = false;
        setToolStatus(null);

        finalAssistantMessage = {
          id: newModelId,
          role: 'model',
          text: streamTargetRef.current,
          ...(latestSearchQueries.length > 0 ? { searchQueries: latestSearchQueries } : {}),
          ...(latestReadUrls.length > 0 ? { readUrls: latestReadUrls } : {}),
          ...(latestWikiQueries.length > 0 ? { wikipediaQueries: latestWikiQueries } : {}),
          ...(latestCalculations.length > 0 ? { calculations: latestCalculations } : {}),
          ...(latestYoutubeUrls.length > 0 ? { youtubeUrls: latestYoutubeUrls } : {})
        };
      }

      // Persist completed chat response to Firestore
      const finalHistory = [...newHistory, finalAssistantMessage];
      persistChat(finalHistory, chatTitle);

      const durationMs = Date.now() - startTime;
      const snippetSource = userText || attachmentsToSend.map((a) => `[${a.name}]`).join(', ');
      logQueryEvent({
        userId: currentUser?.id ? String(currentUser.id) : getOrInitClientId(),
        userName: currentUser?.first_name || (currentUser?.username ? `@${currentUser.username}` : 'Web User'),
        modelId: activeAgent ? `${activeAgent.name} (${effectiveModel})` : effectiveModel,
        promptSnippet: snippetSource.slice(0, 100),
        durationMs,
        status: 'success'
      });
      if (onBalanceChange) {
        setTimeout(onBalanceChange, 700);
      }
    } catch (error: any) {
      isStreamingActiveRef.current = false;
      setToolStatus(null);
      if (error.name === 'AbortError') {
        // Generation cancelled by user, keep whatever text was generated
        return;
      }
      console.error(error);
      const durationMs = Date.now() - startTime;
      const snippetSource = userText || attachmentsToSend.map((a) => `[${a.name}]`).join(', ');
      
      logQueryEvent({
        userId: currentUser?.id ? String(currentUser.id) : getOrInitClientId(),
        userName: currentUser?.first_name || (currentUser?.username ? `@${currentUser.username}` : 'Web User'),
        modelId: activeAgent ? `${activeAgent.name} (${effectiveModel})` : effectiveModel,
        promptSnippet: snippetSource.slice(0, 100),
        durationMs,
        status: 'error',
        errorMessage: error.message
      });

      stopFluidLoop();
      setTypingMessageId(null);
      const errorContent = `Помилка: ${error.message || 'Щось пішло не так при зверненні до API. Перевірте з\'єднання.'}`;
      setMessages(prev =>
        prev.map(m => m.id === newModelId
          ? { 
              ...m, 
              text: m.text 
                ? `${m.text}\n\n*(Зв'язок перервано: ${error.message || 'помилка'}*` 
                : errorContent
            }
          : m
        )
      );

      persistChat([...newHistory, { id: newModelId, role: 'model', text: errorContent }], chatTitle);
    } finally {
      setIsLoading(false);
      setToolStatus(null);
      abortControllerRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleRetry = async () => {
    if (messages.length === 0 || isLoading) return;
    
    // Find last user message
    const lastUserMessage = [...messages].reverse().find(m => m.role === 'user');
    if (!lastUserMessage || !apiKey || !effectiveModel) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    stopFluidLoop();

    const modelId = Date.now().toString();
    const historyWithoutLast = messages[messages.length - 1].role === 'model'
      ? messages.slice(0, -1)
      : messages;

    setMessages([...historyWithoutLast, { id: modelId, role: 'model', text: '' }]);
    setIsLoading(true);
    setTypingMessageId(modelId);

    // Reset fluid stream buffers & auto-scroll state
    streamTargetRef.current = '';
    streamDisplayedRef.current = '';
    lastStreamPaintRef.current = 0;
    isStreamingActiveRef.current = true;
    isAutoScrollPausedRef.current = false;
    setIsAutoScrollPaused(false);
    scrollToBottom(false);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const startTime = Date.now();
    let latestSearchQueries: string[] = [];
    let latestReadUrls: string[] = [];
    let latestWikiQueries: string[] = [];
    let latestCalculations: string[] = [];
    let latestYoutubeUrls: string[] = [];
    setToolStatus(null);

    try {
      let finalAssistantMessage: Message;

      if (effectiveModelType === 'image' || effectiveModelType === 'video') {
        const mediaResult = effectiveModelType === 'video'
          ? await generateMediaVideo(apiKey, effectiveModel, lastUserMessage.text, abortController.signal, {
              systemPrompt: activeAgent?.systemPrompt,
              onStatusChange: (status) => setToolStatus(status),
              channelGroup: effectiveChannelGroup
            })
          : await generateMediaImage(apiKey, effectiveModel, lastUserMessage.text, abortController.signal, {
              systemPrompt: activeAgent?.systemPrompt,
              onStatusChange: (status) => setToolStatus(status),
              channelGroup: effectiveChannelGroup
            });

        isStreamingActiveRef.current = false;
        setToolStatus(null);
        setTypingMessageId(null);

        finalAssistantMessage = {
          id: modelId,
          role: 'model',
          text: mediaResult.text || '',
          ...(mediaResult.mediaItems.length > 0 ? { mediaItems: mediaResult.mediaItems } : {})
        };
        setMessages(prev => prev.map(m => m.id === modelId ? finalAssistantMessage : m));
      } else {
        await streamChatResponse(
          apiKey,
          effectiveModel,
          lastUserMessage.text,
          historyWithoutLast.slice(0, -1),
          (_chunk, accumulated) => {
            streamTargetRef.current = accumulated;
            startFluidLoop(modelId);
          },
          abortController.signal,
          activeAgent
            ? {
                systemPrompt: activeAgent.systemPrompt,
                webSearchEnabled: activeAgent.webSearchEnabled,
                webReaderEnabled: !!activeAgent.webReaderEnabled,
                wikipediaEnabled: !!activeAgent.wikipediaEnabled,
                calculatorEnabled: !!activeAgent.calculatorEnabled,
                youtubeReaderEnabled: !!activeAgent.youtubeReaderEnabled,
                searchUrl: activeAgent.searchUrl,
                channelGroup: effectiveChannelGroup,
                reasoningEffort: effectiveReasoningEffort,
                reasoningProfile,
                supportedParameters: effectiveModelObj?.supportedParameters,
                ...(lastUserMessage.attachments?.length ? { attachments: lastUserMessage.attachments } : {}),
                onStatusChange: (status) => setToolStatus(status),
                onSearchQueries: (queries) => {
                  latestSearchQueries = queries;
                  setMessages(prev => prev.map(m => m.id === modelId ? { ...m, searchQueries: queries } : m));
                },
                onReadUrls: (urls) => {
                  latestReadUrls = urls;
                  setMessages(prev => prev.map(m => m.id === modelId ? { ...m, readUrls: urls } : m));
                },
                onWikipediaQueries: (queries) => {
                  latestWikiQueries = queries;
                  setMessages(prev => prev.map(m => m.id === modelId ? { ...m, wikipediaQueries: queries } : m));
                },
                onCalculations: (items) => {
                  latestCalculations = items;
                  setMessages(prev => prev.map(m => m.id === modelId ? { ...m, calculations: items } : m));
                },
                onYoutubeUrls: (urls) => {
                  latestYoutubeUrls = urls;
                  setMessages(prev => prev.map(m => m.id === modelId ? { ...m, youtubeUrls: urls } : m));
                }
              }
            : {
                ...(effectiveChannelGroup ? { channelGroup: effectiveChannelGroup } : {}),
                ...(lastUserMessage.attachments?.length ? { attachments: lastUserMessage.attachments } : {}),
                reasoningEffort: effectiveReasoningEffort,
                reasoningProfile,
                supportedParameters: effectiveModelObj?.supportedParameters,
                onStatusChange: (status) => setToolStatus(status),
              }
        );

        isStreamingActiveRef.current = false;
        setToolStatus(null);

        finalAssistantMessage = {
          id: modelId,
          role: 'model',
          text: streamTargetRef.current,
          ...(latestSearchQueries.length > 0 ? { searchQueries: latestSearchQueries } : {}),
          ...(latestReadUrls.length > 0 ? { readUrls: latestReadUrls } : {}),
          ...(latestWikiQueries.length > 0 ? { wikipediaQueries: latestWikiQueries } : {}),
          ...(latestCalculations.length > 0 ? { calculations: latestCalculations } : {}),
          ...(latestYoutubeUrls.length > 0 ? { youtubeUrls: latestYoutubeUrls } : {})
        };
      }

      persistChat([...historyWithoutLast, finalAssistantMessage]);

      const durationMs = Date.now() - startTime;
      logQueryEvent({
        userId: currentUser?.id ? String(currentUser.id) : getOrInitClientId(),
        userName: currentUser?.first_name || (currentUser?.username ? `@${currentUser.username}` : 'Web User'),
        modelId: activeAgent ? `${activeAgent.name} (${effectiveModel})` : effectiveModel,
        promptSnippet: lastUserMessage.text.slice(0, 100),
        durationMs,
        status: 'success'
      });
      if (onBalanceChange) {
        setTimeout(onBalanceChange, 700);
      }
    } catch (error: any) {
      isStreamingActiveRef.current = false;
      setToolStatus(null);
      if (error.name === 'AbortError') return;
      stopFluidLoop();
      setTypingMessageId(null);
      const retryErrorText = `Помилка: ${error.message || 'Не вдалося повторити відповідь'}`;
      setMessages(prev =>
        prev.map(m => m.id === modelId
          ? { 
              ...m, 
              text: m.text 
                ? `${m.text}\n\n*(Зв'язок перервано: ${error.message || 'помилка'}*` 
                : retryErrorText
            }
          : m
        )
      );
      persistChat([...historyWithoutLast, { id: modelId, role: 'model', text: retryErrorText }]);
    } finally {
      setIsLoading(false);
      setToolStatus(null);
      abortControllerRef.current = null;
    }
  };

  const handleNewChat = () => {
    handleStopGenerating();
    const newId = 'chat_' + Date.now();
    setCurrentChatId(newId);
    chatCreatedAtRef.current = Date.now();
    setCurrentTitle('Новий чат');
    setMessages([]);
    setPendingAttachments([]);
    setToolStatus(null);
    setIsHistoryOpen(false);
  };

  const handleSelectChat = (chat: ChatSession) => {
    handleStopGenerating();
    const initialMsgs = chat.messages || [];
    setCurrentChatId(chat.id);
    setMessages(initialMsgs);
    setPendingAttachments([]);
    setCurrentTitle(chat.title || 'Чат');
    setToolStatus(null);
    chatCreatedAtRef.current = typeof chat.createdAt === 'number' 
      ? chat.createdAt 
      : (new Date(chat.createdAt).getTime() || Date.now());
    if (onSelectAgent) {
      if (chat.agentId) {
        const matchedAgent = agents.find(a => a.id === chat.agentId) || null;
        onSelectAgent(matchedAgent);
      } else {
        onSelectAgent(null);
      }
    }
    if (chat.modelId && chat.modelId !== selectedModel) {
      onChangeModel(chat.modelId);
    }
    setIsHistoryOpen(false);

    // Restore full image dataUrls from local IndexedDB cache for follow-up AI context
    if (initialMsgs.some((m: any) => Array.isArray(m?.attachments) && m.attachments.some((a: any) => a?.kind === 'image' && !a?.dataUrl && a?.localRef))) {
      void hydrateMessagesAttachments(initialMsgs).then((hydrated) => {
        setMessages((prev) => (prev === initialMsgs ? hydrated : prev));
      });
    }
  };

  const handleDeleteChat = async (chatId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteChatSession(chatId);
      if (chatId === currentChatId) {
        handleNewChat();
      }
    } catch (err) {
      console.error('Error deleting chat session:', err);
    }
  };

  const handleClearAllChats = async () => {
    if (window.confirm('Ви впевнені, що хочете видалити всі збережені чати з бази даних?')) {
      try {
        await clearUserChats(currentUid);
        handleNewChat();
      } catch (err) {
        console.error('Error clearing user chats:', err);
      }
    }
  };

  const showMicNotice = (msg: string) => {
    setMicNotice(msg);
    if (micNoticeTimeoutRef.current) {
      window.clearTimeout(micNoticeTimeoutRef.current);
    }
    micNoticeTimeoutRef.current = window.setTimeout(() => {
      setMicNotice(null);
    }, 3200);
  };

  const handleFilesSelected = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const remainingSlots = Math.max(0, 4 - pendingAttachments.length);

    if (remainingSlots === 0) {
      showMicNotice('Можна прикріпити до 4 файлів до одного повідомлення');
      return;
    }

    const slice = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      showMicNotice(`Додано перші ${remainingSlots} з ${files.length} (ліміт 4 файли)`);
    }

    setIsAddSheetOpen(false);
    setIsProcessingAttachment(true);
    setIsComposerFocused(true);

    try {
      const processed: ChatAttachment[] = [];
      for (const file of slice) {
        try {
          const att = await processUploadedFile(file);
          processed.push(att);
          if (att.note) {
            showMicNotice(att.note);
          }
        } catch (err: any) {
          showMicNotice(err?.message || `Не вдалося обробити ${file.name}`);
        }
      }

      if (processed.length > 0) {
        setPendingAttachments((prev) => [...prev, ...processed].slice(0, 4));
      }
    } finally {
      setIsProcessingAttachment(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void handleFilesSelected(files);
    }
    e.target.value = '';
  };

  const handleRemoveAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const handleCameraTrigger = () => {
    setIsAddSheetOpen(false);
    const hasGetUserMedia =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getUserMedia === 'function';

    if (hasGetUserMedia) {
      setIsCameraModalOpen(true);
    } else {
      photosInputRef.current?.click();
      showMicNotice('Камера недоступна — відкрито вибір фото');
    }
  };

  const handleToggleVoice = () => {
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      setIsListening(false);
      return;
    }

    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      showMicNotice('Голосовий ввід не підтримується цим браузером');
      textareaRef.current?.focus();
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'uk-UA';
      recognition.interimResults = false;
      recognition.continuous = false;

      recognition.onstart = () => {
        setIsListening(true);
        setMicNotice(null);
      };

      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results || [])
          .map((res: any) => res?.[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) {
          setInputValue((prev) => {
            const next = prev.trim() ? `${prev.trimEnd()} ${transcript}` : transcript;
            requestAnimationFrame(() => {
              if (textareaRef.current) {
                textareaRef.current.style.height = 'auto';
                textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 132)}px`;
              }
            });
            return next;
          });
          setIsComposerFocused(true);
        }
      };

      recognition.onerror = (event: any) => {
        setIsListening(false);
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          showMicNotice('Немає доступу до мікрофона');
        } else if (event?.error !== 'aborted' && event?.error !== 'no-speech') {
          showMicNotice('Не вдалося розпізнати голос');
        }
      };

      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      showMicNotice('Голосовий ввід недоступний');
    }
  };

  const hasSendableContent =
    (inputValue.trim().length > 0 || pendingAttachments.length > 0) &&
    !isProcessingAttachment;
  const isComposerExpanded =
    isComposerFocused ||
    inputValue.length > 0 ||
    pendingAttachments.length > 0 ||
    isProcessingAttachment ||
    isDropdownOpen ||
    isAddSheetOpen ||
    isListening;

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#181715] text-[#EDE9DF] overflow-hidden">
      
      {/* Top Header - Claude Mobile App Style */}
      <header 
        className="flex items-center justify-between px-4 pb-3 bg-[#181715] border-b border-[#2C2A26] shrink-0 z-20"
        style={{ paddingTop: 'calc(2.75rem + var(--safe-top, 0px))' }}
      >
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              handleStopGenerating();
              onClose();
            }}
            className="p-2 -ml-2 rounded-full hover:bg-[#252421] text-[#EDE9DF] transition-colors"
            title="Назад"
          >
            <ArrowLeft size={22} />
          </button>
          
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              {activeAgent && (
                <span 
                  className="inline-flex items-center justify-center w-5 h-5 rounded-md text-white shrink-0"
                  style={{ backgroundColor: resolveColorToHex(activeAgent.color || '#CC785C') }}
                >
                  <Bot size={12} />
                </span>
              )}
              <span className="font-medium text-sm text-[#EDE9DF] tracking-tight truncate max-w-[170px] sm:max-w-xs">
                {activeAgent
                  ? (currentTitle !== 'Новий чат' ? currentTitle : activeAgent.name)
                  : (currentTitle !== 'Новий чат' ? currentTitle : (activeModelObj?.name || selectedModel || 'Чат'))}
              </span>
            </div>
            {(activeAgent || currentTitle !== 'Новий чат') && (
              <span className="text-[11px] text-[#9E9A92] truncate max-w-[210px] sm:max-w-xs">
                {activeAgent
                  ? `${activeAgent.name} • ${effectiveModel}`
                  : (activeModelObj?.name || selectedModel || 'Чат')}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1">
          {unreadCouponsCount > 0 && onOpenCoupons && (
            <button
              onClick={onOpenCoupons}
              className="relative p-2 rounded-full animate-envelope-pulse transition-all ring-1 ring-amber-500/40"
              title="Вам надіслано купон на поповнення!"
            >
              <Mail size={20} className="stroke-[2.2]" />
              <span className="absolute -top-0.5 -right-0.5 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500 border border-[#181715]"></span>
              </span>
            </button>
          )}

          <button
            onClick={handleOpenHistory}
            className="relative p-2 rounded-full hover:bg-[#252421] text-[#EDE9DF] transition-colors"
            title="Історія діалогів (зберігаються 3 дні)"
          >
            <History size={20} />
            {savedChats.length > lastViewedCount && (
              <span className="absolute -top-0.5 -right-0.5 bg-[#CC785C] text-[#181715] text-[10px] font-bold px-1.5 py-0.2 rounded-full min-w-[18px] text-center shadow animate-in zoom-in-75">
                {savedChats.length - lastViewedCount}
              </span>
            )}
          </button>
          <button
            onClick={handleNewChat}
            className="p-2 rounded-full hover:bg-[#252421] text-[#EDE9DF] transition-colors"
            title="Новий чат"
          >
            <Plus size={20} />
          </button>
          <button
            onClick={() => {
              handleStopGenerating();
              onClose();
            }}
            className="p-2 rounded-full hover:bg-[#252421] text-[#9E9A92] hover:text-[#EDE9DF] transition-colors"
            title="Закрити"
          >
            <X size={20} />
          </button>
        </div>
      </header>

      {/* Main Conversation Stream */}
      <main 
        ref={mainScrollRef}
        onScroll={handleScroll}
        onWheel={(e) => {
          if ((isLoading || typingMessageId) && e.deltaY < 0) {
            pauseAutoScroll();
          }
        }}
        onTouchStart={() => {
          if (isLoading || typingMessageId) {
            pauseAutoScroll();
          }
        }}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, input, textarea, a')) return;
          if (isLoading || typingMessageId) {
            pauseAutoScroll();
          }
        }}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 max-w-3xl mx-auto w-full flex flex-col relative"
      >
        {!apiKey ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <div className="w-12 h-12 rounded-2xl bg-[#282723] text-[#CC785C] flex items-center justify-center mb-4">
              <Sparkles size={24} />
            </div>
            <h3 className="font-semibold text-lg text-[#EDE9DF] mb-2">Потрібен API ключ</h3>
            <p className="text-sm text-[#9E9A92] max-w-sm mb-4">
              Щоб почати спілкування з моделями, вкажіть ваш персональний ключ у налаштуваннях.
            </p>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
            {activeAgent ? (
              <div className="max-w-md w-full flex flex-col items-center space-y-3">
                <div 
                  style={{ backgroundColor: resolveColorToHex(activeAgent.color || '#CC785C') }}
                  className="w-16 h-16 rounded-3xl text-white flex items-center justify-center shadow-lg border border-white/10"
                >
                  <Bot size={30} />
                </div>
                <div>
                  <div className="inline-flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#292723] border border-[#3C3933] text-[10px] font-semibold uppercase tracking-wider text-[#CC785C] mb-1.5">
                    <span>Кастомний Агент</span>
                    {effectiveModelType === 'image' && (
                      <>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-violet-300">
                          <ImageIcon size={10} />
                          Зображення
                        </span>
                      </>
                    )}
                    {effectiveModelType === 'video' && (
                      <>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Film size={10} />
                          Відео
                        </span>
                      </>
                    )}
                    {activeAgent.webSearchEnabled && (
                      <>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <Globe size={10} />
                          Веб-пошук
                        </span>
                      </>
                    )}
                    {activeAgent.webReaderEnabled && (
                      <>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-sky-400">
                          <FileText size={10} />
                          Читач сторінок
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="font-claude-serif text-2xl sm:text-3xl font-normal text-[#EDE9DF] tracking-tight">
                    {activeAgent.name}
                  </h2>
                </div>
                {activeAgent.description ? (
                  <p className="text-xs sm:text-sm text-[#A5A096] leading-relaxed">
                    {activeAgent.description}
                  </p>
                ) : (
                  <p className="text-xs text-[#8E8B83] line-clamp-3 bg-[#21201D] border border-[#32302B] rounded-2xl px-4 py-2.5 italic">
                    {activeAgent.systemPrompt}
                  </p>
                )}
                <div className="text-[11px] font-mono text-[#7E7B74]">
                  Модель: <span className="text-[#C8C3B8]">{effectiveModel}</span>
                </div>
              </div>
            ) : (
              <>
                {activeModelObj?.providerLogoUrl ? (
                  <div 
                    style={{ backgroundColor: resolveColorToHex(activeModelObj.providerColor) }}
                    className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4 shadow-md overflow-hidden"
                  >
                    <img src={activeModelObj.providerLogoUrl} alt="" className="w-full h-full object-contain p-2.5" />
                  </div>
                ) : (
                  <div className="w-14 h-14 rounded-2xl bg-[#282723] text-[#CC785C] flex items-center justify-center mb-4 border border-[#3A3834]">
                    {effectiveModelType === 'video' ? (
                      <Film size={26} />
                    ) : effectiveModelType === 'image' ? (
                      <ImageIcon size={26} />
                    ) : (
                      <Sparkles size={26} />
                    )}
                  </div>
                )}
                {effectiveModelType !== 'text' && (
                  <span className="mb-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#292723] border border-[#3C3933] text-[11px] font-medium text-[#CC785C]">
                    {effectiveModelType === 'video' ? <Film size={12} /> : <ImageIcon size={12} />}
                    <span>{effectiveModelType === 'video' ? 'Генерація відео' : 'Генерація зображень'}</span>
                  </span>
                )}
                <h2 className="font-claude-serif text-3xl font-normal text-[#EDE9DF] tracking-tight">
                  {effectiveModelType === 'video'
                    ? 'Яке відео створити?'
                    : effectiveModelType === 'image'
                    ? 'Що намалювати?'
                    : 'Чим можу допомогти?'}
                </h2>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col flex-1 pb-4">
            {messages.map((m, index) => (
              <ChatMessage 
                key={m.id} 
                message={m} 
                isLast={index === messages.length - 1}
                isTyping={typingMessageId === m.id}
                toolStatus={typingMessageId === m.id ? toolStatus : null}
                onSkipTyping={() => handleFastForward(m.id)}
                onRetry={index === messages.length - 1 && m.role === 'model' ? handleRetry : undefined}
              />
            ))}
            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Floating Controls: Resume Auto-Scroll or Jump to Bottom */}
        {(isAutoScrollPaused && (isLoading || typingMessageId)) ? (
          <button
            onClick={resumeAutoScroll}
            style={{
              bottom: isComposerExpanded
                ? 'calc(9rem + var(--safe-bottom, 0px))'
                : 'calc(5.5rem + var(--safe-bottom, 0px))'
            }}
            className="fixed left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-[#242320]/95 border border-[#CC785C]/90 text-[#FAF8F5] hover:bg-[#2C2A26] flex items-center gap-2 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur-md z-30 transition-all active:scale-95 animate-in fade-in"
            title="Слідкувати за відповіддю"
          >
            <span className="w-2 h-2 rounded-full bg-[#CC785C] animate-ping" />
            <span className="text-xs font-semibold text-[#FAF8F5]">Слідкувати за текстом</span>
            <ArrowDown size={14} className="text-[#CC785C]" />
          </button>
        ) : showScrollBottom ? (
          <button
            onClick={resumeAutoScroll}
            style={{
              bottom: isComposerExpanded
                ? 'calc(9rem + var(--safe-bottom, 0px))'
                : 'calc(5.5rem + var(--safe-bottom, 0px))'
            }}
            className="fixed left-1/2 -translate-x-1/2 w-11 h-11 rounded-full bg-[#272623]/95 hover:bg-[#33312C] border border-[#ECE8E1]/35 hover:border-[#ECE8E1]/60 ring-1 ring-black/50 text-[#FAF8F5] flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.68)] backdrop-blur-md z-30 transition-all active:scale-95 animate-in fade-in zoom-in-95"
            title="До кінця чату"
            aria-label="Прокрутити до кінця чату"
          >
            <ArrowDown size={20} strokeWidth={2.2} />
          </button>
        ) : null}
      </main>

      {/* Modern Animated Morphing Input Bar (Compact resting pill -> Expanded 2-row composer) */}
      <footer
        className="px-3 sm:px-4 pt-2 bg-gradient-to-t from-[#181715] via-[#181715]/95 to-transparent shrink-0"
        style={{ paddingBottom: 'calc(0.9rem + var(--safe-bottom, 0px))' }}
      >
        <div className="max-w-3xl mx-auto w-full">
          {micNotice && (
            <div className="mb-2 text-center animate-in fade-in duration-150">
              <span className="inline-block text-[11.5px] font-medium text-[#EDE9DF] bg-[#292724] border border-[#3E3B35] rounded-full px-3 py-1 shadow-md">
                {micNotice}
              </span>
            </div>
          )}

          <div
            ref={composerRef}
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('button')) {
                textareaRef.current?.focus();
              }
            }}
            className={`w-full border transition-[border-radius,border-color,background-color,padding,box-shadow] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
              isComposerExpanded
                ? 'rounded-[26px] bg-[#22211E] border-[#45423C] px-3.5 pt-3 pb-2.5 shadow-[0_14px_40px_rgba(0,0,0,0.55)]'
                : 'rounded-[28px] bg-[#201F1C] border-[#33312D] px-2 py-1.5 shadow-[0_8px_28px_rgba(0,0,0,0.4)] hover:border-[#3F3D38]'
            }`}
          >
            {/* Pending Attachments Strip */}
            {(pendingAttachments.length > 0 || isProcessingAttachment) && (
              <div className="flex items-center gap-2 overflow-x-auto pb-2.5 mb-1.5 border-b border-[#312F2B]/80">
                {pendingAttachments.map((att) =>
                  att.kind === 'image' && att.dataUrl ? (
                    <div
                      key={att.id}
                      className="relative shrink-0 w-14 h-14 rounded-xl overflow-hidden border border-[#44413A] bg-[#161513] group/thumb"
                    >
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveAttachment(att.id);
                        }}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center transition-colors"
                        aria-label={`Видалити ${att.name}`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <div
                      key={att.id}
                      className={`relative shrink-0 max-w-[205px] px-2.5 py-2 rounded-xl border flex items-center gap-2 ${
                        att.note
                          ? 'bg-[#2B241E] border-amber-700/50 text-[#EDE9DF]'
                          : 'bg-[#2A2824] border-[#3F3C36] text-[#EDE9DF]'
                      }`}
                    >
                      <div className="w-7 h-7 rounded-lg bg-[#35322D] text-[#CC785C] flex items-center justify-center shrink-0">
                        {att.note ? <AlertCircle size={14} className="text-amber-400" /> : <FileText size={14} />}
                      </div>
                      <div className="min-w-0 pr-1">
                        <div className="text-xs font-medium truncate">{att.name}</div>
                        <div className="text-[10px] text-[#9E9A92] truncate">
                          {formatFileSize(att.size)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveAttachment(att.id);
                        }}
                        className="w-5 h-5 rounded-full hover:bg-[#3A3731] text-[#9E9A92] hover:text-white flex items-center justify-center shrink-0 transition-colors"
                        aria-label={`Видалити ${att.name}`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )
                )}

                {isProcessingAttachment && (
                  <div className="shrink-0 px-3 py-2 rounded-xl bg-[#292723] border border-[#3B3832] flex items-center gap-2 text-xs text-[#C8C3B8]">
                    <Loader2 size={14} className="animate-spin text-[#CC785C]" />
                    <span>Читання...</span>
                  </div>
                )}
              </div>
            )}

            {/* Top Row: [Inline +] [Always-mounted Textarea] [Inline Mic + Send/Stop] */}
            <div className="flex items-center">
              {/* Inline Left '+' Button (visible only in compact resting pill) */}
              <div
                className={`shrink-0 overflow-hidden transition-[width,margin,opacity,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                  isComposerExpanded
                    ? 'w-0 mr-0 opacity-0 scale-75 pointer-events-none'
                    : 'w-10 mr-2 opacity-100 scale-100'
                }`}
              >
                <button
                  type="button"
                  tabIndex={isComposerExpanded ? -1 : 0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setIsAddSheetOpen(true)}
                  className="relative w-10 h-10 rounded-full bg-[#2B2926] hover:bg-[#363430] text-[#ECE8E1] flex items-center justify-center transition-colors active:scale-95"
                  title="Додати до чату"
                  aria-label="Додати до чату"
                >
                  <Plus size={19} />
                  {effectiveReasoningEffort !== 'auto' && (
                    <span
                      className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#CC785C] ring-2 ring-[#2B2926]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>

              {/* Single-mount Textarea (never unmounts, preserves focus & mobile keyboard) */}
              <textarea
                ref={textareaRef}
                rows={1}
                value={inputValue}
                onFocus={() => setIsComposerFocused(true)}
                onBlur={(e) => {
                  const nextTarget = e.relatedTarget as Node | null;
                  if (nextTarget && composerRef.current?.contains(nextTarget)) {
                    return;
                  }
                  setIsComposerFocused(false);
                }}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 132)}px`;
                }}
                onKeyDown={handleKeyDown}
                placeholder={
                  isListening
                    ? 'Слухаю вас...'
                    : effectiveModelType === 'video'
                      ? 'Опишіть сцену для відео...'
                      : effectiveModelType === 'image'
                        ? 'Опишіть зображення...'
                        : activeAgent
                          ? `Напишіть ${activeAgent.name}...`
                          : 'Введіть повідомлення...'
                }
                disabled={!apiKey || !effectiveModel || isLoading}
                className={`flex-1 min-w-0 bg-transparent text-[#EDE9DF] placeholder-[#8A867E] focus:outline-none resize-none transition-[padding,font-size] duration-200 motion-reduce:transition-none ${
                  isComposerExpanded
                    ? 'px-1 py-0.5 text-[16.5px] leading-[1.5]'
                    : 'px-1.5 py-2 text-[15.5px] leading-[1.35]'
                }`}
                style={{ maxHeight: '132px' }}
              />

              {/* Inline Right Controls (visible only in compact resting pill) */}
              <div
                className={`shrink-0 overflow-hidden flex items-center gap-1.5 transition-[width,margin,opacity,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                  isComposerExpanded
                    ? 'w-0 ml-0 opacity-0 scale-75 pointer-events-none'
                    : 'w-[86px] ml-1.5 opacity-100 scale-100'
                }`}
              >
                <button
                  type="button"
                  tabIndex={isComposerExpanded ? -1 : 0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleToggleVoice}
                  disabled={!apiKey || !effectiveModel || isLoading}
                  className="w-10 h-10 rounded-full bg-[#2B2926] hover:bg-[#363430] text-[#B8B4AA] hover:text-[#EDE9DF] flex items-center justify-center transition-colors active:scale-95 shrink-0 disabled:opacity-40"
                  title="Голосовий ввід"
                  aria-label="Голосовий ввід"
                >
                  <Mic size={18} />
                </button>

                {isLoading ? (
                  <button
                    type="button"
                    tabIndex={isComposerExpanded ? -1 : 0}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleStopGenerating}
                    className="w-10 h-10 rounded-full bg-[#2B2926] border border-[#CC785C]/70 hover:bg-[#383530] text-[#EDE9DF] flex items-center justify-center shadow-sm active:scale-95 transition-all shrink-0 group"
                    title="Зупинити генерацію"
                    aria-label="Зупинити генерацію"
                  >
                    <Square size={13} className="fill-[#CC785C] text-[#CC785C] group-hover:scale-110 transition-transform" />
                  </button>
                ) : (
                  <button
                    type="button"
                    tabIndex={isComposerExpanded ? -1 : 0}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleSendMessage}
                    disabled={!hasSendableContent || !apiKey || !effectiveModel}
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-all shrink-0 ${
                      hasSendableContent && apiKey && effectiveModel
                        ? 'bg-[#CC785C] hover:bg-[#D97757] text-white shadow-md active:scale-95'
                        : 'bg-[#2B2926] text-[#6E6B64] cursor-default'
                    }`}
                    title="Надіслати"
                    aria-label="Надіслати"
                  >
                    <ArrowUp size={18} strokeWidth={2.3} />
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Bottom Toolbar (animated smoothly via CSS grid-rows) */}
            <div
              className={`grid transition-[grid-template-rows,opacity,margin] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                isComposerExpanded
                  ? 'grid-rows-[1fr] opacity-100 mt-2.5'
                  : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
              }`}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {/* Expanded '+' Action Sheet Trigger */}
                    <button
                      type="button"
                      tabIndex={isComposerExpanded ? 0 : -1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setIsAddSheetOpen(true)}
                      className="w-10 h-10 rounded-full bg-[#2E2C29] hover:bg-[#3A3733] text-[#ECE8E1] flex items-center justify-center transition-colors active:scale-95 shrink-0"
                      title="Додати до чату"
                      aria-label="Додати до чату"
                    >
                      <Plus size={19} />
                    </button>

                    {/* Reasoning Effort Badge next to '+' (visible whenever model/agent supports reasoning) */}
                    {reasoningProfile.supported && (
                      <button
                        type="button"
                        tabIndex={isComposerExpanded ? 0 : -1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setIsReasoningModalOpen(true)}
                        className={`h-10 rounded-full flex items-center gap-1.5 text-[12.5px] font-medium transition-all active:scale-95 shrink-0 border ${
                          effectiveReasoningEffort !== 'auto'
                            ? 'px-3 bg-[#CC785C]/18 hover:bg-[#CC785C]/25 border-[#CC785C]/65 text-[#F4C7B6]'
                            : reasoningProfile.defaultActive
                              ? activeAgent
                                ? 'px-3 bg-[#2E2C29] hover:bg-[#3A3733] border-[#49443B] text-[#E6E1D6]'
                                : 'px-2.5 bg-[#2E2C29] hover:bg-[#3A3733] border-[#49443B] text-[#E6E1D6]'
                              : activeAgent
                                ? 'px-3 bg-[#2E2C29] hover:bg-[#3A3733] border-[#3E3B35] text-[#B8B4AA] hover:text-[#EDE9DF]'
                                : 'w-10 justify-center bg-[#2E2C29] hover:bg-[#3A3733] border-[#3E3B35] text-[#9E9A92] hover:text-[#EDE9DF]'
                        }`}
                        title={`Міркування: ${REASONING_EFFORT_META[effectiveReasoningEffort].label}`}
                        aria-label={`Рівень міркувань: ${REASONING_EFFORT_META[effectiveReasoningEffort].label}`}
                      >
                        <Brain
                          size={15}
                          className={
                            effectiveReasoningEffort !== 'auto' || reasoningProfile.defaultActive
                              ? 'text-[#CC785C] shrink-0'
                              : 'shrink-0'
                          }
                        />
                        {effectiveReasoningEffort !== 'auto' ? (
                          <span className="whitespace-nowrap">
                            {REASONING_EFFORT_META[effectiveReasoningEffort].shortLabel}
                          </span>
                        ) : (activeAgent || reasoningProfile.defaultActive) ? (
                          <span className="whitespace-nowrap">Авто</span>
                        ) : null}
                      </button>
                    )}

                    {/* Model Selector Pill (opens mobile-first bottom sheet; agents use their built-in model) */}
                    {!activeAgent && (
                      <div className="relative min-w-0">
                        <button
                          type="button"
                          tabIndex={isComposerExpanded ? 0 : -1}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setIsDropdownOpen(true)}
                          className="h-10 bg-[#2E2C29] hover:bg-[#3A3733] border border-[#3E3B35] text-[#EDE9DF] rounded-full px-3 text-[13px] font-medium flex items-center gap-1.5 transition-colors max-w-full"
                        >
                          {activeModelObj?.providerLogoUrl ? (
                            <div
                              style={{ backgroundColor: resolveColorToHex(activeModelObj.providerColor) }}
                              className="w-4 h-4 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
                            >
                              <img src={activeModelObj.providerLogoUrl} alt="" className="w-full h-full object-contain p-0.5" />
                            </div>
                          ) : null}
                          <span className="truncate max-w-[118px] sm:max-w-[180px]">
                            {activeModelObj ? activeModelObj.name : (selectedModel || 'Оберіть модель')}
                          </span>
                          <ChevronDown
                            size={14}
                            className={`text-[#9E9A92] shrink-0 transition-transform duration-200 ${
                              isDropdownOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Expanded Right Controls: Voice Input + Send / Stop */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      tabIndex={isComposerExpanded ? 0 : -1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleToggleVoice}
                      disabled={!apiKey || !effectiveModel || isLoading}
                      className={`w-10 h-10 rounded-full flex items-center justify-center transition-all active:scale-95 disabled:opacity-40 ${
                        isListening
                          ? 'bg-rose-500/20 border border-rose-500/60 text-rose-400 animate-pulse'
                          : 'bg-[#2E2C29] hover:bg-[#3A3733] text-[#B8B4AA] hover:text-[#EDE9DF]'
                      }`}
                      title={isListening ? 'Зупинити диктування' : 'Голосовий ввід'}
                      aria-label={isListening ? 'Зупинити диктування' : 'Голосовий ввід'}
                    >
                      {isListening ? <MicOff size={18} /> : <Mic size={18} />}
                    </button>

                    {isLoading ? (
                      <button
                        type="button"
                        tabIndex={isComposerExpanded ? 0 : -1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleStopGenerating}
                        className="w-10 h-10 rounded-full bg-[#2E2C29] border border-[#CC785C]/70 hover:bg-[#3A3733] text-[#EDE9DF] flex items-center justify-center shadow-md active:scale-95 transition-all group"
                        title="Зупинити генерацію"
                        aria-label="Зупинити генерацію"
                      >
                        <Square size={13} className="fill-[#CC785C] text-[#CC785C] group-hover:scale-110 transition-transform" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        tabIndex={isComposerExpanded ? 0 : -1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleSendMessage}
                        disabled={!hasSendableContent || !apiKey || !effectiveModel}
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                          hasSendableContent && apiKey && effectiveModel
                            ? 'bg-[#CC785C] hover:bg-[#D97757] text-white shadow-md active:scale-95'
                            : 'bg-[#2E2C29] text-[#6E6B64] cursor-default'
                        }`}
                        title="Надіслати"
                        aria-label="Надіслати"
                      >
                        <ArrowUp size={18} strokeWidth={2.4} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </footer>

      {/* Always-mounted file inputs so mobile pickers deliver onChange reliably even after sheet closes */}
      <input
        ref={photosInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Animated Claude "Add to chat" Bottom Action Sheet (Slide up on open, slide down on close) */}
      {shouldRenderAddSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          onClick={() => setIsAddSheetOpen(false)}
        >
          {/* Backdrop */}
          <div
            className={`fixed inset-0 bg-black/65 backdrop-blur-xs transition-opacity duration-280 ease-out motion-reduce:transition-none ${
              isAddSheetVisible ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Sliding Sheet Panel */}
          <div
            className={`relative z-10 w-full max-w-lg bg-[#1E1D1A] border-t border-[#363430] rounded-t-3xl p-5 shadow-2xl flex flex-col space-y-5 transform transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
              isAddSheetVisible
                ? 'translate-y-0 opacity-100'
                : 'translate-y-full opacity-95'
            }`}
            onClick={(e) => e.stopPropagation()}
            style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom, 0px))' }}
          >
            {/* Grab handle */}
            <div className="w-10 h-1 bg-[#4A4742] rounded-full mx-auto" />

            {/* Title & Close */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setIsAddSheetOpen(false)}
                className="p-1.5 -ml-1.5 rounded-full text-[#9E9A92] hover:text-white hover:bg-[#2A2926] transition-colors"
                aria-label="Закрити"
              >
                <X size={20} />
              </button>
              <h3 className="text-base font-bold text-[#EDE9DF]">Add to chat</h3>
              <div className="w-7" />
            </div>

            {/* 3 Functional Action Tiles (Camera, Photos, Files) */}
            <div className="grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={handleCameraTrigger}
                className="bg-[#292825] hover:bg-[#33312D] active:scale-[0.97] border border-[#383632] rounded-2xl p-4 flex flex-col items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <div className="w-11 h-11 rounded-full bg-[#35332F] flex items-center justify-center text-[#EDE9DF]">
                  <Camera size={20} />
                </div>
                <span className="text-xs font-medium text-[#EDE9DF]">Camera</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsAddSheetOpen(false);
                  photosInputRef.current?.click();
                }}
                className="bg-[#292825] hover:bg-[#33312D] active:scale-[0.97] border border-[#383632] rounded-2xl p-4 flex flex-col items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <div className="w-11 h-11 rounded-full bg-[#35332F] flex items-center justify-center text-[#EDE9DF]">
                  <ImageIcon size={20} />
                </div>
                <span className="text-xs font-medium text-[#EDE9DF]">Photos</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsAddSheetOpen(false);
                  filesInputRef.current?.click();
                }}
                className="bg-[#292825] hover:bg-[#33312D] active:scale-[0.97] border border-[#383632] rounded-2xl p-4 flex flex-col items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <div className="w-11 h-11 rounded-full bg-[#35332F] flex items-center justify-center text-[#EDE9DF]">
                  <FileText size={20} />
                </div>
                <span className="text-xs font-medium text-[#EDE9DF]">Files</span>
              </button>
            </div>

            {/* List Options with Toggles & Chevrons */}
            <div className="bg-[#242320] border border-[#35332F] rounded-2xl divide-y divide-[#33312D] overflow-hidden text-sm">
              
              {/* Міркування (Reasoning Effort selector) */}
              <button
                type="button"
                onClick={() => {
                  setIsAddSheetOpen(false);
                  window.setTimeout(() => setIsReasoningModalOpen(true), 120);
                }}
                className="w-full flex items-center justify-between p-3.5 hover:bg-[#2A2925] active:bg-[#312F2A] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      reasoningProfile.supported && (effectiveReasoningEffort !== 'auto' || reasoningProfile.defaultActive)
                        ? 'bg-[#CC785C]/20 text-[#CC785C]'
                        : 'bg-[#302E2B] text-[#EDE9DF]'
                    }`}
                  >
                    <Brain size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-[#EDE9DF]">Міркування</div>
                    <div
                      className={`text-xs truncate ${
                        !reasoningProfile.supported
                          ? 'text-[#7E7B74]'
                          : effectiveReasoningEffort !== 'auto'
                            ? 'text-[#E8A58F] font-medium'
                            : 'text-[#8A8780]'
                      }`}
                    >
                      {!reasoningProfile.supported
                        ? 'Не підтримується цією моделлю'
                        : effectiveReasoningEffort !== 'auto'
                          ? REASONING_EFFORT_META[effectiveReasoningEffort].label
                          : reasoningProfile.defaultActive
                            ? 'Авто (увімкнено провайдером)'
                            : 'Авто (стандартний)'}
                    </div>
                  </div>
                </div>
                <span className="text-[#8A8780] text-sm shrink-0">›</span>
              </button>

              {/* Web search toggle */}
              <div className="flex items-center justify-between p-3.5">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#302E2B] flex items-center justify-center text-[#EDE9DF]">
                    <Globe size={16} />
                  </div>
                  <span className="font-medium text-[#EDE9DF]">Web search</span>
                </div>
                <button
                  type="button"
                  onClick={() => setWebSearchEnabled(!webSearchEnabled)}
                  className={`w-11 h-6 rounded-full transition-colors relative ${
                    webSearchEnabled ? 'bg-[#3B82F6]' : 'bg-[#403D38]'
                  }`}
                >
                  <span 
                    className={`block w-5 h-5 bg-white rounded-full transition-transform transform ${
                      webSearchEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`} 
                  />
                </button>
              </div>

              {/* Connectors */}
              <div className="flex items-center justify-between p-3.5 hover:bg-[#2A2925] transition-colors cursor-pointer">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#302E2B] flex items-center justify-center text-[#EDE9DF]">
                    <Paperclip size={16} />
                  </div>
                  <span className="font-medium text-[#EDE9DF]">Connectors</span>
                </div>
                <span className="text-[#8A8780] text-sm">›</span>
              </div>

              {/* Memory toggle */}
              <div className="flex items-center justify-between p-3.5">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#302E2B] flex items-center justify-center text-[#EDE9DF]">
                    <Clock size={16} />
                  </div>
                  <span className="font-medium text-[#EDE9DF]">Memory</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMemoryEnabled(!memoryEnabled)}
                  className={`w-11 h-6 rounded-full transition-colors relative ${
                    memoryEnabled ? 'bg-[#3B82F6]' : 'bg-[#403D38]'
                  }`}
                >
                  <span 
                    className={`block w-5 h-5 bg-white rounded-full transition-transform transform ${
                      memoryEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`} 
                  />
                </button>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* Camera Capture Modal (with graceful Photos/Files fallbacks when camera is unavailable) */}
      <CameraCaptureModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        onCaptureFile={(file) => {
          void handleFilesSelected([file]);
        }}
        onFallbackPhotos={() => photosInputRef.current?.click()}
        onFallbackFiles={() => filesInputRef.current?.click()}
      />

      {/* Reasoning Effort Modal (auto-detects model capability, warns on token cost & wait time) */}
      <ReasoningModal
        isOpen={isReasoningModalOpen}
        onClose={() => setIsReasoningModalOpen(false)}
        modelName={activeAgent ? activeAgent.name : (effectiveModelObj?.name || effectiveModel || 'Модель')}
        isAgent={Boolean(activeAgent)}
        profile={reasoningProfile}
        value={effectiveReasoningEffort}
        onChange={handleChangeReasoningEffort}
      />

      {/* History Slide-over Drawer with smooth transition */}
      <div 
        className={`fixed inset-0 z-50 flex justify-end transition-[visibility] duration-300 ${
          isHistoryOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
        }`}
      >
        {/* Backdrop */}
        <div 
          className={`fixed inset-0 bg-black/60 transition-opacity duration-300 ease-out ${
            isHistoryOpen ? 'opacity-100 backdrop-blur-xs' : 'opacity-0'
          }`}
          onClick={() => setIsHistoryOpen(false)}
        />

        {/* Drawer Panel */}
        <div 
          className={`relative w-full max-w-sm sm:max-w-md h-full bg-[#1A1917] border-l border-[#2E2C28] flex flex-col z-10 shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            isHistoryOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
            {/* Drawer Header */}
            <div 
              className="p-4 border-b border-[#2E2C28] flex items-center justify-between bg-[#1A1917] shrink-0"
              style={{ paddingTop: 'calc(1rem + var(--safe-top, 0px))' }}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#282723] text-[#CC785C] flex items-center justify-center">
                  <History size={18} />
                </div>
                <div>
                  <h3 className="font-semibold text-base text-[#EDE9DF]">Історія діалогів</h3>
                  <div className="flex items-center gap-1.5 text-xs text-[#9E9A92]">
                    <Clock size={12} className="text-[#CC785C]" />
                    <span>Зберігаються {CHAT_RETENTION_DAYS} дні • Автоочищення</span>
                  </div>
                </div>
              </div>
              <button 
                onClick={() => setIsHistoryOpen(false)}
                className="p-2 rounded-full hover:bg-[#282723] text-[#9E9A92] hover:text-[#EDE9DF] transition-colors"
                title="Закрити історію"
              >
                <X size={18} />
              </button>
            </div>

            {/* Actions Bar */}
            <div className="p-3 bg-[#201F1C] border-b border-[#2E2C28] flex items-center justify-between gap-2 shrink-0">
              <button
                onClick={handleNewChat}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#282723] hover:bg-[#32302C] text-xs font-medium text-[#EDE9DF] border border-[#3A3833] transition-colors"
              >
                <Plus size={14} className="text-[#CC785C]" />
                <span>Новий діалог</span>
              </button>

              {savedChats.length > 0 && (
                <button
                  onClick={handleClearAllChats}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#282723] hover:bg-rose-950/40 text-xs font-medium text-rose-300 border border-[#3A3833] hover:border-rose-900/60 transition-colors"
                  title="Очистити всі мої чати"
                >
                  <Trash2 size={14} />
                  <span>Очистити все</span>
                </button>
              )}
            </div>

            {/* Chat List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {savedChats.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-[#9E9A92]">
                  <div className="w-12 h-12 rounded-2xl bg-[#242320] flex items-center justify-center mb-3 text-[#CC785C]">
                    <MessageSquare size={22} />
                  </div>
                  <p className="font-medium text-sm text-[#EDE9DF] mb-1">Немає збережених діалогів</p>
                  <p className="text-xs text-[#8A8780] max-w-xs leading-relaxed">
                    Почніть спілкування з ШІ моделлю. Всі ваші діалоги автоматично збережуться в хмарі на {CHAT_RETENTION_DAYS} дні.
                  </p>
                </div>
              ) : (
                savedChats.map((chat) => {
                  const isActive = chat.id === currentChatId;
                  const chatModelObj = apiModels.find(m => m.id === chat.modelId);
                  const modelTitle = chatModelObj?.name || chat.modelId.split('/').pop() || 'Модель';
                  const isAgentChat = Boolean(chat.agentId || chat.agentName);
                  const matchedAgentName = chat.agentName || (chat.agentId ? agents.find(a => a.id === chat.agentId)?.name : undefined);

                  return (
                    <div
                      key={chat.id}
                      onClick={() => handleSelectChat(chat)}
                      className={`group relative p-3 rounded-xl border cursor-pointer transition-all ${
                        isActive
                          ? 'bg-[#282622] border-[#CC785C]/60 ring-1 ring-[#CC785C]/30'
                          : 'bg-[#22211E] border-[#2E2C28] hover:bg-[#282723] hover:border-[#3E3C36]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <h4 className="text-sm font-medium text-[#EDE9DF] line-clamp-1 flex-1 pr-1 group-hover:text-white transition-colors">
                          {chat.title || 'Діалог без назви'}
                        </h4>
                        <button
                          onClick={(e) => handleDeleteChat(chat.id, e)}
                          className="opacity-70 group-hover:opacity-100 p-1.5 rounded-md text-[#8A8780] hover:text-rose-400 hover:bg-[#32302C] transition-all"
                          title="Видалити цей чат"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#8A8780]">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          {isAgentChat && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2D221D] border border-[#CC785C]/45 text-[#E59275] font-semibold text-[10px] shrink-0 max-w-[130px]">
                              <Bot size={10} className="shrink-0" />
                              <span className="truncate">{matchedAgentName ? `Агент: ${matchedAgentName}` : 'Агент'}</span>
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-[#1A1917] border border-[#2E2C28] text-[#D8D4CC] font-mono text-[10px] truncate max-w-[115px]">
                            {modelTitle}
                          </span>
                          <span>•</span>
                          <span className="shrink-0">{chat.messages?.length || 0} пов.</span>
                        </div>
                        <span className="text-[10px] shrink-0 ml-1">
                          {formatChatDate(chat.updatedAt || chat.createdAt)}
                        </span>
                      </div>

                      {isActive && (
                        <div className="mt-2 pt-2 border-t border-[#36342F] flex items-center gap-1.5 text-[10px] text-[#CC785C] font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#CC785C]" />
                          Поточний відкритий діалог
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Retention Notice Footer */}
            <div 
              className="p-3 bg-[#161513] border-t border-[#2A2824] text-[11px] text-[#8A8780] flex items-start gap-2 shrink-0"
              style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom, 0px))' }}
            >
              <Clock size={13} className="text-[#CC785C] shrink-0 mt-0.5" />
              <p className="leading-tight">
                Безкоштовне хмарне сховище автоматично звільняє місце, видаляючи діалоги через {CHAT_RETENTION_DAYS} дні неактивності.
              </p>
            </div>
          </div>
        </div>

        {/* Slide-Up Model Selector Bottom Sheet */}
        {!activeAgent && (
          <ChatModelSelectorSheet
            isOpen={isDropdownOpen}
            models={apiModels}
            selectedModelId={selectedModel}
            onSelectModel={(modelId) => onChangeModel(modelId)}
            onClose={() => setIsDropdownOpen(false)}
          />
        )}

    </div>
  );
}
