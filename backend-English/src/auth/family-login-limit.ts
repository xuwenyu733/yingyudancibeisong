import { HttpException, HttpStatus } from '@nestjs/common';

export class FamilyLoginLimit {
  private readonly buckets = new Map<string, { count: number; until: number }>();

  take(key: string, maximum: number) {
    const now = Date.now();
    if (this.buckets.size >= 10_000) {
      for (const [id, bucket] of this.buckets) if (bucket.until <= now) this.buckets.delete(id);
    }
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.until <= now) {
      if (this.buckets.size >= 10_000 && !bucket) this.reject();
      bucket = { count: 0, until: now + 15 * 60_000 };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= maximum) this.reject();
    bucket.count++;
  }

  private reject(): never {
    throw new HttpException('尝试过于频繁，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
  }
}
