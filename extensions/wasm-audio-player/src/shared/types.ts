export type SubtitleSize = 'sm' | 'md' | 'lg';
export type SubtitlePosition = 'low' | 'mid' | 'high';
export type SubtitleBackground = 'dark' | 'light' | 'none';
export type SubtitleColor = 'white' | 'yellow';

export interface SubtitleStyleSettings {
  size: SubtitleSize;
  position: SubtitlePosition;
  background: SubtitleBackground;
  color: SubtitleColor;
}

export interface ExtensionSettings {
  /** Automatically open WASM Player when Stremio Web fails or plays silent audio */
  autoLaunchOnSilentAudio: boolean;
  /** Automatically intercept every direct stream on Stremio Web */
  autoLaunchAlways: boolean;
  /** Default playback volume (0..2, where >1 is audio boost) */
  volume: number;
  /** Dialogue Boost / Night Mode (compression + vocal EQ) */
  nightMode: boolean;
  /** Preferred subtitle language name (e.g. 'English', 'French', or 'Off') */
  preferredSubtitleLang: string;
  /** Additional Stremio subtitle addon base URLs (e.g. SubDL, SubSource) */
  customSubtitleAddons: string[];
  /** Visual subtitle styling */
  subtitleStyle: SubtitleStyleSettings;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleSettings = {
  size: 'md',
  position: 'low',
  background: 'dark',
  color: 'white',
};

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autoLaunchOnSilentAudio: true,
  autoLaunchAlways: false,
  volume: 1,
  nightMode: false,
  preferredSubtitleLang: 'Off',
  customSubtitleAddons: [],
  subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
};

export interface OpenPlayerMessage {
  type: 'OPEN_PLAYER';
  url: string;
  title?: string;
  startTime?: number;
  subtitleUrl?: string;
  mediaType?: 'movie' | 'series';
  videoId?: string;
  reason?: 'manual' | 'silent-audio' | 'codec-error' | 'context-menu' | 'popup';
}

export interface StremioStatusMessage {
  type: 'GET_STREMIO_STATUS';
}

export interface StremioStatusResponse {
  active: boolean;
  url?: string;
  title?: string;
  currentTime?: number;
  mediaType?: 'movie' | 'series';
  videoId?: string;
  silentAudioDetected?: boolean;
  codecErrorDetected?: boolean;
}

export type RuntimeMessage = OpenPlayerMessage | StremioStatusMessage;
