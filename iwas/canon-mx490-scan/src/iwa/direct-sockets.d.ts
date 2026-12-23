// Ambient TypeScript declarations for ChromeOS Isolated Web App Direct Sockets API

declare global {
  interface TCPSocketOptions {
    sendBufferSize?: number;
    receiveBufferSize?: number;
    noDelay?: boolean;
    keepAliveDelay?: number;
  }

  interface TCPSocketOpenInfo {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    remoteAddress?: string;
    remotePort?: number;
    localAddress?: string;
    localPort?: number;
  }

  class TCPSocket {
    constructor(remoteAddress: string, remotePort: number, options?: TCPSocketOptions);
    readonly opened: Promise<TCPSocketOpenInfo>;
    readonly closed: Promise<void>;
    close(): Promise<void>;
  }

  interface UDPMessage {
    data?: Uint8Array;
    remoteAddress?: string;
    remotePort?: number;
  }

  interface UDPSocketOptions {
    remoteAddress?: string;
    remotePort?: number;
    localAddress?: string;
    localPort?: number;
    sendBufferSize?: number;
    receiveBufferSize?: number;
    multicastAllowAddressSharing?: boolean;
  }

  interface UDPSocketOpenInfo {
    readable: ReadableStream<UDPMessage>;
    writable: WritableStream<UDPMessage>;
    remoteAddress?: string;
    remotePort?: number;
    localAddress?: string;
    localPort?: number;
  }

  class UDPSocket {
    constructor(options?: UDPSocketOptions);
    readonly opened: Promise<UDPSocketOpenInfo>;
    readonly closed: Promise<void>;
    close(): Promise<void>;
  }
}

export {};
