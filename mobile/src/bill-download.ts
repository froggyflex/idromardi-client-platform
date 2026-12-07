import { Directory, type File } from "expo-file-system";

function hasCode(failure: unknown, code: string) {
  return typeof failure === "object" && failure !== null && "code" in failure && failure.code === code;
}

export async function saveBillPdf(filename: string, bytes: Uint8Array, isCurrent: () => boolean) {
  try {
    const directory = await Directory.pickDirectoryAsync();
    if (!isCurrent()) return false;
    let file: File | undefined;
    // iOS reports a duplicate name as an error. Android document providers can
    // generate a unique name themselves. Always write to the newly created file.
    for (let copy = 1; copy <= 100; copy++) {
      try {
        const name = copy === 1 ? filename : `${filename.slice(0, -4)} (${copy}).pdf`;
        file = directory.createFile(name, "application/pdf");
        break;
      } catch (failure) {
        if (!hasCode(failure, "ERR_FILE_ALREADY_EXISTS")) throw failure;
      }
    }
    if (!file) throw new Error("Nessun nome disponibile.");
    try {
      file.write(bytes);
    } catch (failure) {
      try { file.delete(); } catch { /* The folder provider can deny cleanup. */ }
      throw failure;
    }
    return true;
  } catch (failure) {
    if (hasCode(failure, "ERR_FILE_PICKING_CANCELLED") || hasCode(failure, "ERR_PICKER_CANCELLED")) return false;
    throw new Error("Non è stato possibile salvare il PDF. Scegli una cartella scrivibile e riprova.", { cause: failure });
  }
}
