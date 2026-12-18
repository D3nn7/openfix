export type StreamKind = 'stdout' | 'stderr';

export interface DemuxedChunk {
  kind: StreamKind;
  data: Buffer;
}

export class DockerFrameParser {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): DemuxedChunk[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const frames: DemuxedChunk[] = [];
    for (;;) {
      if (this.buffer.length < 8) break;
      const type = this.buffer[0];
      const size = this.buffer.readUInt32BE(4);
      if (this.buffer.length < 8 + size) break;
      const data = this.buffer.subarray(8, 8 + size);
      if (type === 1 || type === 2 || type === 0) {
        frames.push({ kind: type === 2 ? 'stderr' : 'stdout', data: Buffer.from(data) });
      }
      this.buffer = this.buffer.subarray(8 + size);
    }
    return frames;
  }
}

export class OutputCollector {
  private readonly chunks: Record<StreamKind, Buffer[]> = { stdout: [], stderr: [] };
  private size = 0;
  truncated = false;

  constructor(private readonly maxBytes: number) {}

  add(kind: StreamKind, data: Buffer): void {
    if (this.size >= this.maxBytes) {
      this.truncated = true;
      return;
    }
    const remaining = this.maxBytes - this.size;
    const slice = data.length > remaining ? data.subarray(0, remaining) : data;
    if (slice.length < data.length) this.truncated = true;
    this.chunks[kind].push(slice);
    this.size += slice.length;
  }

  bytes(kind: StreamKind): Buffer {
    return Buffer.concat(this.chunks[kind]);
  }

  text(kind: StreamKind): string {
    return this.bytes(kind).toString('utf8');
  }
}
