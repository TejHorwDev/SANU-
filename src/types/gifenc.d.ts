declare module 'gifenc' {
  interface GifencExports {
    GIFEncoder(): {
      writeFrame(
        index: Uint8Array,
        width: number,
        height: number,
        options?: {
          palette?: number[][];
          delay?: number;
          repeat?: number;
          transparent?: boolean;
          transparentIndex?: number;
        },
      ): void;
      finish(): void;
      bytesView(): Uint8Array;
    };
    quantize(
      rgba: Uint8ClampedArray | Uint8Array,
      maxColors: number,
      options?: { format?: 'rgb565' | 'rgb444' | 'rgba4444' },
    ): number[][];
    applyPalette(
      rgba: Uint8ClampedArray | Uint8Array,
      palette: number[][],
      format?: 'rgb565' | 'rgb444' | 'rgba4444',
    ): Uint8Array;
  }

  const gifenc: GifencExports;
  export default gifenc;
}
