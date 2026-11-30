import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import { removeTemporaryPhoto } from "./reading-photos";

export type MeterPhoto = { uri: string; width: number; height: number };
const targetBytes = 2 * 1024 * 1024;

// Keep the same JPEG size and display detail as the operator camera.
export async function prepareMeterPhoto(source: MeterPhoto, rotation = 0): Promise<MeterPhoto> {
  for (const [edge, quality] of [[2048, 0.85], [2048, 0.65], [1536, 0.65], [1024, 0.6]] as const) {
    const context = ImageManipulator.manipulate(source.uri);
    try {
      if (rotation) context.rotate(rotation);
      const width = Math.abs(rotation) % 180 ? source.height : source.width;
      const height = Math.abs(rotation) % 180 ? source.width : source.height;
      context.resize(width >= height ? { width: Math.min(edge, width) } : { height: Math.min(edge, height) });
      const image = await context.renderAsync();
      try {
        const prepared = await image.saveAsync({ compress: quality, format: SaveFormat.JPEG });
        const size = new File(prepared.uri).size;
        if (size && size <= targetBytes) return prepared;
        await removeTemporaryPhoto(prepared.uri);
        if (!size) throw new Error("La foto non è leggibile. Ripeti lo scatto.");
      } finally { image.release(); }
    } finally { context.release(); }
  }
  throw new Error("Impossibile ridurre la foto. Ripeti lo scatto più vicino al display.");
}
