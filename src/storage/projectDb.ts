import type { ProjectSummary, StoredRawArchive, TamaProject } from '../types/studio';

export type CompatibilityTestMethod = 'desktop-mymeets' | 'ipad-meets-link';
export type CompatibilityTestResult = 'untested' | 'passed' | 'failed';

export interface CompatibilityTestRecord {
  id: string;
  projectId: string;
  characterName: string;
  characterId: string;
  zipFileName: string;
  exportedAt: number;
  testMethod: CompatibilityTestMethod;
  result: CompatibilityTestResult;
  failureReason: string;
  notes: string;
  /** Internal decode->encode->decode check (distinct from real MyMeets compatibility) */
  internalRoundTripPassed: boolean;
  updatedAt: number;
}

const DB_NAME = 'tama-pixel-studio-db';
const DB_VERSION = 2;
const STORE_PROJECTS = 'projects';
const STORE_ARCHIVES = 'archives';
const STORE_TEST_LOGS = 'testLogs';
const LAST_PROJECT_KEY = 'tama-pixel-studio:last-project-id';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ARCHIVES)) {
        db.createObjectStore(STORE_ARCHIVES, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(STORE_TEST_LOGS)) {
        db.createObjectStore(STORE_TEST_LOGS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('無法開啟 IndexedDB'));
  });
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = executor(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB 寫入失敗'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB 交易失敗'));
        };
      })
  );
}

/**
 * Ensures Uint8ClampedArray buffers are cleanly restored even across browser engines.
 */
function normalizeProject(raw: TamaProject): TamaProject {
  const categories = ['B', 'M', 'A', 'K'] as const;
  for (const cat of categories) {
    const ws = raw.workspaces[cat];
    if (!ws) continue;
    ws.frames = ws.frames.map((frame) => ({
      ...frame,
      layers: frame.layers.map((layer) => ({
        ...layer,
        pixels:
          layer.pixels instanceof Uint8ClampedArray
            ? layer.pixels
            : new Uint8ClampedArray(layer.pixels),
      })),
    }));
  }
  return raw;
}

export async function saveProject(project: TamaProject): Promise<void> {
  const toSave: TamaProject = {
    ...project,
    updatedAt: Date.now(),
  };
  await runTx(STORE_PROJECTS, 'readwrite', (store) => store.put(toSave));
  setLastProjectId(project.id);
}

export async function loadProject(projectId: string): Promise<TamaProject | null> {
  const raw = await runTx<TamaProject | undefined>(STORE_PROJECTS, 'readonly', (store) =>
    store.get(projectId)
  );
  return raw ? normalizeProject(raw) : null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const all = await runTx<TamaProject[]>(STORE_PROJECTS, 'readonly', (store) => store.getAll());
  return all
    .map((p) => ({
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      activeCategory: p.activeCategory,
      hasSourceArchive: p.hasSourceArchive,
      sourceArchiveName: p.sourceArchiveName,
      frameCounts: {
        B: p.workspaces.B?.frames.length ?? 0,
        M: p.workspaces.M?.frames.length ?? 0,
        A: p.workspaces.A?.frames.length ?? 0,
        K: p.workspaces.K?.frames.length ?? 0,
      },
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(projectId: string): Promise<void> {
  await runTx(STORE_PROJECTS, 'readwrite', (store) => store.delete(projectId));
  await runTx(STORE_ARCHIVES, 'readwrite', (store) => store.delete(projectId));
  if (getLastProjectId() === projectId) {
    localStorage.removeItem(LAST_PROJECT_KEY);
  }
}

export async function saveStoredArchive(archive: StoredRawArchive): Promise<void> {
  await runTx(STORE_ARCHIVES, 'readwrite', (store) => store.put(archive));
}

export async function loadStoredArchive(projectId: string): Promise<StoredRawArchive | null> {
  const raw = await runTx<StoredRawArchive | undefined>(STORE_ARCHIVES, 'readonly', (store) =>
    store.get(projectId)
  );
  return raw ?? null;
}

export async function saveTestRecord(record: CompatibilityTestRecord): Promise<void> {
  await runTx(STORE_TEST_LOGS, 'readwrite', (store) => store.put(record));
}

export async function listTestRecords(): Promise<CompatibilityTestRecord[]> {
  const all = await runTx<CompatibilityTestRecord[]>(STORE_TEST_LOGS, 'readonly', (store) =>
    store.getAll()
  );
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteTestRecord(id: string): Promise<void> {
  await runTx(STORE_TEST_LOGS, 'readwrite', (store) => store.delete(id));
}

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setLastProjectId(projectId: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, projectId);
  } catch {
    // Ignore storage quota / privacy mode warnings
  }
}
