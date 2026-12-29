import JSZip from 'jszip';
import type { StoredRawArchive, TamaProject } from '../../types/studio';
import {
  encodeMyMeetsArchive,
  type EncodedMyMeetsResult,
  type MyMeetsExportOptions,
} from './encoder';

export interface ExportedZipArtifact {
  zipFileName: string;
  folderName: string;
  characterName: string;
  characterId: string;
  fileCount: number;
  zipByteSize: number;
  blob: Blob;
  arrayBuffer: ArrayBuffer;
  encoded: EncodedMyMeetsResult;
  exportedAt: number;
}

/**
 * Generates a MyMeets-compliant ZIP entirely locally in the browser/Node using JSZip.
 * All 12 binary files are placed strictly inside `<folderName>/` with no extra wrapper folder.
 */
export async function buildMyMeetsZip(
  project: TamaProject,
  storedArchive: StoredRawArchive | null,
  options: MyMeetsExportOptions
): Promise<ExportedZipArtifact> {
  const encoded = encodeMyMeetsArchive(project, storedArchive, options);
  const zip = new JSZip();

  // Explicitly create the character folder entry matching sample structure
  const folder = zip.folder(encoded.folderName);
  if (!folder) {
    throw new Error(`無法建立 ZIP 資料夾「${encoded.folderName}」`);
  }

  for (const file of encoded.files) {
    folder.file(file.fileName, file.bytes, { binary: true });
  }

  const arrayBuffer = await zip.generateAsync({
    type: 'arraybuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const blob = new Blob([arrayBuffer], { type: 'application/zip' });
  const zipFileName = `${encoded.folderName}.zip`;

  return {
    zipFileName,
    folderName: encoded.folderName,
    characterName: encoded.characterName,
    characterId: encoded.characterId,
    fileCount: encoded.files.length,
    zipByteSize: arrayBuffer.byteLength,
    blob,
    arrayBuffer,
    encoded,
    exportedAt: Date.now(),
  };
}

/**
 * Triggers a standard local ZIP download compatible with iPadOS Safari and desktop browsers.
 */
export function triggerZipDownload(artifact: ExportedZipArtifact): void {
  const url = URL.createObjectURL(artifact.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.zipFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Uses the native iPadOS / iOS Share Sheet when available so the user can save directly
 * to Files or hand off the ZIP to Meets Link without any third-party server.
 */
export async function shareZipViaSystemSheet(
  artifact: ExportedZipArtifact
): Promise<'shared' | 'unsupported' | 'cancelled'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const file = new File([artifact.blob], artifact.zipFileName, {
    type: 'application/zip',
  });
  const canShare =
    typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
  if (!canShare) {
    return 'unsupported';
  }
  try {
    await navigator.share({
      title: artifact.zipFileName,
      text: `MyMeets 人物資源：${artifact.characterName} (c${artifact.characterId})`,
      files: [file],
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}
