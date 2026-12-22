import * as FileSystem from 'expo-file-system';
import { File as NativeFile } from 'expo-file-system/next';
import * as Crypto from 'expo-crypto';
import type { IFile } from '../models/file';
import { OfflineRepository } from './OfflineRepository';
import {
  DownloadDescriptor,
  FileTarget,
  LocalFile,
  OfflineError,
  OFFLINE_LIMITS
} from './types';
import { offlineStorageDirectory } from './storage';
import { openOfflineDocument, protectOfflineFile } from './documentViewer';

// Account changes can overlap teardown. A single installation-wide filesystem
// lane keeps quota checks, copies and deletion from racing across contexts.
let fileLane: Promise<unknown> = Promise.resolve();
function exclusive<T>(action: () => Promise<T>): Promise<T> {
  const result = fileLane.then(action);
  fileLane = result.catch(() => undefined);
  return result;
}

export class OfflineFileStore {
  private directory = '';
  private root = '';
  private download: FileSystem.DownloadResumable | null = null;
  constructor(
    private readonly repository: OfflineRepository,
    private readonly isCurrent: () => boolean,
    private readonly canRead: () => Promise<boolean>
  ) {}

  private current() {
    if (!this.isCurrent()) throw new OfflineError('CONTEXT_CHANGED');
  }
  private async directories() {
    if (this.directory) return;
    const root = `${await offlineStorageDirectory()}files/`;
    const key = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      this.repository.contextKey
    );
    const directory = `${root}${key}/`;
    await FileSystem.makeDirectoryAsync(directory, {
      intermediates: true
    });
    await protectOfflineFile(directory);
    this.root = root;
    this.directory = directory;
  }
  private assertPrivate(uri: string) {
    if (
      !uri.startsWith(this.directory) ||
      uri.slice(this.directory.length).includes('/') ||
      uri.includes('..')
    )
      throw new OfflineError('FILE_IDENTITY');
  }
  private async usedBytes(directory: string): Promise<number> {
    let total = 0;
    for (const name of await FileSystem.readDirectoryAsync(directory)) {
      const uri = `${directory}${name}`;
      const info = await FileSystem.getInfoAsync(uri);
      if (info.exists)
        total += info.isDirectory ? await this.usedBytes(`${uri}/`) : info.size;
    }
    return total;
  }
  private async capacity(size: number, maxBytes = OFFLINE_LIMITS.fileBytes) {
    if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes)
      throw new OfflineError('FILE_LIMIT');
    if (
      (await this.usedBytes(this.root)) + size >
        OFFLINE_LIMITS.localFileBytes ||
      (await FileSystem.getFreeDiskStorageAsync()) - size <
        OFFLINE_LIMITS.freeDiskReserve
    )
      throw new OfflineError('LOCAL_STORAGE_LIMIT');
  }
  private paths(id: string, name: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id))
      throw new OfflineError('FILE_IDENTITY');
    // Preserve only a short safe extension; the original name is never a path.
    const extension = name.match(/\.[a-zA-Z0-9]{1,12}$/)?.[0] || '';
    return {
      uri: `${this.directory}${id}${extension}`,
      temporaryUri: `${this.directory}${id}${extension}.part`
    };
  }

  private currentPaths(file: LocalFile): LocalFile {
    const basename = file.uri?.split('/').pop();
    const extension = basename?.slice(file.id.length);
    const name =
      basename?.startsWith(file.id) &&
      (extension === '' || /^\.[a-zA-Z0-9]{1,12}$/.test(extension))
        ? basename
        : file.name;
    const { uri, temporaryUri } = this.paths(file.id, name ?? '');
    return {
      ...file,
      uri,
      temporaryUri: file.temporaryUri ? temporaryUri : undefined
    };
  }
  async verify(file: LocalFile): Promise<void> {
    await this.directories();
    this.assertPrivate(file.uri);
    if (file.status !== 'READY') throw new OfflineError('FILE_NOT_READY');
    const actual = await this.fingerprint(file.uri);
    if (actual.size !== file.size || actual.sha256 !== file.sha256)
      throw new OfflineError('FILE_INTEGRITY');
  }
  private async fingerprint(uri: string) {
    const info = await FileSystem.getInfoAsync(uri);
    if (
      !info.exists ||
      info.isDirectory ||
      info.size > OFFLINE_LIMITS.fileBytes
    )
      throw new OfflineError('FILE_INTEGRITY');
    // Bounded to one <=35 MiB file; no base64 copies or whole multipart buffers.
    const bytes = await new NativeFile(uri).bytes();
    if (bytes.byteLength !== info.size)
      throw new OfflineError('FILE_INTEGRITY');
    const digest = await Crypto.digest(
      Crypto.CryptoDigestAlgorithm.SHA256,
      bytes as unknown as BufferSource
    );
    return {
      size: info.size,
      sha256: Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join('')
    };
  }

  importFiles(
    workOrderId: number,
    target: FileTarget,
    inputs: IFile[],
    maxBytes: number,
    commitSelection: (ids: string[]) => Promise<unknown>
  ): Promise<void> {
    return exclusive(async () => {
      this.current();
      await this.directories();
      const reserved: LocalFile[] = [];
      for (const input of inputs) {
        this.current();
        if (!/^(file|content):\/\//.test(input.uri))
          throw new OfflineError('FILE_INTEGRITY');
        const info = await FileSystem.getInfoAsync(input.uri);
        if (!info.exists || info.isDirectory)
          throw new OfflineError('FILE_COPY_FAILED');
        await this.capacity(
          info.size + reserved.reduce((sum, file) => sum + file.size, 0),
          OFFLINE_LIMITS.localFileBytes
        );
        if (
          info.size >
          Math.min(
            maxBytes ?? OFFLINE_LIMITS.fileBytes,
            OFFLINE_LIMITS.fileBytes
          )
        )
          throw new OfflineError('FILE_LIMIT');
        if (
          (target.kind === 'TASK' || target.image) &&
          !input.type?.startsWith('image/')
        )
          throw new OfflineError('FILE_INTEGRITY');
        const id = Crypto.randomUUID();
        const file: LocalFile = {
          id,
          name: input.name,
          mimeType: input.type || 'application/octet-stream',
          ...this.paths(id, input.name),
          size: info.size,
          sha256: '',
          status: 'IMPORTING',
          workOrderIds: [],
          target,
          importWorkOrderId: workOrderId,
          sourceUri: input.uri
        };
        reserved.push(file);
      }
      try {
        for (const file of reserved) {
          await this.repository.putFile(file);
          await this.copySelection(file);
        }
        await commitSelection(reserved.map((file) => file.id));
      } catch (error) {
        await this.cleanupNow();
        throw error;
      }
    });
  }

  private async copySelection(file: LocalFile): Promise<void> {
    for (const id of file.transferIds || [file.id]) {
      const operation = await this.repository.getOperation(id);
      if (operation && !['REJECTED', 'ABANDONED'].includes(operation.status))
        throw new OfflineError('RESULT_UNKNOWN');
    }
    const copying = {
      ...file,
      status: 'IMPORTING' as const,
      temporaryUri: file.temporaryUri || `${file.uri}.part`,
      error: undefined
    };
    await this.repository.putFile(copying);
    try {
      this.current();
      if (!file.sourceUri) throw new OfflineError('FILE_COPY_FAILED');
      await FileSystem.copyAsync({
        from: file.sourceUri,
        to: copying.temporaryUri
      });
      await protectOfflineFile(copying.temporaryUri);
      const actual = await this.fingerprint(copying.temporaryUri);
      if (actual.size !== file.size) throw new OfflineError('FILE_INTEGRITY');
      this.current();
      await FileSystem.moveAsync({ from: copying.temporaryUri, to: file.uri });
      await protectOfflineFile(file.uri);
      await this.repository.putFile({
        ...file,
        ...actual,
        status: 'READY',
        sourceUri: undefined,
        temporaryUri: undefined,
        error: undefined
      });
    } catch (error) {
      await this.repository.putFile({
        ...copying,
        status: 'ERROR',
        error: error instanceof OfflineError ? error.code : 'FILE_COPY_FAILED'
      });
      throw error;
    }
  }

  retryFileImport(id: string): Promise<void> {
    return exclusive(async () => {
      this.current();
      await this.directories();
      const file = (await this.repository.getFiles([id]))[0];
      if (!file || !file.sourceUri || file.status === 'READY')
        throw new OfflineError('FILE_COPY_FAILED');
      await this.capacity(file.size);
      await this.copySelection(file);
    });
  }

  downloadFile(
    workOrderId: number,
    descriptor: DownloadDescriptor
  ): Promise<void> {
    return exclusive(async () => {
      this.current();
      if (!(await this.canRead())) throw new OfflineError('SYNC_PAUSED');
      await this.directories();
      if (!/^https?:\/\//i.test(descriptor.url))
        throw new OfflineError('INVALID_RESPONSE');
      const existing = await this.repository.getServerFile(
        workOrderId,
        descriptor.fileId
      );
      if (existing?.status === 'READY') {
        await this.verify(existing);
        return;
      }
      await this.capacity(descriptor.size);
      const id =
        existing && !existing.importWorkOrderId
          ? existing.id
          : Crypto.randomUUID();
      const file: LocalFile = {
        id,
        ...this.paths(id, descriptor.name),
        name: descriptor.name,
        mimeType: descriptor.mimeType,
        size: descriptor.size,
        sha256: '',
        status: 'IMPORTING',
        serverFileId: descriptor.fileId,
        workOrderIds: [workOrderId]
      };
      await this.repository.putFile(file);
      try {
        let exceeded = false;
        if (!(await this.canRead())) throw new OfflineError('SYNC_PAUSED');
        const task = FileSystem.createDownloadResumable(
          descriptor.url,
          file.temporaryUri!,
          { sessionType: FileSystem.FileSystemSessionType.FOREGROUND },
          (progress) => {
            if (
              progress.totalBytesWritten > descriptor.size ||
              progress.totalBytesWritten > OFFLINE_LIMITS.fileBytes
            ) {
              exceeded = true;
              void task.cancelAsync().catch(() => undefined);
            }
          }
        );
        this.download = task;
        const timeout = setTimeout(() => {
          void task.cancelAsync().catch(() => undefined);
        }, 120_000);
        const response = await task
          .downloadAsync()
          .catch(() => undefined)
          .finally(() => clearTimeout(timeout));
        const paused = this.download !== task;
        this.download = null;
        if (exceeded) throw new OfflineError('FILE_LIMIT');
        this.current();
        if (paused || !(await this.canRead()))
          throw new OfflineError('SYNC_PAUSED');
        if (!response || response.status < 200 || response.status >= 300)
          throw new OfflineError('FILE_DOWNLOAD_FAILED');
        await protectOfflineFile(file.temporaryUri!);
        const actual = await this.fingerprint(file.temporaryUri!);
        if (actual.size !== descriptor.size)
          throw new OfflineError('FILE_INTEGRITY');
        // A revoke/removal during a download must not publish the new copy.
        const target = await this.repository.getWorkOrderProjection(
          workOrderId
        );
        if (!target?.available) throw new OfflineError('TARGET_UNAVAILABLE');
        await FileSystem.moveAsync({ from: file.temporaryUri!, to: file.uri });
        await protectOfflineFile(file.uri);
        await this.repository.putFile({
          ...file,
          ...actual,
          status: 'READY',
          temporaryUri: undefined
        });
      } catch (error) {
        const failure =
          error instanceof OfflineError
            ? error
            : new OfflineError('FILE_COPY_FAILED');
        this.download = null;
        await FileSystem.deleteAsync(file.temporaryUri!, {
          idempotent: true
        }).catch(() => undefined);
        await this.repository.putFile({
          ...file,
          status: 'ERROR',
          error: failure.code === 'SYNC_PAUSED' ? undefined : failure.code
        });
        throw failure;
      }
    });
  }

  async openFile(id: string): Promise<void> {
    const file = await exclusive(async () => {
      this.current();
      if (!(await this.canRead())) throw new OfflineError('OFFLINE_DISABLED');
      const file = (await this.repository.getFiles([id]))[0];
      if (!file) throw new OfflineError('TARGET_UNAVAILABLE');
      if (file.status !== 'READY') throw new OfflineError('FILE_NOT_READY');
      try {
        await this.verify(file);
      } catch {
        this.current();
        await this.repository.putFile({ ...file, status: 'ERROR', error: 'FILE_INTEGRITY' });
        throw new OfflineError('FILE_INTEGRITY');
      }
      return file;
    });
    this.current();
    if (!(await this.canRead())) throw new OfflineError('OFFLINE_DISABLED');
    // Re-check target access too: verification may overlap an authoritative revoke.
    if (!(await this.repository.getFiles([id])).length)
      throw new OfflineError('TARGET_UNAVAILABLE');
    if (!(await this.canRead())) throw new OfflineError('OFFLINE_DISABLED');
    await openOfflineDocument(file.uri, file.name, file.mimeType);
  }
  removeLocalCopy(id: string): Promise<void> {
    return exclusive(async () => {
      this.current();
      await this.directories();
      await this.cleanupNow(id);
    });
  }
  cleanup(): Promise<void> {
    return exclusive(async () => {
      await this.directories();
      await this.cleanupNow();
    });
  }
  private async cleanupNow(explicitId?: string) {
    for (const file of await this.repository.allFiles()) {
      if ((file.status !== 'READY' && file.status !== 'ERROR') || !file.temporaryUri)
        continue;
      const current = this.currentPaths(file);
      if (await this.deleteFiles(current.temporaryUri))
        await this.repository.putFile({ ...current, temporaryUri: undefined });
    }
    for (const file of await this.repository.queueUnusedFiles(explicitId)) {
      const current = this.currentPaths(file);
      if (await this.deleteFiles(current.uri, current.temporaryUri))
        await this.repository.acknowledgeFileDeletion(file.id);
      else if (explicitId === file.id)
        throw new OfflineError('STORAGE_FAILED');
    }
  }
  private async deleteFiles(...uris: (string | undefined)[]): Promise<boolean> {
    try {
      for (const uri of uris) {
        if (!uri) continue;
        this.assertPrivate(uri);
        await FileSystem.deleteAsync(uri, { idempotent: true });
      }
      return true;
    } catch {
      // Keep the recorded cleanup intent for the next pass.
      return false;
    }
  }

  recover(): Promise<void> {
    return exclusive(async () => {
      await this.directories();
      for (const stored of await this.repository.allFiles()) {
        this.current();
        if (stored.status === 'DELETING') continue;
        const file = this.currentPaths(stored);
        let actual: Awaited<ReturnType<OfflineFileStore['fingerprint']>> | undefined;
        try {
          const info = await FileSystem.getInfoAsync(file.uri);
          if (info.exists && !info.isDirectory && info.size === file.size) {
            if (file.status === 'READY' && file.uri === stored.uri) continue;
            // The destination may survive a container move or an interrupted import.
            const fingerprint = await this.fingerprint(file.uri);
            if (!file.sha256 || file.sha256 === fingerprint.sha256) {
              await protectOfflineFile(file.uri);
              actual = fingerprint;
            }
          }
        } catch {
          // One unreadable file must not prevent access to the other local work.
        }
        this.current();
        await this.repository.putFile(
          actual
            ? { ...file, ...actual, status: 'READY', error: undefined, sourceUri: undefined }
            : { ...file, status: 'ERROR', error: 'FILE_COPY_FAILED' }
        );
      }
      await this.cleanupNow();
    });
  }
  cancelTransfers() {
    const download = this.download;
    this.download = null;
    void download?.cancelAsync().catch(() => undefined);
  }
}
