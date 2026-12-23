import { EtagMismatch } from 'pmtiles';

// Reads byte ranges of a PMTiles archive, each from an address of its own (?r=start-end).
// Chrome makes requests for one address wait for each other while it fills its cache. Every tile of an archive
// comes from the same address, so the library's own reader (FetchSource) loads them one after another. The Worker
// ignores the parameter: it reads the Range header.
export class RangeSource {
  // headers: extra request headers, or a function that returns them (or a promise of them).
  constructor(url, headers = {}) {
    this.url = url;
    this.headers = headers;
    this.stale = false;
    // As in FetchSource: Chromium on Windows does not cache ranges reliably.
    const agent = globalThis.navigator?.userAgent ?? '';
    this.noStore = /Windows/.test(agent) && /Chrome|Chromium|Edg|OPR|Brave/.test(agent);
  }

  // The archive's name in the library's directory cache and in its Protocol: the address without the range.
  getKey() {
    return this.url;
  }

  async getBytes(offset, length, signal, etag) {
    const range = `${offset}-${offset + length - 1}`;
    const url = new URL(this.url);
    url.searchParams.set('r', range);
    const extra = typeof this.headers === 'function' ? await this.headers() : this.headers;
    const res = await fetch(url, {
      signal,
      cache: this.stale ? 'reload' : this.noStore ? 'no-store' : 'default',
      headers: { ...extra, range: `bytes=${range}` },
    });
    // A weak ETag can change with the encoding, so it does not name a version.
    const tag = res.headers.get('etag');
    const got = tag && !tag.startsWith('W/') ? tag : undefined;
    // The archive was replaced since its header was read. The library reads the header again after this error;
    // from here on, go past the browser's cache, which may still hold the old one.
    if (res.status === 416 || (etag && got && got !== etag)) {
      this.stale = true;
      throw new EtagMismatch(`${this.url} has changed`);
    }
    if (!res.ok) throw new Error(`Bad response code: ${res.status}`);
    // A server that ignores Range sends the whole archive; do not download it.
    if (res.status === 200 && !(+res.headers.get('content-length') <= length)) {
      res.body?.cancel();
      throw new Error('The server does not answer byte ranges');
    }
    return {
      data: await res.arrayBuffer(),
      etag: got,
      cacheControl: res.headers.get('cache-control') ?? undefined,
      expires: res.headers.get('expires') ?? undefined,
    };
  }
}
