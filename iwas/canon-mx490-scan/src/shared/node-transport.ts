// Node.js dgram + net BJNP transport for CLI testing and unit/integration tests.

import dgram from "node:dgram";
import net from "node:net";
import os from "node:os";
import type { BjnpTcpConnection, BjnpTransport } from "./protocol.ts";

function getLocalSubnetBroadcasts(): string[] {
  const targets = new Set<string>(["255.255.255.255"]);
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== "IPv4" || info.internal || !info.netmask) continue;
      const ipParts = info.address.split(".").map(Number);
      const maskParts = info.netmask.split(".").map(Number);
      if (ipParts.length !== 4 || maskParts.length !== 4) continue;
      if (maskParts.every((m) => m === 255)) continue; // skip /32 VPN interfaces
      if (ipParts[0] === 169 && ipParts[1] === 254) continue;
      const bcast = ipParts.map((b, i) => (b | (~maskParts[i] & 0xff)) & 0xff).join(".");
      targets.add(bcast);
    }
  }
  return Array.from(targets);
}

export class NodeBjnpTransport implements BjnpTransport {
  private readonly portOverride?: {
    statusUdp?: number;
    scanUdp?: number;
    scanTcp?: number;
  };

  constructor(portOverride?: { statusUdp?: number; scanUdp?: number; scanTcp?: number }) {
    this.portOverride = portOverride;
  }

  private mapPort(port: number, proto: "udp" | "tcp"): number {
    if (port === 8611 && proto === "udp" && this.portOverride?.statusUdp) return this.portOverride.statusUdp;
    if (port === 8612 && proto === "udp" && this.portOverride?.scanUdp) return this.portOverride.scanUdp;
    if (port === 8612 && proto === "tcp" && this.portOverride?.scanTcp) return this.portOverride.scanTcp;
    return port;
  }

  async udpExchange(host: string, port: number, packet: Uint8Array, timeoutMs = 2500): Promise<Uint8Array> {
    const targetPort = this.mapPort(port, "udp");
    return new Promise<Uint8Array>((resolve, reject) => {
      const sock = dgram.createSocket("udp4");
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { sock.close(); } catch { /* ignore */ }
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => reject(new Error(`UDP timeout after ${timeoutMs}ms (${host}:${targetPort})`)));
      }, timeoutMs);

      sock.once("error", (err) => finish(() => reject(err)));
      sock.once("message", (msg) => {
        finish(() => resolve(new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength)));
      });
      sock.send(packet, targetPort, host, (err) => {
        if (err) finish(() => reject(err));
      });
    });
  }

  async udpDiscover(
    broadcastAddress: string,
    port: number,
    packet: Uint8Array,
    timeoutMs = 2000
  ): Promise<Array<{ remoteAddress: string; data: Uint8Array }>> {
    const targetPort = this.mapPort(port, "udp");
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      const results: Array<{ remoteAddress: string; data: Uint8Array }> = [];

      sock.on("error", (err) => {
        try { sock.close(); } catch { /* ignore */ }
        reject(err);
      });
      sock.on("message", (msg, rinfo) => {
        results.push({
          remoteAddress: rinfo.address,
          data: new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength),
        });
      });

      sock.bind(0, () => {
        try { sock.setBroadcast(true); } catch { /* ignore */ }
        const targets =
          broadcastAddress === "255.255.255.255" ? getLocalSubnetBroadcasts() : [broadcastAddress];
        for (const target of targets) {
          sock.send(packet, targetPort, target, () => {});
        }
        setTimeout(() => {
          try { sock.close(); } catch { /* ignore */ }
          resolve(results);
        }, timeoutMs);
      });
    });
  }

  async tcpConnect(host: string, port: number, timeoutMs = 5000): Promise<BjnpTcpConnection> {
    const targetPort = this.mapPort(port, "tcp");
    return new Promise<BjnpTcpConnection>((resolve, reject) => {
      const socket = net.createConnection({ host, port: targetPort });
      socket.setNoDelay(true);

      let buffer: Uint8Array = new Uint8Array(0);
      let waiter: {
        minBytes: number;
        resolve: (data: Uint8Array) => void;
        reject: (err: Error) => void;
        timer: NodeJS.Timeout;
      } | null = null;
      let closed = false;

      const flushWaiter = () => {
        if (!waiter) return;
        if (buffer.length >= waiter.minBytes || closed) {
          const w = waiter;
          waiter = null;
          clearTimeout(w.timer);
          const out = buffer;
          buffer = new Uint8Array(0);
          w.resolve(out);
        }
      };

      const connectTimer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`TCP connect timeout (${host}:${targetPort})`));
      }, timeoutMs);

      socket.once("error", (err) => {
        clearTimeout(connectTimer);
        if (waiter) {
          const w = waiter;
          waiter = null;
          clearTimeout(w.timer);
          w.reject(err);
        } else {
          reject(err);
        }
      });

      socket.on("data", (chunk: Buffer) => {
        const bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        const merged = new Uint8Array(buffer.length + bytes.length);
        merged.set(buffer, 0);
        merged.set(bytes, buffer.length);
        buffer = merged;
        flushWaiter();
      });

      socket.on("close", () => {
        closed = true;
        flushWaiter();
      });

      socket.once("connect", () => {
        clearTimeout(connectTimer);
        resolve({
          write(data: Uint8Array): Promise<void> {
            return new Promise((res, rej) => {
              socket.write(data, (err) => (err ? rej(err) : res()));
            });
          },
          read(minBytes: number, readTimeoutMs = 10000): Promise<Uint8Array> {
            if (buffer.length >= minBytes || closed) {
              const out = buffer;
              buffer = new Uint8Array(0);
              return Promise.resolve(out);
            }
            return new Promise((res, rej) => {
              const timer = setTimeout(() => {
                waiter = null;
                rej(new Error(`TCP read timeout (${host}:${targetPort})`));
              }, readTimeoutMs);
              waiter = { minBytes, resolve: res, reject: rej, timer };
            });
          },
          close(): Promise<void> {
            return new Promise((res) => {
              if (closed) return res();
              socket.end(() => {
                socket.destroy();
                res();
              });
            });
          },
        });
      });
    });
  }
}
