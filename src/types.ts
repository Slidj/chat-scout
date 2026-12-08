export type ModelMediaType = 'text' | 'image' | 'video';

export type ModelModality = 'text' | 'image' | 'file' | 'audio' | 'video';

export type ChannelGroup = 'lower' | 'medium' | 'high';

export type ReasoningEffort = 'auto' | 'low' | 'medium' | 'high' | 'max';

export type ReasoningSupportOverride = 'auto' | 'always' | 'enabled' | 'disabled';

export interface MediaAttachment {
  id: string;
  type: 'image' | 'video';
  url: string;
  localRef?: string;
  mimeType?: string;
  prompt?: string;
}

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'text' | 'file';
  name: string;
  mimeType: string;
  size: number;
  dataUrl?: string;
  localRef?: string;
  extractedText?: string;
  note?: string;
}

export interface Provider {
  id: string;
  name: string;
  description: string;
  color: string;
  logoUrl?: string;
}

export interface AiModel {
  id: string; // The ID used in the UI
  providerId: string;
  name: string;
  description: string;
  priceInfo: string;
  shortPriceInfo?: string;
  apiModelId: string; // The actual ID to send to the Scout AI API
  tier?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
  channelGroup?: ChannelGroup;
  modelType?: ModelMediaType;
  inputModalities?: ModelModality[];
  outputModalities?: ModelModality[];
  contextLength?: string;
  releaseDate?: string;
  knowledgeCutoff?: string;
  reasoningSupport?: ReasoningSupportOverride;
  isHidden?: boolean;
}

export interface Agent {
  id: string;
  name: string;
  description?: string;
  systemPrompt: string;
  modelId: string;
  webSearchEnabled: boolean;
  webReaderEnabled?: boolean;
  wikipediaEnabled?: boolean;
  calculatorEnabled?: boolean;
  youtubeReaderEnabled?: boolean;
  searchUrl: string;
  color?: string;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  isHidden?: boolean;
}
