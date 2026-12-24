import { NativeModule, requireOptionalNativeModule } from 'expo';

/** Text bodies arrive decoded in `body`; anything else as base64 in `bodyBase64`.
 *  If a text response stayed open until the idle timeout (e.g. a chat stream),
 *  `streamId` is set so JS can adopt the live socket via `resumeStream(streamId)`. */
export type RawResponse = {
  header: string;
  body: string;
  bodyBase64?: string | null;
  streamId?: string | null;
  certFingerprint?: string | null; // server certificate SHA-256, colon hex (uppercase)
  certExpires?: number | null; // ms since epoch
};

type Events = {
  /** Bytes received so far for the request with this progressId (no total: Gemini has no length). */
  onProgress: (event: { id: string; bytes: number }) => void;
  /** A stream's header (first event, with the server certificate), then text as it arrives. */
  onStream: (event: {
    id: string;
    header?: string;
    text?: string;
    certFingerprint?: string | null;
    certExpires?: number | null;
  }) => void;
  /** Text shared to Joon from another app via Android's share sheet (ACTION_SEND). */
  onSharedText: (event: { text: string }) => void;
};

declare class GeminiSocketModule extends NativeModule<Events> {
  request(
    host: string,
    port: number,
    url: string,
    timeoutMs: number,
    certPem: string | null,
    keyPem: string | null,
    progressId: string | null,
  ): Promise<RawResponse>;
  /** Titan upload: sends `<url>\r\n<raw payload>` over TLS and reads a Gemini-format response.
   *  One object because native functions take at most eight arguments, Promise included. */
  titan(args: {
    host: string;
    port: number;
    url: string;
    payloadBase64: string;
    timeoutMs: number;
    certPem: string | null;
    keyPem: string | null;
    progressId: string | null;
  }): Promise<RawResponse>;
  /** A response that never ends: events arrive as onStream; resolves when it closes. */
  stream(
    host: string,
    port: number,
    url: string,
    timeoutMs: number,
    certPem: string | null,
    keyPem: string | null,
    id: string,
  ): Promise<null>;
  /** Continue reading a live socket promoted from `request()` after idle timeout. */
  resumeStream(id: string): Promise<null>;
  cancelStream(id: string): void;
  /** Plain TCP (Gopher, Finger): send `payload`, read to EOF. */
  tcp(host: string, port: number, payload: string, timeoutMs: number): Promise<{ text: string; base64: string }>;
  /** Guppy v0.4 UDP: fetch and acknowledge every response packet until EOF. */
  guppy(host: string, port: number, url: string, timeoutMs: number): Promise<{ header: string; bodyBase64: string }>;
  /** TLS TCP (Gophers): send `payload`, read to EOF, returning server cert info for TOFU. */
  tcpTls(
    host: string,
    port: number,
    payload: string,
    timeoutMs: number,
    certPem: string | null,
    keyPem: string | null,
  ): Promise<{ text: string; base64: string; certFingerprint?: string | null; certExpires?: number | null }>;
  /** Activate Android's selection ActionMode + handles on a pre-selected range. */
  showSelectionHandles(viewTag: number, start: number, end: number): void;
  /** Text from a cold-start ACTION_SEND intent, consumed once so it won't reopen. */
  getInitialSharedText(): string | null;
  /** RSA-2048 private key, PKCS#8 PEM. */
  generateKey(): Promise<string>;
}

// Optional: returns null inside Expo Go, where this custom native code doesn't exist.
export default requireOptionalNativeModule<GeminiSocketModule>('GeminiSocket');
