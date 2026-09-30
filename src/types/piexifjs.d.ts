declare module "piexifjs" {
  export const GPSIFD: {
    GPSLatitudeRef: number;
    GPSLatitude: number;
    GPSLongitudeRef: number;
    GPSLongitude: number;
  };
  export function dump(exif: Record<string, Record<number, unknown>>): string;
  export function insert(exifBytes: string, jpegBinary: string): string;
  export function load(jpegBinary: string): Record<string, Record<number, unknown>>;
}
