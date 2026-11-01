import { File, FileMode, Paths, UploadTask, UploadType } from 'expo-file-system';
import { useSyncExternalStore } from 'react';

import { t } from '../../ui/i18n';

/**
 * 文件消息的原生上传：文件在原生侧，直接传到网页给的接口（见 bridge.md msg.uploadTarget）
 * 大文件走分片接口（upload/init → chunk × N → merge）；重传时服务端按文件 hash 和目标续传已收的分片
 * 进度放在模块里按待发送消息分发，只有那条气泡随进度重新渲染
 */

/** 选好待发送的本地文件；图片、视频带尺寸用于占位 */
export interface LocalFile {
  uri: string;
  name: string;
  size: number;
  mimeType: string;
  /** 图片、视频 */
  media?: { kind: 'image' | 'video'; width: number; height: number };
}

/** 网页给的上传请求 */
export interface UploadTarget {
  url: string;
  headers: Record<string, string>;
  fields: Record<string, string>;
  /** 字节 */
  maxSize: number;
  chunked: {
    /** 不小于这个字节数走分片 */
    threshold: number;
    /** 分片接口前缀，后接 init、chunk、merge、cancel */
    baseUrl: string;
    sceneParams: Record<string, unknown>;
  };
}

/** 用户取消上传 */
export class UploadCancelled extends Error {}

/** 接口明确拒绝（信息可直接给用户看），重试也没用 */
class UploadRejected extends Error {}

const CHUNK_CONCURRENCY = 3;
const CHUNK_RETRIES = 3;
/** 分片传完后还要等服务端合并，进度条留出最后一段 */
const CHUNK_PROGRESS_SHARE = 0.95;

const jobs = new Map<string, AbortController>();
/** 服务端还留着的分片会话：失败后保留给重传续传，丢弃消息时才通知服务端清掉 */
const sessions = new Map<string, () => void>();
const progress = new Map<string, number>();
const listeners = new Set<() => void>();

function setProgress(localId: string, value: number | null) {
  if (value === null) progress.delete(localId);
  else progress.set(localId, value);
  listeners.forEach((listener) => listener());
}

/** 接口响应取 data；非 JSON（网关错误页等）算网络问题 */
function unwrap(body: string, status: number): unknown {
  let res: { ret?: number; msg?: string; data?: unknown } | null = null;
  try {
    res = JSON.parse(body);
  } catch {
    throw new Error(`HTTP ${status}`);
  }
  if (res?.ret === 1) return res.data;
  throw new UploadRejected(res?.msg || t('发送失败'));
}

async function postJson<T>(url: string, headers: Record<string, string>, data: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  });
  return unwrap(await response.text(), response.status) as T;
}

async function postFile(
  file: File,
  url: string,
  options: { fieldName: string; mimeType: string; headers: Record<string, string>; parameters: Record<string, string> },
  signal: AbortSignal,
  onProgress: (ratio: number) => void,
): Promise<unknown> {
  const task = new UploadTask(file, url, {
    ...options,
    httpMethod: 'POST',
    uploadType: UploadType.MULTIPART,
    onProgress: ({ bytesSent, totalBytes }) => {
      if (totalBytes > 0) onProgress(Math.min(1, bytesSent / totalBytes));
    },
  });
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel);
  try {
    const result = await task.uploadAsync();
    return unwrap(result.body, result.status);
  } finally {
    signal.removeEventListener('abort', cancel);
    task.release();
  }
}

/** 切出一片写到缓存：原生上传只收文件 */
async function writeChunk(source: File, offset: number, length: number, name: string): Promise<File> {
  const handle = source.open(FileMode.ReadOnly);
  try {
    handle.offset = offset;
    const part = new File(Paths.cache, name);
    part.create({ overwrite: true });
    await part.write(await handle.readBytes(length));
    return part;
  } finally {
    handle.close();
  }
}

/** 网络问题退避重试（0.5s、1s、2s）；接口拒绝、已取消时直接抛出 */
async function withRetry<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= CHUNK_RETRIES || signal.aborted || error instanceof UploadRejected) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
  }
}

async function uploadChunked(localId: string, file: LocalFile, target: UploadTarget, replyId: number, signal: AbortSignal): Promise<unknown> {
  const { headers, chunked: { baseUrl, sceneParams } } = target;
  const source = new File(file.uri);
  const hash = await source.digest('MD5');
  if (signal.aborted) throw new UploadCancelled();

  const { upload_id: uploadId, chunk_size: chunkSize, chunk_count: chunkCount, received } = await postJson<{
    upload_id: string; chunk_size: number; chunk_count: number; received: number[];
  }>(`${baseUrl}init`, headers, {
    hash,
    size: file.size,
    name: file.name,
    scene: 'dialog_file',
    // 带上 localId：同一文件同时发两次各用各的会话，这条消息重传时仍能续传
    scene_params: { ...sceneParams, reply_id: replyId, client_attempt: localId },
  }, signal);
  sessions.set(localId, () => {
    postJson(`${baseUrl}cancel`, headers, { upload_id: uploadId }).catch(() => {});
  });

  const chunkLength = (index: number) => Math.min(chunkSize, file.size - index * chunkSize);
  const done = new Set(received);
  const todo = Array.from({ length: chunkCount }, (_, index) => index).filter((index) => !done.has(index));
  const sent = new Map<number, number>(received.map((index) => [index, chunkLength(index)]));
  const report = () => {
    const bytes = [...sent.values()].reduce((sum, value) => sum + value, 0);
    setProgress(localId, (bytes / file.size) * CHUNK_PROGRESS_SHARE);
  };
  report();

  let failure: unknown = null;
  const worker = async () => {
    while (todo.length > 0 && failure === null && !signal.aborted) {
      const index = todo.shift() as number;
      const length = chunkLength(index);
      try {
        const part = await writeChunk(source, index * chunkSize, length, `upload-${localId}-${index}`);
        try {
          await withRetry(() => postFile(part, `${baseUrl}chunk`, {
            fieldName: 'blob',
            mimeType: 'application/octet-stream',
            headers,
            parameters: { upload_id: uploadId, index: String(index) },
          }, signal, (ratio) => {
            sent.set(index, ratio * length);
            report();
          }), signal);
        } finally {
          part.delete();
        }
        sent.set(index, length);
        report();
      } catch (error) {
        failure ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: CHUNK_CONCURRENCY }, worker));
  if (failure !== null) throw failure;
  if (signal.aborted) throw new UploadCancelled();

  const data = await postJson<unknown>(`${baseUrl}merge`, headers, { upload_id: uploadId }, signal);
  sessions.delete(localId);
  return data;
}

function uploadWhole(localId: string, file: LocalFile, target: UploadTarget, replyId: number, signal: AbortSignal): Promise<unknown> {
  return postFile(new File(file.uri), target.url, {
    fieldName: 'files',
    mimeType: file.mimeType,
    headers: target.headers,
    // 本地文件名可能是随机的（相册、相机），显示名用原名
    parameters: { ...target.fields, reply_id: String(replyId), filename: file.name },
  }, signal, (ratio) => setProgress(localId, ratio));
}

/** 上传文件，resolve 接口返回的消息；接口拒绝时 reject 其信息，其他失败 reject 发送失败，取消时 reject UploadCancelled */
export async function uploadFile(localId: string, file: LocalFile, target: UploadTarget, replyId: number): Promise<unknown> {
  const controller = new AbortController();
  jobs.set(localId, controller);
  setProgress(localId, 0);
  try {
    const run = file.size >= target.chunked.threshold ? uploadChunked : uploadWhole;
    return await run(localId, file, target, replyId, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new UploadCancelled();
    // 原生层的报错（断网、超时）对用户没有意义，统一按发送失败
    throw error instanceof UploadRejected ? error : new Error(t('发送失败'));
  } finally {
    jobs.delete(localId);
    setProgress(localId, null);
  }
}

/** 取消上传中的文件，或放弃发送失败的文件：两种情况都清掉服务端的分片会话 */
export function cancelUpload(localId: string) {
  jobs.get(localId)?.abort();
  sessions.get(localId)?.();
  sessions.delete(localId);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 这条待发送消息的上传进度（0–1）；没在上传时为 null */
export function useUploadProgress(localId: string): number | null {
  return useSyncExternalStore(subscribe, () => progress.get(localId) ?? null);
}
