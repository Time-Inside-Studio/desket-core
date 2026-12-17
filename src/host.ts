import { isWireName } from './wire';

export const HOST_PROTOCOL_VERSION = 1;
export type RpcRequest = { id?: number; method: string; params?: unknown };
export type RpcResponse = { id: number; result: unknown; error?: never } | { id: number; error: string; result?: never };
export type RpcPacket = RpcRequest | RpcResponse;

export function isRpcId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseRpcPacket(value: unknown): RpcPacket | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const packet = value as Record<string, unknown>;
  const keys = Object.keys(packet);
  if (Object.hasOwn(packet, 'method')) {
    if (keys.some(key => !['id', 'method', 'params'].includes(key)) || !isWireName(packet.method) ||
      (Object.hasOwn(packet, 'id') && !isRpcId(packet.id))) return null;
    return packet as RpcRequest;
  }
  if (keys.some(key => !['id', 'result', 'error'].includes(key)) || !Object.hasOwn(packet, 'id') || !isRpcId(packet.id)) return null;
  const result = Object.hasOwn(packet, 'result');
  const error = Object.hasOwn(packet, 'error');
  if (result === error || (error && (typeof packet.error !== 'string' || packet.error.length === 0))) return null;
  return packet as RpcResponse;
}

export interface HostPort {
  send(method: string, params: unknown): void;
  call<Result = unknown>(method: string, params: unknown): Promise<Result>;
}

export interface HostProtocolOptions {
  write(packet: RpcPacket): void;
  dispatch(method: string, params: unknown): unknown;
  scheduleTimeout(method: string, expire: () => void): () => void;
  onError?(kind: 'invalid-message' | 'receive' | 'send' | 'timeout', method?: string, error?: unknown): void;
}

type Pending = { settle(response: RpcResponse): void };

export function createHostProtocol(options: HostProtocolOptions) {
  const pending = new Map<number, Pending>();
  let nextId = 0;
  let connected = true;

  function send(method: string, params: unknown) {
    if (!connected) return;
    if (!isWireName(method)) throw new Error('rpc-invalid-method');
    options.write({ method, params });
  }

  function call<Result = unknown>(method: string, params: unknown): Promise<Result> {
    if (!connected) return Promise.reject(new Error('Desket host disconnected'));
    if (!isWireName(method)) return Promise.reject(new Error('rpc-invalid-method'));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const cancel = options.scheduleTimeout(method, () => {
        if (!pending.delete(id)) return;
        reject(new Error(`Host request timed out: ${method}`));
        options.onError?.('timeout', method);
      });
      pending.set(id, {
        settle(response) {
          pending.delete(id);
          cancel();
          if (response.error) reject(new Error(response.error));
          else resolve(response.result as Result);
        },
      });
      try {
        options.write({ id, method, params });
      } catch (error) {
        pending.delete(id);
        cancel();
        reject(error);
        options.onError?.('send', method, error);
      }
    });
  }

  async function receive(value: unknown) {
    if (!connected) return;
    const packet = parseRpcPacket(value);
    if (!packet) {
      options.onError?.('invalid-message');
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const candidate = value as Record<string, unknown>;
        if (typeof candidate.method === 'string' && isRpcId(candidate.id)) {
          options.write({ id: candidate.id, error: 'rpc-invalid-message' });
        }
      }
      return;
    }
    if (!('method' in packet)) {
      pending.get(packet.id)?.settle(packet);
      return;
    }
    try {
      const result = await options.dispatch(packet.method, packet.params);
      if (connected && packet.id) options.write({ id: packet.id, result: result ?? null });
    } catch (error) {
      options.onError?.('receive', packet.method, error);
      if (connected && packet.id) {
        const message = error instanceof Error ? error.message : String(error);
        options.write({ id: packet.id, error: message || 'rpc-request-failed' });
      }
    }
  }

  function disconnect() {
    connected = false;
    for (const [id, task] of pending) task.settle({ id, error: 'Desket host disconnected' });
  }

  return { send, call, receive, disconnect };
}
