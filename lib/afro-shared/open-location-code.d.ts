declare module "open-location-code" {
  export class OpenLocationCode {
    isValid(code: string): boolean;
    isShort(code: string): boolean;
    isFull(code: string): boolean;
    recoverNearest(shortCode: string, latitude: number, longitude: number): string;
  }
  const lib: { OpenLocationCode: typeof OpenLocationCode };
  export default lib;
}
