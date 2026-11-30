import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import type { MeterPhoto } from "./meter-camera";

export type SavedPhoto = Omit<MeterPhoto, "uri"> & { reference: string; capturedAt: string };
const photoDirectory = () => new Directory(Paths.document, "reading-photos");
const maxBytes = 2 * 1024 * 1024;
export class ReadingPhotoUnavailable extends Error {
  constructor() { super("Foto salvata non disponibile. Ripeti lo scatto e conferma l’invio."); }
}

function localFile(reference: string) {
  if (!/^[\da-f-]{36}\.jpg$/i.test(reference)) throw new Error("Foto salvata non leggibile.");
  return new File(photoDirectory(), reference);
}

export async function persistReadingPhoto({ uri, width, height }: MeterPhoto, capturedAt: string): Promise<SavedPhoto> {
  const directory = photoDirectory();
  directory.create({ intermediates: true, idempotent: true });
  const reference = randomUUID() + ".jpg";
  const source = new File(uri);
  if (!source.size || source.size > maxBytes) throw new Error("La foto non è leggibile o supera 2 MB. Ripeti lo scatto.");
  try {
    await source.copy(localFile(reference));
    if (!localFile(reference).size) throw new Error("Impossibile salvare la foto sul dispositivo. Riprova.");
    return { reference, capturedAt, width, height };
  } catch (error) {
    removeReadingPhoto(reference);
    throw error;
  }
}

export function readingPhotoPreview({ reference, width, height }: SavedPhoto): MeterPhoto {
  return { uri: localFile(reference).uri, width, height };
}

export async function loadReadingPhoto({ reference, capturedAt }: SavedPhoto) {
  const file = localFile(reference);
  if (!file.exists || !file.size || file.size > maxBytes) throw new ReadingPhotoUnavailable();
  try { return { jpeg: await file.base64(), capturedAt }; }
  catch { throw new ReadingPhotoUnavailable(); }
}

export function removeReadingPhoto(reference: string | null | undefined) {
  if (!reference) return;
  try {
    const file = localFile(reference);
    if (file.exists) file.delete();
  } catch { /* Cleanup must not affect a confirmed receipt. */ }
}

export async function removeTemporaryPhoto(uri: string | null | undefined) {
  if (!uri?.startsWith(Paths.cache.uri.replace(/\/$/, "") + "/")) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* Cleanup is best effort. */ }
}
