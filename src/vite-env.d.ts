/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ROOM_URL?: string;
  /** Set to "1" to disable the WebRTC upgrade and always use the relay. */
  readonly VITE_DISABLE_RTC?: string;
  /** Comma-separated STUN server URLs for WebRTC NAT traversal. */
  readonly VITE_STUN_URLS?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
