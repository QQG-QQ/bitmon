import { InteractiveBattleState, P2pActionPayload, P2pFighterPayload } from "../types";

export type P2pTransportMode = "connecting" | "webrtc" | "relay" | "closed";

export type P2pWireMessage =
  | { type: "HELLO_FIGHTER"; fighter: P2pFighterPayload }
  | { type: "REJECT"; reason: string }
  | {
      type: "BATTLE_INIT";
      state: InteractiveBattleState;
      hostFighter: P2pFighterPayload;
      guestFighter: P2pFighterPayload;
    }
  | { type: "TURN_ACTION"; turn: number; action: P2pActionPayload }
  | {
      type: "TURN_STATE";
      state: InteractiveBattleState;
      settlement?: {
        winnerSide: "left" | "right";
        transferAmount: number;
        winnerHpRatio: number;
      };
    }
  | { type: "FORFEIT"; reason: string };

export interface P2pChannelCallbacks {
  onStatus: (text: string, mode: P2pTransportMode) => void;
  onOpen: (mode: "webrtc" | "relay") => void;
  onMessage: (msg: P2pWireMessage) => void;
  onClose: (reason: string) => void;
}

export interface P2pLinkHandle {
  send: (msg: P2pWireMessage) => void;
  close: () => void;
  getMode: () => P2pTransportMode;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.miwifi.com:3478" },
  { urls: "stun:stun.qq.com:3478" },
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

const PUBLIC_MQTT_BROKERS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
];

const te = new TextEncoder();
const td = new TextDecoder();

export function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "BM-";
  const rand = new Uint8Array(6);
  crypto.getRandomValues(rand);
  for (let i = 0; i < 6; i++) {
    out += chars[rand[i] % chars.length];
  }
  return out;
}

export function normalizeRoomCode(input: string): string {
  const clean = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.startsWith("BM") && clean.length === 8) {
    return `BM-${clean.slice(2)}`;
  }
  if (clean.length === 6) {
    return `BM-${clean}`;
  }
  return input.trim().toUpperCase();
}

function encodeVarInt(len: number): number[] {
  const out: number[] = [];
  let x = len;
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 0x80;
    out.push(digit);
  } while (x > 0);
  return out;
}

function encodeMqttStr(s: string): Uint8Array {
  const b = te.encode(s);
  const out = new Uint8Array(2 + b.length);
  out[0] = (b.length >> 8) & 0xff;
  out[1] = b.length & 0xff;
  out.set(b, 2);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

class MiniMqttWs {
  private ws: WebSocket | null = null;
  private rxBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(0));
  private pingTimer: number | null = null;
  private packetId = 1;
  private closed = false;
  private onMsg: (topic: string, payload: string) => void;
  private onDisconnect: (reason: string) => void;

  constructor(
    onMsg: (topic: string, payload: string) => void,
    onDisconnect: (reason: string) => void
  ) {
    this.onMsg = onMsg;
    this.onDisconnect = onDisconnect;
  }

  async connect(): Promise<void> {
    let lastErr = "无法连接公共信令节点";
    for (const url of PUBLIC_MQTT_BROKERS) {
      try {
        await this.connectOne(url);
        return;
      } catch (err: any) {
        lastErr = err?.message || String(err);
      }
    }
    throw new Error(`${lastErr}（可切换「纯离线双码模式」零依赖直连）`);
  }

  private connectOne(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(url, "mqtt");
      ws.binaryType = "arraybuffer";
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch { /* ignore */ }
          reject(new Error(`连接信令超时: ${url}`));
        }
      }, 6500);

      ws.onopen = () => {
        const cid = `bm_${Math.random().toString(36).slice(2, 10)}`;
        const varHeader = concatBytes(
          encodeMqttStr("MQTT"),
          new Uint8Array([0x04, 0x02, 0x00, 0x1e])
        );
        const payload = encodeMqttStr(cid);
        const body = concatBytes(varHeader, payload);
        const pkt = concatBytes(new Uint8Array([0x10, ...encodeVarInt(body.length)]), body);
        ws.send(pkt);
      };

      ws.onmessage = (ev) => {
        const chunk = new Uint8Array(ev.data as ArrayBuffer);
        this.rxBuf = concatBytes(this.rxBuf, chunk);
        this.drainBuffer(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            this.ws = ws;
            this.pingTimer = window.setInterval(() => {
              if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(new Uint8Array([0xc0, 0x00]));
              }
            }, 20_000);
            resolve();
          }
        });
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(`信令连接失败: ${url}`));
        }
      };

      ws.onclose = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(`信令提前断开: ${url}`));
        } else if (!this.closed) {
          this.cleanupTimers();
          this.onDisconnect("信令通道已断开");
        }
      };
    });
  }

  private drainBuffer(onConnAck: () => void): void {
    while (this.rxBuf.length >= 2) {
      const header = this.rxBuf[0];
      let mult = 1;
      let remLen = 0;
      let pos = 1;
      let completeVarInt = false;
      while (pos < this.rxBuf.length && pos <= 4) {
        const b = this.rxBuf[pos];
        remLen += (b & 0x7f) * mult;
        pos++;
        if ((b & 0x80) === 0) {
          completeVarInt = true;
          break;
        }
        mult *= 128;
      }
      if (!completeVarInt) return;
      const totalLen = pos + remLen;
      if (this.rxBuf.length < totalLen) return;

      const body = this.rxBuf.slice(pos, totalLen);
      this.rxBuf = this.rxBuf.slice(totalLen);

      const pktType = header >> 4;
      if (pktType === 2) {
        onConnAck();
      } else if (pktType === 3) {
        const qos = (header >> 1) & 0x03;
        if (body.length >= 2) {
          const tLen = (body[0] << 8) | body[1];
          const topic = td.decode(body.slice(2, 2 + tLen));
          const pOff = 2 + tLen + (qos > 0 ? 2 : 0);
          const text = td.decode(body.slice(pOff));
          this.onMsg(topic, text);
        }
      }
    }
  }

  subscribe(topic: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const pid = this.packetId++ & 0xffff;
    const body = concatBytes(
      new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]),
      encodeMqttStr(topic),
      new Uint8Array([0x00])
    );
    const pkt = concatBytes(new Uint8Array([0x82, ...encodeVarInt(body.length)]), body);
    this.ws.send(pkt);
  }

  publish(topic: string, data: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const body = concatBytes(encodeMqttStr(topic), te.encode(data));
    const pkt = concatBytes(new Uint8Array([0x30, ...encodeVarInt(body.length)]), body);
    this.ws.send(pkt);
  }

  private cleanupTimers(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  close(): void {
    this.closed = true;
    this.cleanupTimers();
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
  }
}

async function gatherIceDescription(pc: RTCPeerConnection, timeoutMs = 2600): Promise<string> {
  if (pc.iceGatheringState === "complete") {
    return pc.localDescription?.sdp || "";
  }
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener("icegatheringstatechange", onState);
  });
  return pc.localDescription?.sdp || "";
}

async function compressCode(prefix: "BM1" | "BM2", sdp: string): Promise<string> {
  const raw = te.encode(sdp);
  let outBytes = raw;
  if (typeof CompressionStream !== "undefined") {
    try {
      const cs = new CompressionStream("deflate-raw");
      const writer = cs.writable.getWriter();
      writer.write(raw);
      writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      outBytes = new Uint8Array(buf);
    } catch {
      outBytes = raw;
    }
  }
  let bin = "";
  for (let i = 0; i < outBytes.length; i++) bin += String.fromCharCode(outBytes[i]);
  const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${prefix}-${b64}`;
}

async function decompressCode(expectedPrefix: "BM1" | "BM2", code: string): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed.startsWith(`${expectedPrefix}-`)) {
    throw new Error(`无效的离线对战码（应以 ${expectedPrefix}- 开头）`);
  }
  const b64 = trimmed.slice(4).replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return td.decode(buf);
    } catch {
      return td.decode(bytes);
    }
  }
  return td.decode(bytes);
}

export async function startShortCodeHost(
  roomCode: string,
  cb: P2pChannelCallbacks
): Promise<P2pLinkHandle> {
  const code = normalizeRoomCode(roomCode);
  const peerId = Math.random().toString(36).slice(2, 10);
  const topicIn = `bitmon/p2p/v1/${code}/to-host`;
  const topicOut = `bitmon/p2p/v1/${code}/to-guest`;

  let mode: P2pTransportMode = "connecting";
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;
  let fallbackTimer: number | null = null;
  let opened = false;
  let guestBound = false;
  let closed = false;

  const promoteRelay = () => {
    if (opened || closed) return;
    opened = true;
    mode = "relay";
    mqtt.publish(topicOut, JSON.stringify({ sig: "RELAY_READY", from: peerId }));
    cb.onStatus("严格 NAT 环境，已自动启用加密信令保底通道！", "relay");
    cb.onOpen("relay");
  };

  const mqtt = new MiniMqttWs(
    (_topic, text) => {
      if (closed) return;
      let env: any;
      try { env = JSON.parse(text); } catch { return; }
      if (env.from === peerId) return;

      if (env.sig === "HELLO" && !guestBound) {
        guestBound = true;
        cb.onStatus("对手已输入对战码，正在建立 WebRTC P2P 直连…", "connecting");
        void (async () => {
          try {
            pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
            dc = pc.createDataChannel("bitmon", { ordered: true });
            dc.onopen = () => {
              if (opened || closed) return;
              opened = true;
              if (fallbackTimer !== null) clearTimeout(fallbackTimer);
              mode = "webrtc";
              cb.onStatus("⚡ WebRTC P2P 点对点直连已建立！", "webrtc");
              cb.onOpen("webrtc");
              window.setTimeout(() => {
                if (mode === "webrtc") mqtt.close();
              }, 1200);
            };
            dc.onmessage = (ev) => {
              try { cb.onMessage(JSON.parse(String(ev.data))); } catch { /* ignore */ }
            };
            dc.onclose = () => {
              if (!closed && mode === "webrtc") {
                mode = "closed";
                cb.onClose("对手已断开 P2P 连接");
              }
            };
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            const fullSdp = await gatherIceDescription(pc, 2400);
            mqtt.publish(topicOut, JSON.stringify({ sig: "OFFER", from: peerId, sdp: fullSdp }));
            fallbackTimer = window.setTimeout(promoteRelay, 5200);
          } catch {
            promoteRelay();
          }
        })();
      } else if (env.sig === "ANSWER" && pc && !opened) {
        void pc.setRemoteDescription({ type: "answer", sdp: env.sdp }).catch(() => promoteRelay());
      } else if (env.sig === "RELAY_MSG" && mode === "relay") {
        cb.onMessage(env.payload as P2pWireMessage);
      } else if (env.sig === "BYE" && !closed) {
        mode = "closed";
        cb.onClose("对手已离开房间");
      }
    },
    (reason) => {
      if (!closed && mode !== "webrtc") {
        mode = "closed";
        cb.onClose(reason);
      }
    }
  );

  cb.onStatus("正在注册短对战码房间…", "connecting");
  await mqtt.connect();
  mqtt.subscribe(topicIn);
  cb.onStatus(`房间已就绪！请把对战码 ${code} 发给好友`, "connecting");

  return {
    send(msg: P2pWireMessage) {
      if (closed) return;
      if (mode === "webrtc" && dc && dc.readyState === "open") {
        dc.send(JSON.stringify(msg));
      } else if (mode === "relay") {
        mqtt.publish(topicOut, JSON.stringify({ sig: "RELAY_MSG", from: peerId, payload: msg }));
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      try { mqtt.publish(topicOut, JSON.stringify({ sig: "BYE", from: peerId })); } catch { /* ignore */ }
      try { dc?.close(); } catch { /* ignore */ }
      try { pc?.close(); } catch { /* ignore */ }
      mqtt.close();
      mode = "closed";
    },
    getMode: () => mode,
  };
}

export async function joinShortCodeRoom(
  roomCode: string,
  cb: P2pChannelCallbacks
): Promise<P2pLinkHandle> {
  const code = normalizeRoomCode(roomCode);
  const peerId = Math.random().toString(36).slice(2, 10);
  const topicIn = `bitmon/p2p/v1/${code}/to-guest`;
  const topicOut = `bitmon/p2p/v1/${code}/to-host`;

  let mode: P2pTransportMode = "connecting";
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;
  let helloTimer: number | null = null;
  let opened = false;
  let offerHandled = false;
  let closed = false;

  const stopHello = () => {
    if (helloTimer !== null) {
      clearInterval(helloTimer);
      helloTimer = null;
    }
  };

  const mqtt = new MiniMqttWs(
    (_topic, text) => {
      if (closed) return;
      let env: any;
      try { env = JSON.parse(text); } catch { return; }
      if (env.from === peerId) return;

      if (env.sig === "OFFER" && !offerHandled) {
        offerHandled = true;
        stopHello();
        cb.onStatus("已找到房主，正在进行 WebRTC NAT 穿透…", "connecting");
        void (async () => {
          try {
            pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
            pc.ondatachannel = (ev) => {
              dc = ev.channel;
              dc.onopen = () => {
                if (opened || closed) return;
                opened = true;
                mode = "webrtc";
                cb.onStatus("⚡ WebRTC P2P 点对点直连已建立！", "webrtc");
                cb.onOpen("webrtc");
                window.setTimeout(() => {
                  if (mode === "webrtc") mqtt.close();
                }, 1200);
              };
              dc.onmessage = (mev) => {
                try { cb.onMessage(JSON.parse(String(mev.data))); } catch { /* ignore */ }
              };
              dc.onclose = () => {
                if (!closed && mode === "webrtc") {
                  mode = "closed";
                  cb.onClose("房主已断开 P2P 连接");
                }
              };
            };
            await pc.setRemoteDescription({ type: "offer", sdp: env.sdp });
            const ans = await pc.createAnswer();
            await pc.setLocalDescription(ans);
            const fullSdp = await gatherIceDescription(pc, 2400);
            mqtt.publish(topicOut, JSON.stringify({ sig: "ANSWER", from: peerId, sdp: fullSdp }));
          } catch {
            // host timeout will automatically switch to relay
          }
        })();
      } else if (env.sig === "RELAY_READY" && !opened) {
        opened = true;
        stopHello();
        mode = "relay";
        cb.onStatus("严格 NAT 环境，已自动启用加密信令保底通道！", "relay");
        cb.onOpen("relay");
      } else if (env.sig === "RELAY_MSG" && mode === "relay") {
        cb.onMessage(env.payload as P2pWireMessage);
      } else if (env.sig === "BYE" && !closed) {
        mode = "closed";
        cb.onClose("房主已关闭房间");
      }
    },
    (reason) => {
      if (!closed && mode !== "webrtc") {
        stopHello();
        mode = "closed";
        cb.onClose(reason);
      }
    }
  );

  cb.onStatus(`正在寻找对战房间 ${code}…`, "connecting");
  await mqtt.connect();
  mqtt.subscribe(topicIn);

  let attempts = 0;
  const sendHello = () => {
    if (closed || offerHandled || opened) {
      stopHello();
      return;
    }
    attempts++;
    if (attempts > 15) {
      stopHello();
      mode = "closed";
      cb.onClose("未找到对应房主（请核对对战码或确认房主已开房）");
      return;
    }
    mqtt.publish(topicOut, JSON.stringify({ sig: "HELLO", from: peerId }));
  };
  sendHello();
  helloTimer = window.setInterval(sendHello, 1800);

  return {
    send(msg: P2pWireMessage) {
      if (closed) return;
      if (mode === "webrtc" && dc && dc.readyState === "open") {
        dc.send(JSON.stringify(msg));
      } else if (mode === "relay") {
        mqtt.publish(topicOut, JSON.stringify({ sig: "RELAY_MSG", from: peerId, payload: msg }));
      }
    },
    close() {
      if (closed) return;
      closed = true;
      stopHello();
      try { mqtt.publish(topicOut, JSON.stringify({ sig: "BYE", from: peerId })); } catch { /* ignore */ }
      try { dc?.close(); } catch { /* ignore */ }
      try { pc?.close(); } catch { /* ignore */ }
      mqtt.close();
      mode = "closed";
    },
    getMode: () => mode,
  };
}

export async function createOfflineHostOffer(cb: P2pChannelCallbacks): Promise<{
  offerCode: string;
  acceptAnswer: (answerCode: string) => Promise<void>;
  handle: P2pLinkHandle;
}> {
  let mode: P2pTransportMode = "connecting";
  let closed = false;
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const dc = pc.createDataChannel("bitmon", { ordered: true });

  dc.onopen = () => {
    if (closed) return;
    mode = "webrtc";
    cb.onStatus("⚡ 纯离线 WebRTC P2P 直连成功！", "webrtc");
    cb.onOpen("webrtc");
  };
  dc.onmessage = (ev) => {
    try { cb.onMessage(JSON.parse(String(ev.data))); } catch { /* ignore */ }
  };
  dc.onclose = () => {
    if (!closed && mode === "webrtc") {
      mode = "closed";
      cb.onClose("对手已断开离线 P2P 连接");
    }
  };

  cb.onStatus("正在收集本地网络候选地址生成离线对战码…", "connecting");
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const fullSdp = await gatherIceDescription(pc, 2800);
  const offerCode = await compressCode("BM1", fullSdp);
  cb.onStatus("离线对战码已生成！发给对方并等待对方回传应答码", "connecting");

  const handle: P2pLinkHandle = {
    send(msg: P2pWireMessage) {
      if (!closed && dc.readyState === "open") dc.send(JSON.stringify(msg));
    },
    close() {
      if (closed) return;
      closed = true;
      mode = "closed";
      try { dc.close(); } catch { /* ignore */ }
      try { pc.close(); } catch { /* ignore */ }
    },
    getMode: () => mode,
  };

  return {
    offerCode,
    async acceptAnswer(answerCode: string) {
      const sdp = await decompressCode("BM2", answerCode);
      await pc.setRemoteDescription({ type: "answer", sdp });
      cb.onStatus("应答码已导入，正在打通点对点直连…", "connecting");
    },
    handle,
  };
}

export async function createOfflineGuestAnswer(
  offerCode: string,
  cb: P2pChannelCallbacks
): Promise<{
  answerCode: string;
  handle: P2pLinkHandle;
}> {
  let mode: P2pTransportMode = "connecting";
  let closed = false;
  let dc: RTCDataChannel | null = null;
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  pc.ondatachannel = (ev) => {
    dc = ev.channel;
    dc.onopen = () => {
      if (closed) return;
      mode = "webrtc";
      cb.onStatus("⚡ 纯离线 WebRTC P2P 直连成功！", "webrtc");
      cb.onOpen("webrtc");
    };
    dc.onmessage = (mev) => {
      try { cb.onMessage(JSON.parse(String(mev.data))); } catch { /* ignore */ }
    };
    dc.onclose = () => {
      if (!closed && mode === "webrtc") {
        mode = "closed";
        cb.onClose("房主已断开离线 P2P 连接");
      }
    };
  };

  cb.onStatus("正在解析房主离线码并生成应答码…", "connecting");
  const offerSdp = await decompressCode("BM1", offerCode);
  await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
  const ans = await pc.createAnswer();
  await pc.setLocalDescription(ans);
  const fullSdp = await gatherIceDescription(pc, 2800);
  const answerCode = await compressCode("BM2", fullSdp);
  cb.onStatus("应答码已生成！发回给房主即可直连开打", "connecting");

  return {
    answerCode,
    handle: {
      send(msg: P2pWireMessage) {
        if (!closed && dc && dc.readyState === "open") dc.send(JSON.stringify(msg));
      },
      close() {
        if (closed) return;
        closed = true;
        mode = "closed";
        try { dc?.close(); } catch { /* ignore */ }
        try { pc.close(); } catch { /* ignore */ }
      },
      getMode: () => mode,
    },
  };
}
